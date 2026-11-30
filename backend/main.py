"""FastAPI server for OceanEmbed subsurface temperature reconstruction."""

from __future__ import annotations

import csv
import io
import json
import tempfile
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, List, Optional

import numpy as np
from fastapi import FastAPI, File, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .config import (
    ARTIFACTS_DIR,
    BASE_DIR,
    DATA_DIR,
    DATASET_SPECS,
    INPUT_CHANNELS,
    LAT_MAX,
    LAT_MIN,
    LON_MAX,
    LON_MIN,
    N_DEPTHS,
    N_LAT,
    N_LON,
    PROCESSED_DIR,
    SAMPLE_DATES,
    TARGET_DEPTHS,
    TRAIN_CONFIG,
)
from .pipeline import inspect_data_directory

app = FastAPI(title="OceanEmbed API", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ReconstructRequest(BaseModel):
    date: str
    depth: Optional[int] = None


def _ensure_processed_ready() -> None:
    status = inspect_data_directory()
    if status["processed_ready"]:
        return
    if not status["all_files_present"]:
        missing = [f["filename"] for f in status["files"] if not f["present"]]
        raise HTTPException(
            status_code=409,
            detail={
                "status": "pending_ingestion",
                "message": "Required NetCDF datasets have not been ingested into /data yet.",
                "missing_files": missing,
            },
        )
    raise HTTPException(
        status_code=409,
        detail={
            "status": "pending_pipeline",
            "message": "NetCDF files are present, but harmonization has not been executed yet.",
        },
    )


def _ensure_weights_ready() -> None:
    _ensure_processed_ready()
    status = inspect_data_directory()
    if not status["weights_ready"] or not (PROCESSED_DIR / "reconstructed.npz").is_file():
        raise HTTPException(
            status_code=409,
            detail={
                "status": "pending_weights",
                "message": "Model weights or predictions are not ready yet. Run training and evaluation first.",
            },
        )


@lru_cache(maxsize=2)
def _load_cached_arrays() -> Dict[str, Any]:
    npz_path = PROCESSED_DIR / "harmonized.npz"
    if not npz_path.is_file():
        raise HTTPException(
            status_code=409,
            detail={
                "status": "pending_pipeline",
                "message": "Harmonized dataset not found. Run harmonization first.",
            },
        )
    npz = np.load(npz_path)
    rec_path = PROCESSED_DIR / "reconstructed.npz"
    preds = np.load(rec_path)["preds"] if rec_path.is_file() else None

    metadata_path = PROCESSED_DIR / "metadata.json"
    metadata = {}
    if metadata_path.is_file():
        with open(metadata_path, "r", encoding="utf-8") as f:
            metadata = json.load(f)

    argo_path = PROCESSED_DIR / "argo_profiles.json"
    argo = []
    if argo_path.is_file():
        with open(argo_path, "r", encoding="utf-8") as f:
            argo = json.load(f)

    return {
        "dates": [str(d) for d in npz["dates"]],
        "lat": npz["lat"],
        "lon": npz["lon"],
        "depths": npz["depths"],
        "ocean_mask": npz["ocean_mask"].astype(bool),
        "inputs_raw": npz["inputs_raw"],
        "glorys": npz["glorys_target"],
        "preds": preds,
        "metadata": metadata,
        "argo": argo,
    }


@app.on_event("startup")
def _auto_bootstrap_if_data_present() -> None:
    """Automatically harmonize, train, and evaluate on startup if /data files exist and weights are missing."""
    status = inspect_data_directory()
    if status["all_files_present"] and (
        not status["processed_ready"] or not status["weights_ready"] or not status["metrics_ready"]
    ):
        from .evaluate import run_evaluation
        from .pipeline import run_harmonization
        from .train import train_models

        if not status["processed_ready"]:
            run_harmonization()
        if not status["weights_ready"]:
            train_models()
        if not status["metrics_ready"]:
            run_evaluation()


@app.get("/api/health")
def get_health() -> Dict[str, Any]:
    status = inspect_data_directory()
    mode = (
        "ready"
        if status["processed_ready"] and status["weights_ready"]
        else "pending_ingestion"
    )
    return {
        "status": "ok",
        "mode": mode,
        "backend": "fastapi",
        "data_dir": status["data_dir"],
        "data_files_present": status["present_count"],
        "data_files_required": status["required_count"],
        "model_trained": status["weights_ready"],
        "metrics_available": status["metrics_ready"],
    }


@app.get("/api/data/status")
def get_data_status() -> Dict[str, Any]:
    return inspect_data_directory()


@app.post("/api/data/upload")
async def upload_netcdf(
    request: Request,
    file: Optional[UploadFile] = File(None),
) -> Dict[str, Any]:
    allowed = {spec["filename"] for spec in DATASET_SPECS.values()}
    content: bytes
    filename: str

    content_type = request.headers.get("content-type", "")
    if "multipart/form-data" in content_type and file is not None:
        filename = Path(file.filename or "").name
        content = await file.read()
    else:
        raw_name = request.headers.get("x-filename") or request.query_params.get("filename")
        if not raw_name:
            raise HTTPException(
                status_code=400,
                detail="Missing filename. Provide 'x-filename' header, '?filename=' parameter, or multipart file.",
            )
        filename = Path(raw_name).name
        content = await request.body()

    if filename not in allowed:
        raise HTTPException(
            status_code=400,
            detail=f"Unexpected filename '{filename}'. Expected one of: {sorted(allowed)}",
        )
    if len(content) < 8:
        raise HTTPException(status_code=400, detail="Empty or invalid binary payload.")

    is_nc3 = content[:3] == b"CDF"
    is_hdf5 = content[:8] == b"\x89HDF\r\n\x1a\n"
    if not (is_nc3 or is_hdf5):
        raise HTTPException(
            status_code=400,
            detail="Uploaded file does not match NetCDF-3 (CDF) or NetCDF-4 (HDF5) magic bytes.",
        )

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    target_path = DATA_DIR / filename
    target_path.write_bytes(content)
    return {
        "uploaded": filename,
        "size_bytes": len(content),
        "format": "NetCDF-3" if is_nc3 else "NetCDF-4/HDF5",
        "status": inspect_data_directory(),
    }


@app.post("/api/pipeline/run")
def trigger_pipeline() -> Dict[str, Any]:
    status = inspect_data_directory()
    if not status["all_files_present"]:
        missing = [f["filename"] for f in status["files"] if not f["present"]]
        raise HTTPException(
            status_code=409,
            detail={
                "status": "pending_ingestion",
                "message": "Cannot run harmonization until all 8 NetCDF files are present.",
                "missing_files": missing,
            },
        )
    from .evaluate import run_evaluation
    from .pipeline import run_harmonization
    from .train import train_models

    _load_cached_arrays.cache_clear()
    model_info_path = ARTIFACTS_DIR / "model_info.json"
    if model_info_path.is_file():
        model_info_path.unlink()
    meta = run_harmonization()
    train_summary = train_models()
    metrics = run_evaluation()
    return {
        "status": "completed",
        "metadata": meta,
        "training": train_summary,
        "overall_metrics": metrics["overall"],
    }


@app.get("/api/dates")
def get_dates() -> Dict[str, Any]:
    status = inspect_data_directory()
    return {
        "dates": SAMPLE_DATES,
        "depths_m": TARGET_DEPTHS,
        "bounds": {
            "lat_min": LAT_MIN,
            "lat_max": LAT_MAX,
            "lon_min": LON_MIN,
            "lon_max": LON_MAX,
            "resolution_deg": 0.25,
            "n_lat": N_LAT,
            "n_lon": N_LON,
        },
        "data_ready": status["processed_ready"] and status["weights_ready"],
        "processed_ready": status["processed_ready"],
        "weights_ready": status["weights_ready"],
    }


def _grid_to_json(arr_2d: np.ndarray) -> List[List[Optional[float]]]:
    return [
        [None if not np.isfinite(v) else round(float(v), 3) for v in row]
        for row in arr_2d
    ]


@app.get("/api/surface")
def get_surface(
    date: str = Query(...),
    variable: str = Query(..., pattern="^(sst|sss|ssh|cur|wind)$"),
) -> Dict[str, Any]:
    _ensure_processed_ready()
    cache = _load_cached_arrays()
    if date not in cache["dates"]:
        raise HTTPException(status_code=404, detail=f"Date {date} not found in sample period.")
    t_idx = cache["dates"].index(date)
    inputs = cache["inputs_raw"][t_idx]
    mask = cache["ocean_mask"]

    lat = [round(float(x), 3) for x in cache["lat"]]
    lon = [round(float(x), 3) for x in cache["lon"]]

    if variable in ("sst", "sss", "ssh"):
        ch_idx = {"sst": 0, "sss": 1, "ssh": 2}[variable]
        units = {"sst": "°C", "sss": "PSU", "ssh": "m"}[variable]
        field = np.where(mask, inputs[ch_idx], np.nan)
        valid = field[np.isfinite(field)]
        return {
            "date": date,
            "variable": variable,
            "units": units,
            "lat": lat,
            "lon": lon,
            "min": round(float(np.min(valid)), 3),
            "max": round(float(np.max(valid)), 3),
            "values": _grid_to_json(field),
        }

    u_idx, v_idx = (3, 4) if variable == "cur" else (5, 6)
    u = np.where(mask, inputs[u_idx], np.nan)
    v = np.where(mask, inputs[v_idx], np.nan)
    speed = np.sqrt(u ** 2 + v ** 2)
    valid = speed[np.isfinite(speed)]
    return {
        "date": date,
        "variable": variable,
        "units": "m/s",
        "lat": lat,
        "lon": lon,
        "min": round(float(np.min(valid)), 3),
        "max": round(float(np.max(valid)), 3),
        "values": _grid_to_json(speed),
        "u": _grid_to_json(u),
        "v": _grid_to_json(v),
    }


@app.post("/api/reconstruct")
def post_reconstruct(req: ReconstructRequest) -> Dict[str, Any]:
    _ensure_weights_ready()
    cache = _load_cached_arrays()
    if req.date not in cache["dates"]:
        raise HTTPException(status_code=404, detail=f"Date {req.date} not found.")
    t_idx = cache["dates"].index(req.date)
    depth_val = req.depth if req.depth is not None else 0
    if depth_val not in TARGET_DEPTHS:
        raise HTTPException(status_code=400, detail=f"Depth must be one of {TARGET_DEPTHS}")
    d_idx = TARGET_DEPTHS.index(depth_val)

    field = cache["preds"][t_idx, d_idx]
    valid = field[np.isfinite(field)]

    # Compute derived products for Applications page (D26 and 0-300m OHC)
    t_3d = cache["preds"][t_idx]  # (15, H, W)
    d26 = np.full((N_LAT, N_LON), np.nan, dtype=np.float32)
    ohc = np.full((N_LAT, N_LON), np.nan, dtype=np.float32)
    rho_cp = 1025.0 * 3990.0 / 1e7  # kJ/(cm^2 * °C * m)
    depths_arr = np.array(TARGET_DEPTHS, dtype=np.float32)
    idx_300 = np.where(depths_arr <= 300)[0]

    for i in range(N_LAT):
        for j in range(N_LON):
            if not cache["ocean_mask"][i, j]:
                continue
            prof = t_3d[:, i, j]
            if not np.all(np.isfinite(prof[idx_300])):
                continue
            # 26°C isotherm depth
            if prof[0] < 26.0:
                d26[i, j] = 0.0
            else:
                below = np.where(prof < 26.0)[0]
                if len(below) == 0:
                    d26[i, j] = float(depths_arr[-1])
                else:
                    k = below[0]
                    t1, t2 = prof[k - 1], prof[k]
                    z1, z2 = depths_arr[k - 1], depths_arr[k]
                    frac = (t1 - 26.0) / max(1e-6, (t1 - t2))
                    d26[i, j] = z1 + frac * (z2 - z1)
            # Upper-ocean heat content (0-300m relative to 26°C or 0°C -> standard TCHP relative to 26°C)
            excess = np.maximum(prof[idx_300] - 26.0, 0.0)
            ohc[i, j] = float(np.trapz(excess, depths_arr[idx_300]) * rho_cp)

    return {
        "date": req.date,
        "depth_m": depth_val,
        "units": "°C",
        "lat": [round(float(x), 3) for x in cache["lat"]],
        "lon": [round(float(x), 3) for x in cache["lon"]],
        "min": round(float(np.min(valid)), 3),
        "max": round(float(np.max(valid)), 3),
        "values": _grid_to_json(field),
        "d26_m": _grid_to_json(d26),
        "ohc_kj_cm2": _grid_to_json(ohc),
    }


@app.get("/api/profile")
def get_profile(
    lat: float = Query(..., ge=LAT_MIN, le=LAT_MAX),
    lon: float = Query(..., ge=LON_MIN, le=LON_MAX),
    date: str = Query(...),
) -> Dict[str, Any]:
    _ensure_weights_ready()
    cache = _load_cached_arrays()
    if date not in cache["dates"]:
        raise HTTPException(status_code=404, detail=f"Date {date} not found.")
    t_idx = cache["dates"].index(date)
    i_lat = int(np.argmin(np.abs(cache["lat"] - lat)))
    i_lon = int(np.argmin(np.abs(cache["lon"] - lon)))

    is_ocean = bool(cache["ocean_mask"][i_lat, i_lon])
    rec_prof = [
        None if not is_ocean or not np.isfinite(v) else round(float(v), 3)
        for v in cache["preds"][t_idx, :, i_lat, i_lon]
    ]
    glorys_prof = [
        None if not is_ocean or not np.isfinite(v) else round(float(v), 3)
        for v in cache["glorys"][t_idx, :, i_lat, i_lon]
    ]

    # Nearest ARGO profile on that date within 0.5°
    nearest_argo = None
    best_dist = 0.5
    for prof in cache["argo"]:
        if prof["date"] != date:
            continue
        dist = float(np.hypot(prof["lat"] - lat, prof["lon"] - lon))
        if dist <= best_dist:
            best_dist = dist
            nearest_argo = prof

    return {
        "date": date,
        "requested_lat": lat,
        "requested_lon": lon,
        "grid_lat": round(float(cache["lat"][i_lat]), 3),
        "grid_lon": round(float(cache["lon"][i_lon]), 3),
        "is_ocean": is_ocean,
        "depths_m": TARGET_DEPTHS,
        "reconstructed_c": rec_prof,
        "glorys_c": glorys_prof,
        "argo": nearest_argo,
    }


@app.get("/api/section")
def get_section(
    date: str = Query(...),
    lat: Optional[float] = Query(None, ge=LAT_MIN, le=LAT_MAX),
    lon: Optional[float] = Query(None, ge=LON_MIN, le=LON_MAX),
) -> Dict[str, Any]:
    _ensure_weights_ready()
    if (lat is None) == (lon is None):
        raise HTTPException(status_code=400, detail="Specify exactly one of 'lat' or 'lon'.")
    cache = _load_cached_arrays()
    if date not in cache["dates"]:
        raise HTTPException(status_code=404, detail=f"Date {date} not found.")
    t_idx = cache["dates"].index(date)

    if lat is not None:
        i_lat = int(np.argmin(np.abs(cache["lat"] - lat)))
        section_2d = cache["preds"][t_idx, :, i_lat, :]
        axis_coords = [round(float(x), 3) for x in cache["lon"]]
        return {
            "date": date,
            "axis": "lon",
            "fixed_coord": round(float(cache["lat"][i_lat]), 3),
            "coords": axis_coords,
            "depths_m": TARGET_DEPTHS,
            "values": _grid_to_json(section_2d),
        }

    i_lon = int(np.argmin(np.abs(cache["lon"] - lon)))
    section_2d = cache["preds"][t_idx, :, :, i_lon]
    axis_coords = [round(float(x), 3) for x in cache["lat"]]
    return {
        "date": date,
        "axis": "lat",
        "fixed_coord": round(float(cache["lon"][i_lon]), 3),
        "coords": axis_coords,
        "depths_m": TARGET_DEPTHS,
        "values": _grid_to_json(section_2d),
    }


@app.get("/api/metrics")
def get_metrics() -> Dict[str, Any]:
    metrics_path = PROCESSED_DIR / "metrics.json"
    if not metrics_path.is_file():
        raise HTTPException(
            status_code=409,
            detail={
                "status": "pending_ingestion",
                "message": "metrics.json has not been generated yet. Ingest NetCDF files and run evaluation.",
            },
        )
    with open(metrics_path, "r", encoding="utf-8") as f:
        return json.load(f)


@app.get("/api/argo")
def get_argo(date: Optional[str] = Query(None)) -> Dict[str, Any]:
    argo_path = PROCESSED_DIR / "argo_profiles.json"
    if not argo_path.is_file():
        raise HTTPException(
            status_code=409,
            detail={
                "status": "pending_ingestion",
                "message": "ARGO profiles have not been ingested yet.",
            },
        )
    with open(argo_path, "r", encoding="utf-8") as f:
        profiles = json.load(f)
    if date:
        profiles = [p for p in profiles if p["date"] == date]
    return {"date": date, "count": len(profiles), "profiles": profiles}


@app.get("/api/model/info")
def get_model_info() -> Dict[str, Any]:
    ckpt_path = ARTIFACTS_DIR / "oceanembed.pt"
    info_cache_path = ARTIFACTS_DIR / "model_info.json"
    weights_loaded = ckpt_path.is_file()
    trained_at = None
    n_parameters = None
    history: List[Dict[str, Any]] = []

    if weights_loaded and info_cache_path.is_file():
        with open(info_cache_path, "r", encoding="utf-8") as f:
            cached_meta = json.load(f)
        trained_at = cached_meta.get("trained_at")
        n_parameters = cached_meta.get("n_parameters")
        history = cached_meta.get("history", [])
    elif weights_loaded:
        import torch

        ckpt = torch.load(ckpt_path, map_location="cpu", weights_only=False)
        trained_at = ckpt.get("trained_at")
        n_parameters = ckpt.get("n_parameters")
        history = ckpt.get("history", [])
        with open(info_cache_path, "w", encoding="utf-8") as f:
            json.dump(
                {
                    "trained_at": trained_at,
                    "n_parameters": n_parameters,
                    "history": history,
                },
                f,
                indent=2,
            )
    else:
        from .model import OceanEmbedNet

        dummy = OceanEmbedNet(
            in_channels=len(INPUT_CHANNELS),
            base_channels=TRAIN_CONFIG["base_channels"],
            n_depths=N_DEPTHS,
        )
        n_parameters = sum(p.numel() for p in dummy.parameters())

    return {
        "name": "OceanEmbedNet",
        "architecture": "Multi-Scale CNN (3x3, 5x5, 7x7) -> Residual Blocks -> CBAM -> U-Net Decoder -> FiLM Depth Head",
        "baseline": "Per-Depth Ridge Linear Regression",
        "input_channels": INPUT_CHANNELS,
        "target_depths_m": TARGET_DEPTHS,
        "grid_shape": [N_LAT, N_LON],
        "weights_loaded": weights_loaded,
        "trained_at": trained_at,
        "n_parameters": n_parameters,
        "training_config": TRAIN_CONFIG,
        "history": history,
    }


@app.get("/api/export")
def export_data(
    date: str = Query(...),
    depth: Optional[int] = Query(None),
    format: str = Query("csv", pattern="^(csv|nc)$"),
):
    _ensure_weights_ready()
    cache = _load_cached_arrays()
    if date not in cache["dates"]:
        raise HTTPException(status_code=404, detail=f"Date {date} not found.")
    t_idx = cache["dates"].index(date)

    depths_to_export = [depth] if depth is not None else TARGET_DEPTHS
    for d in depths_to_export:
        if d not in TARGET_DEPTHS:
            raise HTTPException(status_code=400, detail=f"Invalid depth {d} m")

    if format == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(["date", "depth_m", "lat", "lon", "reconstructed_temp_c", "glorys_temp_c"])
        for d in depths_to_export:
            d_idx = TARGET_DEPTHS.index(d)
            for i, la in enumerate(cache["lat"]):
                for j, lo in enumerate(cache["lon"]):
                    if not cache["ocean_mask"][i, j]:
                        continue
                    writer.writerow(
                        [
                            date,
                            d,
                            round(float(la), 3),
                            round(float(lo), 3),
                            round(float(cache["preds"][t_idx, d_idx, i, j]), 4),
                            round(float(cache["glorys"][t_idx, d_idx, i, j]), 4),
                        ]
                    )
        buf.seek(0)
        return StreamingResponse(
            iter([buf.getvalue()]),
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="oceanembed_{date}.csv"'},
        )

    # NetCDF export
    import xarray as xr

    d_indices = [TARGET_DEPTHS.index(d) for d in depths_to_export]
    ds = xr.Dataset(
        {
            "reconstructed_temp": (
                ("depth", "lat", "lon"),
                cache["preds"][t_idx, d_indices],
                {"units": "degC", "long_name": "Reconstructed subsurface temperature"},
            )
        },
        coords={
            "depth": ("depth", depths_to_export, {"units": "m"}),
            "lat": ("lat", cache["lat"], {"units": "degrees_north"}),
            "lon": ("lon", cache["lon"], {"units": "degrees_east"}),
        },
        attrs={
            "title": f"OceanEmbed Reconstruction {date}",
            "note": "Prototype on sample data 1-5 Jan 2020 (SIH26066).",
        },
    )
    out_nc = Path(tempfile.gettempdir()) / f"oceanembed_export_{date}.nc"
    ds.to_netcdf(out_nc)
    return FileResponse(
        out_nc,
        media_type="application/x-netcdf",
        filename=f"oceanembed_{date}.nc",
    )


# Serve built frontend static files when running standalone via FastAPI
dist_dir = BASE_DIR / "dist"
if dist_dir.is_dir():
    app.mount("/", StaticFiles(directory=str(dist_dir), html=True), name="static")
