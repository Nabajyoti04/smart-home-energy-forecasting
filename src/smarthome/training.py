"""Training: the sequence networks and the classical baselines.

All models forecast the same thing from the same origins: the appliance energy of the
next six 10-min intervals. Networks and gradient boosting output the 10 / 50 / 90 %
quantiles; the median is the point forecast.
"""
from __future__ import annotations

import time

import numpy as np
import torch
from sklearn.compose import TransformedTargetRegressor
from sklearn.ensemble import HistGradientBoostingRegressor, RandomForestRegressor
from sklearn.linear_model import Ridge
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from . import config as C
from .models import TARGET_SCALE, build_model, pinball_loss

# ----------------------------------------------------------------------------- networks
TRAIN_CFG = {
    "max_epochs": 12,        # one-cycle schedule horizon; cross-validation picks where to stop
    "batch": 256,
    "lr": 1e-3,
    "weight_decay": 1e-4,
    "clip": 1.0,
    "noise": 0.05,           # Gaussian noise on standardised inputs (augmentation)
    "log_target": True,      # learn quantiles of log(1 + energy); quantiles survive the back-transform
}


def set_seed(seed: int) -> None:
    np.random.seed(seed)
    torch.manual_seed(seed)


def predict_network(model, X: np.ndarray, Ctx: np.ndarray | None = None, batch: int = 1024) -> np.ndarray:
    """Quantile forecasts in Wh, shape (n, H, 3)."""
    model.eval()
    out = []
    with torch.no_grad():
        for i in range(0, len(X), batch):
            c = None if Ctx is None else torch.from_numpy(Ctx[i:i + batch])
            out.append(model(torch.from_numpy(X[i:i + batch]), c).numpy())
    out = np.concatenate(out)
    out = np.expm1(out) if getattr(model, "log_target", False) else out * TARGET_SCALE
    return np.clip(out, 0, None)


def train_network(name: str, X: np.ndarray, Y: np.ndarray, epochs: int, seed: int = 0,
                  X_val: np.ndarray | None = None, Y_val: np.ndarray | None = None,
                  model_kwargs: dict | None = None, cfg: dict | None = None, verbose: bool = False,
                  Ctx: np.ndarray | None = None, Ctx_val: np.ndarray | None = None,
                  keep_val_predictions: bool = False):
    """Train on windows X (n, L, F) and targets Y (n, H) in Wh. Stops after `epochs` of a
    fixed one-cycle schedule over cfg['max_epochs'], so stopping at epoch E reproduces the
    run that cross-validation scored. Returns (model, history): per-epoch validation MAE in Wh
    (overall and per step) and, if asked, the validation forecasts of every epoch."""
    cfg = {**TRAIN_CFG, **(cfg or {})}
    set_seed(seed)
    n_ctx = 0 if Ctx is None else Ctx.shape[1]
    model = build_model(name, X.shape[-1], n_context=n_ctx, **(model_kwargs or {}))
    opt = torch.optim.AdamW(model.parameters(), lr=cfg["lr"], weight_decay=cfg["weight_decay"])
    steps_per_epoch = int(np.ceil(len(X) / cfg["batch"]))
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=cfg["lr"], total_steps=cfg["max_epochs"] * steps_per_epoch)
    model.log_target = bool(cfg["log_target"])
    Yn = np.log1p(Y) if model.log_target else Y / TARGET_SCALE
    Xt, Yt = torch.from_numpy(X), torch.from_numpy(Yn.astype(np.float32))
    Ct = None if Ctx is None else torch.from_numpy(Ctx)
    gen = torch.Generator().manual_seed(seed)
    history = {"mae": [], "mae_h": [], "predictions": []}
    for ep in range(1, epochs + 1):
        model.train()
        t0 = time.time()
        perm = torch.randperm(len(Xt), generator=gen)
        for i in range(0, len(Xt), cfg["batch"]):
            idx = perm[i:i + cfg["batch"]]
            xb = Xt[idx]
            if cfg["noise"]:
                xb = xb + cfg["noise"] * torch.randn(xb.shape, generator=gen)
            cb = None if Ct is None else Ct[idx]
            if cb is not None and cfg["noise"]:
                cb = cb + cfg["noise"] * torch.randn(cb.shape, generator=gen)
            loss = pinball_loss(model(xb, cb), Yt[idx])
            opt.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), cfg["clip"])
            opt.step()
            sched.step()
        if X_val is not None:
            P = predict_network(model, X_val, Ctx_val)
            mae = float(np.mean(np.abs(P[..., 1] - Y_val)))
            history["mae"].append(mae)
            history["mae_h"].append(np.mean(np.abs(P[..., 1] - Y_val), axis=0).tolist())
            if keep_val_predictions:
                history["predictions"].append(P.astype(np.float32))
            if verbose:
                print(f"    {name} seed {seed} epoch {ep:2d}  val MAE {mae:6.2f} Wh  ({time.time() - t0:.1f} s)")
    return model, history


# ----------------------------------------------------------------------------- baselines
def persistence(e: np.ndarray, origins: np.ndarray) -> np.ndarray:
    """Next hour = the last observed interval."""
    return np.repeat(e[origins][:, None], C.HORIZON, axis=1)


def seasonal_naive(e: np.ndarray, origins: np.ndarray) -> np.ndarray:
    """Next hour = the same hour yesterday."""
    idx = origins[:, None] + np.arange(1, C.HORIZON + 1)[None, :] - C.STEPS_PER_DAY
    return e[idx]


class DailyProfile:
    """Average energy for each 10-min slot of the day, separately for weekdays and weekends."""

    def fit(self, e: np.ndarray, index) -> "DailyProfile":
        slot = np.asarray(index.hour * 6 + index.minute // 10)
        wk = np.asarray(index.dayofweek >= 5).astype(int)
        self.table_ = np.zeros((2, C.STEPS_PER_DAY))
        for w in (0, 1):
            for s in range(C.STEPS_PER_DAY):
                m = (wk == w) & (slot == s)
                self.table_[w, s] = e[m].mean() if m.any() else e.mean()
        return self

    def predict(self, index, origins: np.ndarray) -> np.ndarray:
        out = np.zeros((len(origins), C.HORIZON))
        for h in range(1, C.HORIZON + 1):
            ts = index[origins] + np.timedelta64(10 * h, "m")      # clock time of target step h
            slot = np.asarray(ts.hour * 6 + ts.minute // 10)
            wk = np.asarray(ts.dayofweek >= 5).astype(int)
            out[:, h - 1] = self.table_[wk, slot]
        return out


def fit_ridge(X, Y, alpha: float = 10.0):  # noqa: N803
    """Ridge regression on log1p targets, one output per horizon."""
    model = make_pipeline(StandardScaler(), Ridge(alpha=alpha))
    model.fit(X, np.log1p(Y))
    return model


def predict_ridge(model, X):
    return np.clip(np.expm1(model.predict(X)), 0, None)


def fit_forest(X, Y, seed: int = 0, n_estimators: int = 300, min_samples_leaf: int = 5, max_features: float = 0.3):
    """Random forest on log1p targets (like ridge and the quantile models), so that it
    estimates a typical value rather than the mean of a right-skewed load, which MAE penalises.
    ``predict`` returns Wh."""
    forest = RandomForestRegressor(n_estimators=n_estimators, min_samples_leaf=min_samples_leaf,
                                   max_features=max_features, n_jobs=-1, random_state=seed)
    model = TransformedTargetRegressor(regressor=forest, func=np.log1p, inverse_func=np.expm1, check_inverse=False)
    model.fit(X, Y)
    return model


def fit_gbm(X, Y, max_iter: int = 300, learning_rate: float = 0.05, seed: int = 0, quantiles=C.QUANTILES):
    """Histogram gradient boosting, one model per horizon and quantile (pinball loss on
    log(1 + energy), like the networks)."""
    models = {}
    for h in range(Y.shape[1]):
        for q in quantiles:
            m = HistGradientBoostingRegressor(loss="quantile", quantile=q, max_iter=max_iter,
                                              learning_rate=learning_rate, max_leaf_nodes=31,
                                              min_samples_leaf=40, l2_regularization=1.0,
                                              random_state=seed)
            models[(h, q)] = m.fit(X, np.log1p(Y[:, h]))
    return models


def predict_gbm(models, X, quantiles=C.QUANTILES) -> np.ndarray:
    """Quantile forecasts in Wh, shape (n, H, len(quantiles))."""
    H = 1 + max(h for h, _ in models)
    out = np.zeros((len(X), H, len(quantiles)))
    for (h, q), m in models.items():
        out[:, h, quantiles.index(q)] = m.predict(X)
    out = np.sort(np.clip(np.expm1(out), 0, None), axis=-1)  # back to Wh; no crossing quantiles
    return out
