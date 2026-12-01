"""Streaming forecaster: one 10-min reading in, a next-hour forecast out.

This is what a home energy gateway would run. It keeps just enough history in memory
(the model window plus 24 h for the daily features), recomputes the inputs with the
same functions used offline, and averages the quantile forecasts of the seed ensemble.
tests/test_pipeline.py checks that it reproduces the offline (batch) forecasts.
"""
from __future__ import annotations

import json
from collections import deque
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import torch

from . import config as C
from . import features as F
from .models import build_model
from .training import predict_network


class StreamingForecaster:
    """model_name: "LSTM", "Transformer" (seed ensembles) or "Gradient boosting"."""

    def __init__(self, bundle_dir: Path = C.MODELS_DIR / "final", model_name: str = "LSTM", seeds=None):
        bundle_dir = Path(bundle_dir)
        meta = json.loads((bundle_dir / "preprocessing.json").read_text())
        self.name = model_name
        self.groups = tuple(meta["groups"])
        self.models = []
        if model_name == "Gradient boosting":
            self.gbm = joblib.load(bundle_dir / "gradient_boosting.joblib")
            self.window = 1
        else:
            cfg = meta["models"][model_name]
            self.window = int(cfg["window"])
            self.use_context = bool(meta["use_context"])
            self.step_std = F.Standardizer.from_dict(meta["step_standardizer"])
            self.ctx_std = F.Standardizer.from_dict(meta["context_standardizer"]) if self.use_context else None
            n_feat = len(meta["step_columns"])
            n_ctx = len(meta["context_columns"]) if self.use_context else 0
            for seed in seeds if seeds is not None else cfg["seeds"]:
                m = build_model(model_name, n_feat, n_context=n_ctx)
                m.load_state_dict(torch.load(bundle_dir / f"{model_name}_seed{seed}.pt", map_location="cpu"))
                m.log_target = bool(meta.get("log_target", False))
                m.eval()
                self.models.append(m)
        self.needed = self.window + C.STEPS_PER_DAY            # window + 24 h for the daily inputs
        self.buffer: deque = deque(maxlen=self.needed)

    def update(self, time: pd.Timestamp, reading: dict) -> dict | None:
        """Add one 10-min reading (energy, lights, sensors, weather). Returns the forecast
        for the next six intervals, or None while the buffer is still filling."""
        self.buffer.append({"time": pd.Timestamp(time), **reading})
        if len(self.buffer) < self.needed:
            return None
        df = pd.DataFrame(list(self.buffer)).set_index("time")
        if self.name == "Gradient boosting":
            from .training import predict_gbm
            Q = predict_gbm(self.gbm, F.tabular_features(df, self.groups).to_numpy()[-1:])[0]
            return {"time": df.index[-1], "q10": Q[:, 0], "q50": Q[:, 1], "q90": Q[:, 2],
                    "next_hour_wh": float(Q[:, 1].sum())}
        Z = self.step_std.transform(F.step_features(df, self.groups).to_numpy()[-self.window:])[None]
        ctx = None
        if self.use_context:
            ctx = self.ctx_std.transform(F.tabular_features(df, self.groups).to_numpy()[-1:])
        Q = np.mean([predict_network(m, Z, ctx)[0] for m in self.models], axis=0)     # (H, 3)
        return {"time": df.index[-1], "q10": Q[:, 0], "q50": Q[:, 1], "q90": Q[:, 2],
                "next_hour_wh": float(Q[:, 1].sum())}
