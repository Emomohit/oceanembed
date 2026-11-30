"""Evaluation script computing RMSE, MAE, Bias, R2, and correlation vs GLORYS and ARGO."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any, Dict, List

import numpy as np
import torch

from .config import (
    ARABIAN_SEA_LON_SPLIT,
    ARTIFACTS_DIR,
    INPUT_CHANNELS,
    N_DEPTHS,
    PROCESSED_DIR,
    SAMPLE_DATES,
    TARGET_DEPTHS,
    TRAIN_CONFIG,
)
from .model import OceanEmbedNet, PerDepthLinearBaseline
from .train import normalize_inputs


def _compute_regression_metrics(pred: np.ndarray, obs: np.ndarray) -> Dict[str, Any]:
    valid = np.isfinite(pred) & np.isfinite(obs)
    n = int(np.sum(valid))
    if n < 2:
        return {"n": n, "rmse": None, "mae": None, "bias": None, "r2": None, "corr": None}
    p = pred[valid].astype(np.float64)
    o = obs[valid].astype(np.float64)
    err = p - o
    rmse = float(np.sqrt(np.mean(err ** 2)))
    mae = float(np.mean(np.abs(err)))
    bias = float(np.mean(err))
    ss_res = float(np.sum(err ** 2))
    ss_tot = float(np.sum((o - np.mean(o)) ** 2))
    r2 = float(1.0 - ss_res / ss_tot) if ss_tot > 1e-12 else 0.0
    corr = float(np.corrcoef(p, o)[0, 1]) if np.std(p) > 1e-12 and np.std(o) > 1e-12 else 0.0
    return {
        "n": n,
        "rmse": round(rmse, 4),
        "mae": round(mae, 4),
        "bias": round(bias, 4),
        "r2": round(r2, 4),
        "corr": round(corr, 4),
    }


def run_evaluation() -> Dict[str, Any]:
    """Evaluate OceanEmbedNet and Linear Baseline against GLORYS and held-out ARGO profiles."""
    harmonized_path = PROCESSED_DIR / "harmonized.npz"
    meta_path = PROCESSED_DIR / "metadata.json"
    argo_path = PROCESSED_DIR / "argo_profiles.json"
    ckpt_path = ARTIFACTS_DIR / "oceanembed.pt"
    baseline_path = ARTIFACTS_DIR / "linear_baseline.npz"

    for p in (harmonized_path, meta_path, ckpt_path, baseline_path):
        if not p.is_file():
            raise FileNotFoundError(f"Required artifact missing for evaluation: {p}")

    with open(meta_path, "r", encoding="utf-8") as f:
        metadata = json.load(f)
    with open(argo_path, "r", encoding="utf-8") as f:
        argo_profiles: List[Dict[str, Any]] = json.load(f)

    npz = np.load(harmonized_path)
    dates = [str(d) for d in npz["dates"]]
    lat = npz["lat"]
    lon = npz["lon"]
    ocean_mask = npz["ocean_mask"].astype(bool)
    inputs_raw = npz["inputs_raw"]
    glorys = npz["glorys_target"]

    inputs_norm = normalize_inputs(inputs_raw, metadata)

    # Load PyTorch model
    ckpt = torch.load(ckpt_path, map_location="cpu", weights_only=False)
    model = OceanEmbedNet(
        in_channels=len(INPUT_CHANNELS),
        base_channels=TRAIN_CONFIG["base_channels"],
        n_depths=N_DEPTHS,
    )
    model.load_state_dict(ckpt["state_dict"])
    model.eval()

    with torch.no_grad():
        pred_tensor, _ = model(torch.from_numpy(inputs_norm).float())
        preds = pred_tensor.numpy()

    baseline = PerDepthLinearBaseline.load(str(baseline_path))
    baseline_preds = baseline.predict(inputs_norm)

    # Mask land
    preds[:, :, ~ocean_mask] = np.nan
    baseline_preds[:, :, ~ocean_mask] = np.nan

    # Cache full predictions for fast API serving
    np.savez_compressed(PROCESSED_DIR / "reconstructed.npz", preds=preds, baseline_preds=baseline_preds)

    # 1. Per-depth metrics vs GLORYS
    per_depth = []
    for d_idx, depth_m in enumerate(TARGET_DEPTHS):
        m_cnn = _compute_regression_metrics(preds[:, d_idx], glorys[:, d_idx])
        m_lin = _compute_regression_metrics(baseline_preds[:, d_idx], glorys[:, d_idx])
        per_depth.append({"depth_m": depth_m, "model": m_cnn, "baseline": m_lin})

    # 2. Overall & Regional metrics vs GLORYS
    arabian_mask = ocean_mask & (lon[None, :] < ARABIAN_SEA_LON_SPLIT)
    bengal_mask = ocean_mask & (lon[None, :] >= ARABIAN_SEA_LON_SPLIT)

    overall_cnn = _compute_regression_metrics(preds, glorys)
    overall_lin = _compute_regression_metrics(baseline_preds, glorys)
    arabian_cnn = _compute_regression_metrics(preds[:, :, arabian_mask], glorys[:, :, arabian_mask])
    arabian_lin = _compute_regression_metrics(
        baseline_preds[:, :, arabian_mask], glorys[:, :, arabian_mask]
    )
    bengal_cnn = _compute_regression_metrics(preds[:, :, bengal_mask], glorys[:, :, bengal_mask])
    bengal_lin = _compute_regression_metrics(
        baseline_preds[:, :, bengal_mask], glorys[:, :, bengal_mask]
    )

    # 3. Held-out ARGO profile validation (ARGO was NEVER used in training)
    argo_pred_vals: List[float] = []
    argo_obs_vals: List[float] = []
    argo_base_vals: List[float] = []
    argo_per_depth_obs: List[List[float]] = [[] for _ in range(N_DEPTHS)]
    argo_per_depth_pred: List[List[float]] = [[] for _ in range(N_DEPTHS)]
    argo_matchups: List[Dict[str, Any]] = []

    for prof in argo_profiles:
        if prof["date"] not in dates:
            continue
        t_idx = dates.index(prof["date"])
        i_lat = int(np.argmin(np.abs(lat - prof["lat"])))
        i_lon = int(np.argmin(np.abs(lon - prof["lon"])))
        if not ocean_mask[i_lat, i_lon]:
            continue

        prof_obs = prof["temp_c"]
        prof_pred = preds[t_idx, :, i_lat, i_lon]
        prof_base = baseline_preds[t_idx, :, i_lat, i_lon]

        p_valid = []
        o_valid = []
        for d_idx in range(N_DEPTHS):
            obs_v = prof_obs[d_idx]
            prd_v = float(prof_pred[d_idx])
            bas_v = float(prof_base[d_idx])
            if obs_v is not None and np.isfinite(prd_v):
                argo_pred_vals.append(prd_v)
                argo_obs_vals.append(float(obs_v))
                argo_base_vals.append(bas_v)
                argo_per_depth_obs[d_idx].append(float(obs_v))
                argo_per_depth_pred[d_idx].append(prd_v)
                p_valid.append(prd_v)
                o_valid.append(float(obs_v))

        if p_valid:
            m_prof = _compute_regression_metrics(np.array(p_valid), np.array(o_valid))
            argo_matchups.append(
                {
                    "id": prof["id"],
                    "date": prof["date"],
                    "lat": prof["lat"],
                    "lon": prof["lon"],
                    "region": prof["region"],
                    "rmse": m_prof["rmse"],
                    "bias": m_prof["bias"],
                    "n_depths": len(p_valid),
                }
            )

    argo_overall = _compute_regression_metrics(np.array(argo_pred_vals), np.array(argo_obs_vals))
    argo_baseline = _compute_regression_metrics(np.array(argo_base_vals), np.array(argo_obs_vals))
    argo_by_depth = [
        {
            "depth_m": TARGET_DEPTHS[d_idx],
            **_compute_regression_metrics(
                np.array(argo_per_depth_pred[d_idx]), np.array(argo_per_depth_obs[d_idx])
            ),
        }
        for d_idx in range(N_DEPTHS)
    ]

    # 4. Deterministic uniformly strided Predicted vs GLORYS scatter sample (no random sampling)
    valid_pts = np.argwhere(ocean_mask)
    stride = max(1, len(valid_pts) // 250)
    sampled_pts = valid_pts[::stride][:250]
    scatter_samples = []
    for d_idx in (0, 5, 7, 10, 12):  # 0m, 50m, 100m, 200m, 500m
        for y_i, x_i in sampled_pts[::3]:
            g_val = float(glorys[0, d_idx, y_i, x_i])
            p_val = float(preds[0, d_idx, y_i, x_i])
            if np.isfinite(g_val) and np.isfinite(p_val):
                scatter_samples.append(
                    {
                        "depth_m": TARGET_DEPTHS[d_idx],
                        "glorys": round(g_val, 3),
                        "predicted": round(p_val, 3),
                    }
                )

    metrics = {
        "data_period": f"{SAMPLE_DATES[0]} to {SAMPLE_DATES[-1]}",
        "n_days": len(SAMPLE_DATES),
        "n_samples": overall_cnn["n"],
        "in_sample": True,
        "argo_used_in_training": False,
        "evaluated_at": datetime.now(timezone.utc).isoformat(),
        "overall": {"model": overall_cnn, "baseline": overall_lin},
        "regions": {
            "Arabian Sea": {"model": arabian_cnn, "baseline": arabian_lin},
            "Bay of Bengal": {"model": bengal_cnn, "baseline": bengal_lin},
        },
        "per_depth": per_depth,
        "argo": {
            "overall": argo_overall,
            "baseline": argo_baseline,
            "n_profiles": len(argo_matchups),
            "per_depth": argo_by_depth,
            "matchups": argo_matchups,
        },
        "scatter_sample": scatter_samples,
        "incois_sanity_check": metadata.get("incois_sanity_check"),
    }

    with open(PROCESSED_DIR / "metrics.json", "w", encoding="utf-8") as f:
        json.dump(metrics, f, indent=2)

    return metrics


if __name__ == "__main__":
    result = run_evaluation()
    print(json.dumps({"n_samples": result["n_samples"], "overall": result["overall"]}, indent=2))
