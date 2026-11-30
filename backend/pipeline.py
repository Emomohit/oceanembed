"""Data ingestion, harmonization, target alignment, and ARGO matchup pipeline."""

from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
from scipy.interpolate import RegularGridInterpolator, interp1d
import xarray as xr

from .config import (
    ARTIFACTS_DIR,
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
)


def inspect_data_directory(data_dir: Path = DATA_DIR) -> Dict[str, Any]:
    """Inspect real NetCDF files on disk without fabricating missing data."""
    files_status: List[Dict[str, Any]] = []
    present_count = 0

    for key, spec in DATASET_SPECS.items():
        path = data_dir / spec["filename"]
        exists = path.is_file()
        size_bytes = path.stat().st_size if exists else 0
        modified_at = (
            datetime.fromtimestamp(path.stat().st_mtime, tz=timezone.utc).isoformat()
            if exists
            else None
        )
        if exists:
            present_count += 1
        files_status.append(
            {
                "key": key,
                "filename": spec["filename"],
                "variables": spec["variables"],
                "product": spec["product"],
                "native_res": spec["native_res"],
                "harmonized_res": spec["harmonized_res"],
                "units": spec["units"],
                "role": spec["role"],
                "notes": spec["notes"],
                "present": exists,
                "size_bytes": size_bytes,
                "modified_at": modified_at,
            }
        )

    processed_ready = (PROCESSED_DIR / "harmonized.npz").is_file() and (
        PROCESSED_DIR / "metadata.json"
    ).is_file()
    weights_ready = (ARTIFACTS_DIR / "oceanembed.pt").is_file()
    metrics_ready = (PROCESSED_DIR / "metrics.json").is_file()

    return {
        "data_dir": str(data_dir),
        "processed_dir": str(PROCESSED_DIR),
        "present_count": present_count,
        "required_count": len(DATASET_SPECS),
        "all_files_present": present_count == len(DATASET_SPECS),
        "processed_ready": processed_ready,
        "weights_ready": weights_ready,
        "metrics_ready": metrics_ready,
        "files": files_status,
    }


def _find_coord_name(ds: xr.Dataset | xr.DataArray, candidates: List[str]) -> str:
    for name in candidates:
        if name in ds.coords or name in ds.dims:
            return name
    raise KeyError(f"Could not find any coordinate in {candidates}. Found: {list(ds.coords)}")


def _standardize_lat_lon(da: xr.DataArray) -> xr.DataArray:
    lat_name = _find_coord_name(da, ["latitude", "lat", "y", "LAT", "LATITUDE"])
    lon_name = _find_coord_name(da, ["longitude", "lon", "x", "LON", "LONGITUDE"])
    rename_map = {}
    if lat_name != "lat":
        rename_map[lat_name] = "lat"
    if lon_name != "lon":
        rename_map[lon_name] = "lon"
    if rename_map:
        da = da.rename(rename_map)

    # Wrap 0-360 longitudes to -180..180 if needed before cropping to 45..105E
    lon_vals = da["lon"].values
    if np.nanmax(lon_vals) > 180.0:
        da = da.assign_coords(lon=(((da["lon"] + 180.0) % 360.0) - 180.0)).sortby("lon")

    # Ensure ascending lat/lon
    if da["lat"].values[0] > da["lat"].values[-1]:
        da = da.sortby("lat")
    if da["lon"].values[0] > da["lon"].values[-1]:
        da = da.sortby("lon")

    return da.sel(lat=slice(LAT_MIN, LAT_MAX), lon=slice(LON_MIN, LON_MAX))


def _area_mean_regrid_2d(
    src_lat: np.ndarray,
    src_lon: np.ndarray,
    src_field: np.ndarray,
    tgt_lat: np.ndarray,
    tgt_lon: np.ndarray,
) -> np.ndarray:
    """Regrid a 2D field to the 0.25-deg SSH grid using area-mean binning for finer grids,
    falling back to bilinear interpolation for coarser grids."""
    dlat_src = float(np.median(np.abs(np.diff(src_lat)))) if len(src_lat) > 1 else 0.25
    dlon_src = float(np.median(np.abs(np.diff(src_lon)))) if len(src_lon) > 1 else 0.25
    half_cell = 0.125

    if dlat_src < 0.20 and dlon_src < 0.20:
        out = np.full((len(tgt_lat), len(tgt_lon)), np.nan, dtype=np.float32)
        lat_bins = [
            np.where((src_lat >= c - half_cell) & (src_lat < c + half_cell))[0]
            for c in tgt_lat
        ]
        lon_bins = [
            np.where((src_lon >= c - half_cell) & (src_lon < c + half_cell))[0]
            for c in tgt_lon
        ]
        for i, li in enumerate(lat_bins):
            if len(li) == 0:
                continue
            sub_rows = src_field[li, :]
            for j, lj in enumerate(lon_bins):
                if len(lj) == 0:
                    continue
                patch = sub_rows[:, lj]
                valid = patch[np.isfinite(patch)]
                if valid.size > 0:
                    out[i, j] = float(np.mean(valid))
        return out

    # Coarser or already matched grid: RegularGridInterpolator
    interp = RegularGridInterpolator(
        (src_lat, src_lon),
        src_field.astype(np.float64),
        method="linear",
        bounds_error=False,
        fill_value=np.nan,
    )
    lon_grid, lat_grid = np.meshgrid(tgt_lon, tgt_lat)
    pts = np.stack([lat_grid.ravel(), lon_grid.ravel()], axis=-1)
    return interp(pts).reshape(len(tgt_lat), len(tgt_lon)).astype(np.float32)


def _align_dates(da: xr.DataArray, target_dates: List[str]) -> xr.DataArray:
    time_name = _find_coord_name(da, ["time", "TIME", "date"])
    if time_name != "time":
        da = da.rename({time_name: "time"})
    # Resample sub-daily (e.g. 6-hourly winds) to daily means
    da_daily = da.resample(time="1D").mean()
    date_strs = [np.datetime_as_string(t, unit="D") for t in da_daily["time"].values]
    da_daily = da_daily.assign_coords(time=date_strs)
    return da_daily.sel(time=target_dates)


def _interpolate_depths(
    values_3d: np.ndarray, src_depths: np.ndarray, tgt_depths: List[int]
) -> np.ndarray:
    """Interpolate (Z, H, W) array from src_depths to TARGET_DEPTHS along axis 0."""
    z_src = np.asarray(src_depths, dtype=np.float64)
    z_tgt = np.asarray(tgt_depths, dtype=np.float64)
    z_n, h, w = values_3d.shape
    flat = values_3d.reshape(z_n, h * w)
    out = np.full((len(z_tgt), h * w), np.nan, dtype=np.float32)

    for col in range(h * w):
        col_vals = flat[:, col]
        valid = np.isfinite(col_vals)
        if np.sum(valid) < 2:
            continue
        f = interp1d(
            z_src[valid],
            col_vals[valid],
            kind="linear",
            bounds_error=False,
            fill_value=(col_vals[valid][0], np.nan),
        )
        out[:, col] = f(z_tgt).astype(np.float32)
    return out.reshape(len(z_tgt), h, w)


def _process_argo_profiles(argo_path: Path) -> List[Dict[str, Any]]:
    """Group ARGO point rows by (time, latitude, longitude) and interpolate to 15 depths.
    VALIDATION ONLY — never used in training."""
    ds = xr.open_dataset(argo_path)
    df = ds.to_dataframe().reset_index()

    time_col = next(c for c in ["time", "TIME", "JULD"] if c in df.columns)
    lat_col = next(c for c in ["latitude", "LATITUDE", "lat"] if c in df.columns)
    lon_col = next(c for c in ["longitude", "LONGITUDE", "lon"] if c in df.columns)
    pres_col = next(c for c in ["PRES", "pres", "depth", "DEPTH"] if c in df.columns)
    temp_col = next(c for c in ["TEMP", "temp", "thetao"] if c in df.columns)

    df["date_str"] = df[time_col].astype(str).str.slice(0, 10)
    df[lon_col] = np.where(df[lon_col] > 180.0, ((df[lon_col] + 180.0) % 360.0) - 180.0, df[lon_col])
    df = df[
        (df[lat_col] >= LAT_MIN)
        & (df[lat_col] <= LAT_MAX)
        & (df[lon_col] >= LON_MIN)
        & (df[lon_col] <= LON_MAX)
        & np.isfinite(df[pres_col])
        & np.isfinite(df[temp_col])
    ]

    profiles: List[Dict[str, Any]] = []
    for idx, ((d_str, plat, plon), grp) in enumerate(
        df.groupby(["date_str", lat_col, lon_col], sort=True)
    ):
        grp_sorted = grp.sort_values(pres_col)
        pres = grp_sorted[pres_col].to_numpy(dtype=np.float64)
        temp = grp_sorted[temp_col].to_numpy(dtype=np.float64)
        # Deduplicate pressure levels
        uniq_p, uniq_idx = np.unique(pres, return_index=True)
        uniq_t = temp[uniq_idx]
        if len(uniq_p) < 2:
            continue

        f = interp1d(
            uniq_p,
            uniq_t,
            kind="linear",
            bounds_error=False,
            fill_value=np.nan,
        )
        interp_t = [None if not np.isfinite(v) else round(float(v), 4) for v in f(TARGET_DEPTHS)]
        profiles.append(
            {
                "id": f"argo-{idx:04d}",
                "date": d_str,
                "lat": round(float(plat), 4),
                "lon": round(float(plon), 4),
                "region": "Arabian Sea" if float(plon) < 77.0 else "Bay of Bengal",
                "n_obs": int(len(uniq_p)),
                "max_pres_dbar": round(float(np.max(uniq_p)), 1),
                "depths_m": TARGET_DEPTHS,
                "temp_c": interp_t,
            }
        )
    return profiles


def run_harmonization(data_dir: Path = DATA_DIR) -> Dict[str, Any]:
    """Harmonize all NetCDF datasets to the 0.25-deg NIO grid and cache to /data/processed."""
    status = inspect_data_directory(data_dir)
    if not status["all_files_present"]:
        missing = [f["filename"] for f in status["files"] if not f["present"]]
        raise FileNotFoundError(
            f"Missing required NetCDF files in {data_dir}: {', '.join(missing)}"
        )

    PROCESSED_DIR.mkdir(parents=True, exist_ok=True)

    # 1. Canonical 0.25-deg SSH grid
    ssh_ds = xr.open_dataset(data_dir / DATASET_SPECS["ssh"]["filename"])
    sla_da = _align_dates(_standardize_lat_lon(ssh_ds["sla"]), SAMPLE_DATES)
    tgt_lat = sla_da["lat"].values.astype(np.float32)
    tgt_lon = sla_da["lon"].values.astype(np.float32)

    if len(tgt_lat) != N_LAT or len(tgt_lon) != N_LON:
        # Enforce exact 100x240 0.25-degree grid if SSH slice includes boundary edge
        tgt_lat = np.linspace(LAT_MIN + 0.125, LAT_MAX - 0.125, N_LAT, dtype=np.float32)
        tgt_lon = np.linspace(LON_MIN + 0.125, LON_MAX - 0.125, N_LON, dtype=np.float32)

    n_time = len(SAMPLE_DATES)
    assert n_time == 5, f"Expected 5 dates, got {n_time}"

    def regrid_stack(da: xr.DataArray) -> np.ndarray:
        out = np.full((n_time, N_LAT, N_LON), np.nan, dtype=np.float32)
        src_lat = da["lat"].values
        src_lon = da["lon"].values
        for t in range(n_time):
            out[t] = _area_mean_regrid_2d(src_lat, src_lon, da.isel(time=t).values, tgt_lat, tgt_lon)
        return out

    # 2. SST (K -> °C if mean > 100)
    sst_ds = xr.open_dataset(data_dir / DATASET_SPECS["sst"]["filename"])
    sst_da = _align_dates(_standardize_lat_lon(sst_ds["analysed_sst"]), SAMPLE_DATES)
    if float(np.nanmean(sst_da.values)) > 100.0:
        sst_da = sst_da - 273.15
    sst_grid = regrid_stack(sst_da)

    # 3. SSS (squeeze depth=1)
    sss_ds = xr.open_dataset(data_dir / DATASET_SPECS["sss"]["filename"])
    sss_raw = sss_ds["sos"].squeeze(drop=True)
    sss_da = _align_dates(_standardize_lat_lon(sss_raw), SAMPLE_DATES)
    sss_grid = regrid_stack(sss_da)

    # 4. SLA
    sla_grid = regrid_stack(sla_da)

    # 5. Surface currents (GLORYS12V1 proxy, squeeze depth=1)
    cur_ds = xr.open_dataset(data_dir / DATASET_SPECS["currents"]["filename"])
    uo_da = _align_dates(_standardize_lat_lon(cur_ds["uo"].squeeze(drop=True)), SAMPLE_DATES)
    vo_da = _align_dates(_standardize_lat_lon(cur_ds["vo"].squeeze(drop=True)), SAMPLE_DATES)
    uo_grid = regrid_stack(uo_da)
    vo_grid = regrid_stack(vo_da)

    # 6. Surface winds (hourly/6-hourly -> daily mean, 0-360 wrapped)
    wind_ds = xr.open_dataset(data_dir / DATASET_SPECS["winds"]["filename"])
    u_var = next((v for v in ["eastward_wind", "uwnd", "u10", "u"] if v in wind_ds), None)
    v_var = next((v for v in ["northward_wind", "vwnd", "v10", "v"] if v in wind_ds), None)
    if not u_var or not v_var:
        raise KeyError(
            f"Could not find wind variables in wind dataset. Available: {list(wind_ds.data_vars.keys())}"
        )
    uwnd_da = _align_dates(_standardize_lat_lon(wind_ds[u_var]), SAMPLE_DATES)
    vwnd_da = _align_dates(_standardize_lat_lon(wind_ds[v_var]), SAMPLE_DATES)
    uwnd_grid = regrid_stack(uwnd_da)
    vwnd_grid = regrid_stack(vwnd_da)

    # 7. GLORYS target (thetao: 35 depths -> 15 depths, 1/12° -> 0.25°)
    glorys_ds = xr.open_dataset(data_dir / DATASET_SPECS["glorys"]["filename"])
    thetao_da = _align_dates(_standardize_lat_lon(glorys_ds["thetao"]), SAMPLE_DATES)
    depth_coord = _find_coord_name(thetao_da, ["depth", "deptht", "z", "lev"])
    src_depths = thetao_da[depth_coord].values
    g_src_lat = thetao_da["lat"].values
    g_src_lon = thetao_da["lon"].values

    glorys_15 = np.full((n_time, N_DEPTHS, N_LAT, N_LON), np.nan, dtype=np.float32)
    for t in range(n_time):
        t_3d = thetao_da.isel(time=t).transpose(depth_coord, "lat", "lon").values
        interp_z = _interpolate_depths(t_3d, src_depths, TARGET_DEPTHS)
        for d_idx in range(N_DEPTHS):
            glorys_15[t, d_idx] = _area_mean_regrid_2d(
                g_src_lat, g_src_lon, interp_z[d_idx], tgt_lat, tgt_lon
            )

    # Land mask derived strictly from GLORYS surface ocean availability
    ocean_mask = np.isfinite(glorys_15[0, 0])
    for t in range(n_time):
        ocean_mask &= np.isfinite(glorys_15[t, 0])
        ocean_mask &= np.isfinite(sst_grid[t])

    # Verify required harmonized shapes: (5, 100, 240) & (5, 15, 100, 240)
    assert sst_grid.shape == (5, 100, 240), f"Unexpected SST shape: {sst_grid.shape}"
    assert glorys_15.shape == (5, 15, 100, 240), f"Unexpected GLORYS shape: {glorys_15.shape}"

    # Static normalized lat/lon channels broadcast across time
    lon_mesh, lat_mesh = np.meshgrid(tgt_lon, tgt_lat)
    lat_stack = np.broadcast_to(lat_mesh[None, :, :], (n_time, N_LAT, N_LON)).copy()
    lon_stack = np.broadcast_to(lon_mesh[None, :, :], (n_time, N_LAT, N_LON)).copy()

    # Input tensor: (5, 9, 100, 240)
    inputs_raw = np.stack(
        [sst_grid, sss_grid, sla_grid, uo_grid, vo_grid, uwnd_grid, vwnd_grid, lat_stack, lon_stack],
        axis=1,
    ).astype(np.float32)

    # Compute normalization stats strictly from valid ocean grid cells
    norm_stats: Dict[str, Dict[str, float]] = {}
    for idx, ch in enumerate(INPUT_CHANNELS):
        vals = inputs_raw[:, idx, :, :][:, ocean_mask]
        valid = vals[np.isfinite(vals)]
        mean_val = float(np.mean(valid))
        std_val = float(np.std(valid)) or 1.0
        norm_stats[ch] = {"mean": mean_val, "std": std_val}

    # Target stats
    target_valid = glorys_15[:, 0, :, :][:, ocean_mask]
    target_mean = float(np.mean(target_valid[np.isfinite(target_valid)]))
    target_std = float(np.std(target_valid[np.isfinite(target_valid)])) or 1.0

    # 8. ARGO Profiles (VALIDATION ONLY) & INCOIS monthly sanity check
    argo_profiles = _process_argo_profiles(data_dir / DATASET_SPECS["argo_profiles"]["filename"])
    incois_ds = xr.open_dataset(data_dir / DATASET_SPECS["incois_argo"]["filename"])
    incois_temp = incois_ds["TEMP"].values
    incois_summary = {
        "shape": list(incois_temp.shape),
        "mean_temp_c": float(np.nanmean(incois_temp)),
        "min_temp_c": float(np.nanmin(incois_temp)),
        "max_temp_c": float(np.nanmax(incois_temp)),
    }

    np.savez_compressed(
        PROCESSED_DIR / "harmonized.npz",
        dates=np.array(SAMPLE_DATES),
        lat=tgt_lat,
        lon=tgt_lon,
        depths=np.array(TARGET_DEPTHS, dtype=np.int32),
        ocean_mask=ocean_mask,
        inputs_raw=inputs_raw,
        glorys_target=glorys_15,
    )

    with open(PROCESSED_DIR / "argo_profiles.json", "w", encoding="utf-8") as f:
        json.dump(argo_profiles, f, indent=2)

    metadata = {
        "dates": SAMPLE_DATES,
        "shape_surface": [n_time, N_LAT, N_LON],
        "shape_target": [n_time, N_DEPTHS, N_LAT, N_LON],
        "ocean_cells_count": int(np.sum(ocean_mask)),
        "total_cells_count": int(N_LAT * N_LON),
        "input_channels": INPUT_CHANNELS,
        "norm_stats": norm_stats,
        "target_stats": {"mean": target_mean, "std": target_std},
        "argo_profiles_count": len(argo_profiles),
        "incois_sanity_check": incois_summary,
        "harmonized_at": datetime.now(timezone.utc).isoformat(),
    }
    with open(PROCESSED_DIR / "metadata.json", "w", encoding="utf-8") as f:
        json.dump(metadata, f, indent=2)

    return metadata


if __name__ == "__main__":
    print("Starting OceanEmbed NetCDF harmonization...")
    meta = run_harmonization()
    print(
        f"Harmonization complete! Ocean cells: {meta['ocean_cells_count']} / {meta['total_cells_count']} "
        f"across {len(meta['dates'])} dates."
    )

