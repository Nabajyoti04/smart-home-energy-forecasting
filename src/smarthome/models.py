"""Sequence models that read the last L intervals and forecast the next hour as quantiles.

Both networks end in the same head: for each of the 6 future intervals it outputs the
median and two positive offsets, so the 10 % / 50 % / 90 % quantiles can never cross.
Targets are appliance energy in units of 100 Wh.
"""
from __future__ import annotations

import torch
from torch import nn
from torch.nn import functional as F

from . import config as C

TARGET_SCALE = 100.0   # Wh per model unit


class QuantileHead(nn.Module):
    def __init__(self, d_in: int, horizon: int = C.HORIZON, hidden: int = 64, dropout: float = 0.1):
        super().__init__()
        self.horizon = horizon
        self.net = nn.Sequential(nn.Linear(d_in, hidden), nn.GELU(), nn.Dropout(dropout), nn.Linear(hidden, horizon * 3))

    def forward(self, z: torch.Tensor) -> torch.Tensor:
        o = self.net(z).view(-1, self.horizon, 3)
        med = o[..., 0]
        lo = med - F.softplus(o[..., 1])
        hi = med + F.softplus(o[..., 2])
        return torch.stack([lo, med, hi], dim=-1)            # (B, H, 3) = q10, q50, q90


class ContextEncoder(nn.Module):
    """Optional summary features of the forecast origin (yesterday's energy at the target
    times, rolling statistics ...), joined to the sequence summary before the head."""

    def __init__(self, n_context: int, d_out: int = 32, dropout: float = 0.1):
        super().__init__()
        self.net = nn.Sequential(nn.Linear(n_context, d_out), nn.GELU(), nn.Dropout(dropout))

    def forward(self, c: torch.Tensor) -> torch.Tensor:
        return self.net(c)


class LSTMForecaster(nn.Module):
    """2-layer LSTM; its last hidden state summarises the window."""

    def __init__(self, n_features: int, n_context: int = 0, hidden: int = 64, layers: int = 2, dropout: float = 0.2):
        super().__init__()
        self.lstm = nn.LSTM(n_features, hidden, num_layers=layers, batch_first=True,
                            dropout=dropout if layers > 1 else 0.0)
        self.ctx = ContextEncoder(n_context) if n_context else None
        self.head = QuantileHead(hidden + (32 if n_context else 0), dropout=dropout)

    def forward(self, x: torch.Tensor, c: torch.Tensor | None = None) -> torch.Tensor:   # x: (B, L, F)
        out, _ = self.lstm(x)
        z = out[:, -1]
        if self.ctx is not None:
            z = torch.cat([z, self.ctx(c)], dim=-1)
        return self.head(z)


class TransformerForecaster(nn.Module):
    """Pre-norm Transformer encoder with learned positions; the last step and the
    window mean are pooled for the head."""

    def __init__(self, n_features: int, n_context: int = 0, d_model: int = 64, heads: int = 4, layers: int = 2,
                 ff: int = 128, dropout: float = 0.1, max_len: int = 288):
        super().__init__()
        self.inp = nn.Linear(n_features, d_model)
        self.pos = nn.Parameter(torch.zeros(1, max_len, d_model))
        nn.init.trunc_normal_(self.pos, std=0.02)
        layer = nn.TransformerEncoderLayer(d_model, heads, ff, dropout, batch_first=True, norm_first=True)
        self.encoder = nn.TransformerEncoder(layer, layers, enable_nested_tensor=False)
        self.norm = nn.LayerNorm(d_model)
        self.ctx = ContextEncoder(n_context) if n_context else None
        self.head = QuantileHead(2 * d_model + (32 if n_context else 0), dropout=dropout)

    def forward(self, x: torch.Tensor, c: torch.Tensor | None = None) -> torch.Tensor:
        L = x.size(1)
        h = self.inp(x) + self.pos[:, -L:]                   # positions counted back from "now"
        h = self.norm(self.encoder(h))
        z = torch.cat([h[:, -1], h.mean(dim=1)], dim=-1)
        if self.ctx is not None:
            z = torch.cat([z, self.ctx(c)], dim=-1)
        return self.head(z)


MODEL_CLASSES = {"LSTM": LSTMForecaster, "Transformer": TransformerForecaster}


def build_model(name: str, n_features: int, **kwargs) -> nn.Module:
    return MODEL_CLASSES[name](n_features, **kwargs)


def count_parameters(model: nn.Module) -> int:
    return sum(p.numel() for p in model.parameters() if p.requires_grad)


def pinball_loss(pred: torch.Tensor, y: torch.Tensor, quantiles=C.QUANTILES) -> torch.Tensor:
    """pred (B, H, Q), y (B, H)."""
    q = torch.tensor(quantiles, dtype=pred.dtype, device=pred.device)
    diff = y.unsqueeze(-1) - pred
    return torch.maximum(q * diff, (q - 1) * diff).mean()
