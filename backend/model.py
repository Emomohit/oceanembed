"""PyTorch CPU model: Multi-scale CNN -> Residual -> CBAM -> U-Net -> FiLM Depth Head."""

from __future__ import annotations

from typing import Dict, Tuple

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

from .config import N_DEPTHS, TARGET_DEPTHS


class MultiScaleStem(nn.Module):
    """Parallel 3x3, 5x5, and 7x7 spatial convolutions fused with 1x1 projection."""

    def __init__(self, in_channels: int, out_channels: int) -> None:
        super().__init__()
        branch_ch = max(8, out_channels // 3)
        self.branch_3 = nn.Conv2d(in_channels, branch_ch, kernel_size=3, padding=1, bias=False)
        self.branch_5 = nn.Conv2d(in_channels, branch_ch, kernel_size=5, padding=2, bias=False)
        self.branch_7 = nn.Conv2d(in_channels, branch_ch, kernel_size=7, padding=3, bias=False)
        self.fuse = nn.Sequential(
            nn.BatchNorm2d(branch_ch * 3),
            nn.SiLU(inplace=True),
            nn.Conv2d(branch_ch * 3, out_channels, kernel_size=1, bias=False),
            nn.BatchNorm2d(out_channels),
            nn.SiLU(inplace=True),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        b3 = self.branch_3(x)
        b5 = self.branch_5(x)
        b7 = self.branch_7(x)
        return self.fuse(torch.cat([b3, b5, b7], dim=1))


class ResidualBlock(nn.Module):
    def __init__(self, channels: int) -> None:
        super().__init__()
        self.block = nn.Sequential(
            nn.Conv2d(channels, channels, kernel_size=3, padding=1, bias=False),
            nn.BatchNorm2d(channels),
            nn.SiLU(inplace=True),
            nn.Conv2d(channels, channels, kernel_size=3, padding=1, bias=False),
            nn.BatchNorm2d(channels),
        )
        self.act = nn.SiLU(inplace=True)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.act(x + self.block(x))


class ChannelAttention(nn.Module):
    def __init__(self, channels: int, reduction: int = 4) -> None:
        super().__init__()
        hidden = max(4, channels // reduction)
        self.mlp = nn.Sequential(
            nn.Linear(channels, hidden, bias=False),
            nn.SiLU(inplace=True),
            nn.Linear(hidden, channels, bias=False),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        b, c, _, _ = x.shape
        avg_pool = F.adaptive_avg_pool2d(x, 1).view(b, c)
        max_pool = F.adaptive_max_pool2d(x, 1).view(b, c)
        attn = torch.sigmoid(self.mlp(avg_pool) + self.mlp(max_pool)).view(b, c, 1, 1)
        return x * attn


class SpatialAttention(nn.Module):
    def __init__(self, kernel_size: int = 7) -> None:
        super().__init__()
        self.conv = nn.Conv2d(2, 1, kernel_size=kernel_size, padding=kernel_size // 2, bias=False)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        avg_out = torch.mean(x, dim=1, keepdim=True)
        max_out, _ = torch.max(x, dim=1, keepdim=True)
        attn = torch.sigmoid(self.conv(torch.cat([avg_out, max_out], dim=1)))
        return x * attn


class CBAM(nn.Module):
    """Convolutional Block Attention Module producing the 'satellite embedding'."""

    def __init__(self, channels: int) -> None:
        super().__init__()
        self.ca = ChannelAttention(channels)
        self.sa = SpatialAttention()

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.sa(self.ca(x))


class DepthConditionedHead(nn.Module):
    """FiLM-style depth embedding conditioning across the 15 target depth levels."""

    def __init__(self, feat_channels: int, n_depths: int = N_DEPTHS) -> None:
        super().__init__()
        depths_norm = torch.log1p(torch.tensor(TARGET_DEPTHS, dtype=torch.float32)) / np.log1p(1000.0)
        self.register_buffer("depths_norm", depths_norm)

        self.depth_mlp = nn.Sequential(
            nn.Linear(1, 32),
            nn.SiLU(inplace=True),
            nn.Linear(32, feat_channels * 2),
        )
        self.out_proj = nn.Sequential(
            nn.Conv2d(feat_channels, feat_channels // 2, kernel_size=3, padding=1),
            nn.SiLU(inplace=True),
            nn.Conv2d(feat_channels // 2, 1, kernel_size=1),
        )
        self.n_depths = n_depths

    def forward(self, feat: torch.Tensor) -> torch.Tensor:
        # feat: (B, C, H, W) -> returns (B, 15, H, W)
        b, c, h, w = feat.shape
        film = self.depth_mlp(self.depths_norm.view(self.n_depths, 1))  # (D, 2*C)
        gamma, beta = torch.chunk(film, 2, dim=-1)  # each (D, C)

        # Broadcast modulate: (B, D, C, H, W)
        modulated = feat.unsqueeze(1) * (1.0 + gamma.view(1, self.n_depths, c, 1, 1)) + beta.view(
            1, self.n_depths, c, 1, 1
        )
        modulated_flat = modulated.view(b * self.n_depths, c, h, w)
        temps = self.out_proj(modulated_flat).view(b, self.n_depths, h, w)
        return temps


class OceanEmbedNet(nn.Module):
    """Lightweight CPU U-Net + Multi-scale CNN + CBAM + FiLM depth-conditioned decoder."""

    def __init__(self, in_channels: int = 9, base_channels: int = 32, n_depths: int = N_DEPTHS) -> None:
        super().__init__()
        self.stem = MultiScaleStem(in_channels, base_channels)
        self.enc1 = ResidualBlock(base_channels)
        self.cbam1 = CBAM(base_channels)

        self.down1 = nn.Conv2d(base_channels, base_channels * 2, kernel_size=3, stride=2, padding=1)
        self.enc2 = ResidualBlock(base_channels * 2)
        self.cbam2 = CBAM(base_channels * 2)

        self.down2 = nn.Conv2d(base_channels * 2, base_channels * 4, kernel_size=3, stride=2, padding=1)
        self.bottleneck = nn.Sequential(
            ResidualBlock(base_channels * 4),
            CBAM(base_channels * 4),
        )

        # U-Net decoder with skip connections
        self.up2 = nn.Conv2d(base_channels * 4 + base_channels * 2, base_channels * 2, kernel_size=3, padding=1)
        self.dec2 = ResidualBlock(base_channels * 2)

        self.up1 = nn.Conv2d(base_channels * 2 + base_channels, base_channels, kernel_size=3, padding=1)
        self.dec1 = ResidualBlock(base_channels)

        self.depth_head = DepthConditionedHead(base_channels, n_depths=n_depths)

    def forward(self, x: torch.Tensor) -> Tuple[torch.Tensor, torch.Tensor]:
        s1 = self.cbam1(self.enc1(self.stem(x)))
        s2 = self.cbam2(self.enc2(F.silu(self.down1(s1))))
        bn = self.bottleneck(F.silu(self.down2(s2)))

        u2 = F.interpolate(bn, size=s2.shape[-2:], mode="bilinear", align_corners=False)
        d2 = self.dec2(F.silu(self.up2(torch.cat([u2, s2], dim=1))))

        u1 = F.interpolate(d2, size=s1.shape[-2:], mode="bilinear", align_corners=False)
        d1 = self.dec1(F.silu(self.up1(torch.cat([u1, s1], dim=1))))

        temps = self.depth_head(d1)
        return temps, bn


class MaskedPhysicsLoss(nn.Module):
    """Masked MSE ignoring land cells + vertical gradient smoothness regularization."""

    def __init__(self, smoothness_weight: float = 0.05) -> None:
        super().__init__()
        self.smoothness_weight = smoothness_weight

    def forward(
        self, pred: torch.Tensor, target: torch.Tensor, mask: torch.Tensor
    ) -> Tuple[torch.Tensor, Dict[str, float]]:
        # pred, target, mask: (B, D, H, W)
        valid = mask & torch.isfinite(target)
        denom = torch.clamp(valid.sum().float(), min=1.0)
        sq_err = torch.where(valid, (pred - torch.nan_to_num(target, nan=0.0)) ** 2, 0.0)
        mse_loss = sq_err.sum() / denom

        # Vertical gradient smoothness penalty
        d_pred = pred[:, 1:, :, :] - pred[:, :-1, :, :]
        d_tgt = torch.nan_to_num(target[:, 1:, :, :] - target[:, :-1, :, :], nan=0.0)
        v_valid = valid[:, 1:, :, :] & valid[:, :-1, :, :]
        v_denom = torch.clamp(v_valid.sum().float(), min=1.0)
        smooth_loss = torch.where(v_valid, (d_pred - d_tgt) ** 2, 0.0).sum() / v_denom

        total = mse_loss + self.smoothness_weight * smooth_loss
        return total, {
            "mse": float(mse_loss.detach().cpu()),
            "smooth": float(smooth_loss.detach().cpu()),
            "total": float(total.detach().cpu()),
        }


class PerDepthLinearBaseline:
    """Closed-form Ridge linear regression baseline per depth level for honest benchmarking."""

    def __init__(self, alpha: float = 1.0) -> None:
        self.alpha = alpha
        self.weights: np.ndarray | None = None  # (D, C+1)

    def fit(self, X: np.ndarray, y: np.ndarray, mask: np.ndarray) -> None:
        # X: (T, C, H, W), y: (T, D, H, W), mask: (H, W)
        t_len, c_len, _, _ = X.shape
        d_len = y.shape[1]
        X_flat = X.transpose(0, 2, 3, 1)[:, mask, :].reshape(-1, c_len)
        y_flat = y.transpose(0, 2, 3, 1)[:, mask, :].reshape(-1, d_len)

        self.weights = np.zeros((d_len, c_len + 1), dtype=np.float32)
        for d in range(d_len):
            valid = np.all(np.isfinite(X_flat), axis=1) & np.isfinite(y_flat[:, d])
            if np.sum(valid) < c_len + 2:
                continue
            Xd = np.column_stack([X_flat[valid], np.ones(np.sum(valid), dtype=np.float32)])
            yd = y_flat[valid, d]
            reg = self.alpha * np.eye(c_len + 1, dtype=np.float64)
            reg[-1, -1] = 0.0
            w = np.linalg.solve(Xd.T @ Xd + reg, Xd.T @ yd)
            self.weights[d] = w.astype(np.float32)

    def predict(self, X: np.ndarray) -> np.ndarray:
        assert self.weights is not None, "Linear baseline not fitted"
        t_len, c_len, h, w = X.shape
        d_len = self.weights.shape[0]
        X_flat = X.transpose(0, 2, 3, 1).reshape(-1, c_len)
        X_aug = np.column_stack([np.nan_to_num(X_flat, nan=0.0), np.ones(len(X_flat), dtype=np.float32)])
        preds = (X_aug @ self.weights.T).reshape(t_len, h, w, d_len).transpose(0, 3, 1, 2)
        return preds.astype(np.float32)

    def save(self, path: str) -> None:
        assert self.weights is not None
        np.savez(path, weights=self.weights, alpha=np.array([self.alpha]))

    @classmethod
    def load(cls, path: str) -> "PerDepthLinearBaseline":
        data = np.load(path)
        obj = cls(alpha=float(data["alpha"][0]))
        obj.weights = data["weights"]
        return obj
