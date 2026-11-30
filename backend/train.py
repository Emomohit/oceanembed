"""CPU training script for OceanEmbedNet + PerDepthLinearBaseline on 64x64 NIO patches."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict

import numpy as np
import torch
from torch.utils.data import DataLoader, Dataset

from .config import ARTIFACTS_DIR, INPUT_CHANNELS, N_DEPTHS, PROCESSED_DIR, TRAIN_CONFIG
from .model import MaskedPhysicsLoss, OceanEmbedNet, PerDepthLinearBaseline


class OceanPatchDataset(Dataset):
    """Samples random 64x64 patches from the harmonized 5-day NIO tensor."""

    def __init__(
        self,
        inputs_norm: np.ndarray,
        targets: np.ndarray,
        ocean_mask: np.ndarray,
        patch_size: int = 64,
        n_samples: int = 64,
        seed: int = 42,
    ) -> None:
        self.inputs = inputs_norm
        self.targets = targets
        self.mask = ocean_mask
        self.patch_size = patch_size
        self.n_samples = n_samples
        self.rng = np.random.default_rng(seed)

        self.t_len, _, self.h, self.w = inputs_norm.shape
        self.max_y = max(0, self.h - patch_size)
        self.max_x = max(0, self.w - patch_size)

    def __len__(self) -> int:
        return self.n_samples

    def __getitem__(self, idx: int):
        t = int(self.rng.integers(0, self.t_len))
        for _ in range(16):
            y0 = int(self.rng.integers(0, self.max_y + 1))
            x0 = int(self.rng.integers(0, self.max_x + 1))
            m_patch = self.mask[y0 : y0 + self.patch_size, x0 : x0 + self.patch_size]
            if np.mean(m_patch) > 0.25:
                break

        x_patch = self.inputs[t, :, y0 : y0 + self.patch_size, x0 : x0 + self.patch_size]
        y_patch = self.targets[t, :, y0 : y0 + self.patch_size, x0 : x0 + self.patch_size]
        m_3d = np.broadcast_to(m_patch[None, :, :], (N_DEPTHS, self.patch_size, self.patch_size)).copy()

        return (
            torch.from_numpy(np.nan_to_num(x_patch, nan=0.0)).float(),
            torch.from_numpy(y_patch).float(),
            torch.from_numpy(m_3d).bool(),
        )


def normalize_inputs(inputs_raw: np.ndarray, metadata: Dict[str, Any]) -> np.ndarray:
    normed = np.zeros_like(inputs_raw, dtype=np.float32)
    stats = metadata["norm_stats"]
    for idx, ch in enumerate(INPUT_CHANNELS):
        mean_v = stats[ch]["mean"]
        std_v = stats[ch]["std"] or 1.0
        normed[:, idx] = (inputs_raw[:, idx] - mean_v) / std_v
    return np.nan_to_num(normed, nan=0.0).astype(np.float32)


def train_models() -> Dict[str, Any]:
    """Train OceanEmbedNet and PerDepthLinearBaseline strictly from harmonized GLORYS/satellite data."""
    harmonized_path = PROCESSED_DIR / "harmonized.npz"
    meta_path = PROCESSED_DIR / "metadata.json"
    if not harmonized_path.is_file() or not meta_path.is_file():
        raise FileNotFoundError("Harmonized dataset not found. Run pipeline harmonization first.")

    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)

    with open(meta_path, "r", encoding="utf-8") as f:
        metadata = json.load(f)

    npz = np.load(harmonized_path)
    inputs_raw = npz["inputs_raw"]
    glorys_target = npz["glorys_target"]
    ocean_mask = npz["ocean_mask"].astype(bool)

    inputs_norm = normalize_inputs(inputs_raw, metadata)

    # 1. Fit per-depth linear regression baseline
    baseline = PerDepthLinearBaseline(alpha=1.0)
    baseline.fit(inputs_norm, glorys_target, ocean_mask)
    baseline.save(str(ARTIFACTS_DIR / "linear_baseline.npz"))

    # 2. Train PyTorch CPU OceanEmbedNet on random 64x64 patches
    torch.manual_seed(TRAIN_CONFIG["seed"])
    dataset = OceanPatchDataset(
        inputs_norm,
        glorys_target,
        ocean_mask,
        patch_size=TRAIN_CONFIG["patch_size"],
        n_samples=TRAIN_CONFIG["patches_per_epoch"],
        seed=TRAIN_CONFIG["seed"],
    )
    loader = DataLoader(dataset, batch_size=TRAIN_CONFIG["batch_size"], shuffle=True)

    model = OceanEmbedNet(
        in_channels=len(INPUT_CHANNELS),
        base_channels=TRAIN_CONFIG["base_channels"],
        n_depths=N_DEPTHS,
    )
    criterion = MaskedPhysicsLoss(smoothness_weight=TRAIN_CONFIG["smoothness_weight"])
    optimizer = torch.optim.AdamW(
        model.parameters(),
        lr=TRAIN_CONFIG["learning_rate"],
        weight_decay=TRAIN_CONFIG["weight_decay"],
    )

    history = []
    model.train()
    for epoch in range(1, TRAIN_CONFIG["epochs"] + 1):
        epoch_loss = 0.0
        steps = 0
        for xb, yb, mb in loader:
            optimizer.zero_grad()
            pred, _ = model(xb)
            loss, _ = criterion(pred, yb, mb)
            loss.backward()
            optimizer.step()
            epoch_loss += float(loss.detach().cpu())
            steps += 1
        history.append({"epoch": epoch, "loss": round(epoch_loss / max(1, steps), 5)})

    ckpt_path = ARTIFACTS_DIR / "oceanembed.pt"
    torch.save(
        {
            "state_dict": model.state_dict(),
            "config": TRAIN_CONFIG,
            "input_channels": INPUT_CHANNELS,
            "trained_at": datetime.now(timezone.utc).isoformat(),
            "history": history,
            "n_parameters": sum(p.numel() for p in model.parameters()),
        },
        ckpt_path,
    )

    return {
        "weights_path": str(ckpt_path),
        "baseline_path": str(ARTIFACTS_DIR / "linear_baseline.npz"),
        "epochs": TRAIN_CONFIG["epochs"],
        "final_loss": history[-1]["loss"] if history else None,
        "history": history,
    }


if __name__ == "__main__":
    summary = train_models()
    print(json.dumps(summary, indent=2))
