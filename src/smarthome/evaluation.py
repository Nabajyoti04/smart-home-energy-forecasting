"""Forecast metrics, prediction-interval checks, peak alerts and a significance test."""
from __future__ import annotations

import numpy as np
from scipy import stats

from . import config as C


def point_metrics(y: np.ndarray, p: np.ndarray) -> dict:
    """MAE, RMSE, R2 and MAPE (energy is never zero in this data)."""
    y, p = np.asarray(y, float).ravel(), np.asarray(p, float).ravel()
    err = p - y
    ss_res = np.sum(err ** 2)
    ss_tot = np.sum((y - y.mean()) ** 2)
    return {"MAE": float(np.mean(np.abs(err))), "RMSE": float(np.sqrt(np.mean(err ** 2))),
            "R2": float(1 - ss_res / ss_tot), "MAPE": float(100 * np.mean(np.abs(err) / y))}


def per_horizon(Y: np.ndarray, P: np.ndarray) -> list[dict]:
    return [{"h": h + 1, "minutes": 10 * (h + 1), **point_metrics(Y[:, h], P[:, h])} for h in range(Y.shape[1])]


def hourly(Y: np.ndarray, P: np.ndarray) -> dict:
    """Metrics for the total energy of the coming hour (sum of the six intervals)."""
    return point_metrics(Y.sum(axis=1), P.sum(axis=1))


def interval_metrics(Y: np.ndarray, Q: np.ndarray) -> dict:
    """Q (n, H, 3) = 10 / 50 / 90 % quantiles. Nominal coverage of [q10, q90] is 80 %."""
    lo, hi = Q[..., 0], Q[..., 2]
    inside = (Y >= lo) & (Y <= hi)
    return {"coverage_80": float(inside.mean()), "width_Wh": float(np.mean(hi - lo)),
            "pinball": float(pinball(Y, Q))}


def pinball(Y: np.ndarray, Q: np.ndarray, quantiles=C.QUANTILES) -> float:
    q = np.asarray(quantiles)
    d = Y[..., None] - Q
    return float(np.mean(np.maximum(q * d, (q - 1) * d)))


def peak_alerts(y_hour: np.ndarray, p_hour: np.ndarray, event_threshold: float, alert_threshold: float) -> dict:
    """An event is a coming hour whose total energy reaches `event_threshold` Wh.
    An alert is raised when the forecast hourly total reaches `alert_threshold` Wh."""
    event = y_hour >= event_threshold
    alert = p_hour >= alert_threshold
    tp = int(np.sum(event & alert))
    fp = int(np.sum(~event & alert))
    fn = int(np.sum(event & ~alert))
    precision = tp / (tp + fp) if tp + fp else 0.0
    recall = tp / (tp + fn) if tp + fn else 0.0
    f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
    return {"events": int(event.sum()), "alerts": int(alert.sum()), "tp": tp, "fp": fp, "fn": fn,
            "precision": precision, "recall": recall, "f1": f1}


def best_alert_threshold(y_hour: np.ndarray, p_hour: np.ndarray, event_threshold: float) -> float:
    """Alert threshold that maximises F1 (chosen on validation data, then frozen)."""
    grid = np.quantile(p_hour, np.linspace(0.5, 0.995, 200))
    f1 = [peak_alerts(y_hour, p_hour, event_threshold, a)["f1"] for a in grid]
    return float(grid[int(np.argmax(f1))])


def diebold_mariano(loss_a: np.ndarray, loss_b: np.ndarray, lag: int = C.HORIZON) -> dict:
    """Diebold-Mariano test of equal accuracy with a Newey-West variance (overlapping
    forecasts are autocorrelated). Negative statistic = model A has the lower loss."""
    d = np.asarray(loss_a) - np.asarray(loss_b)
    n = len(d)
    dc = d - d.mean()
    gamma = [np.sum(dc[k:] * dc[: n - k]) / n for k in range(lag + 1)]
    var = gamma[0] + 2 * sum((1 - k / (lag + 1)) * gamma[k] for k in range(1, lag + 1))
    stat = d.mean() / np.sqrt(var / n)
    return {"mean_diff": float(d.mean()), "dm_stat": float(stat), "p_value": float(2 * stats.norm.sf(abs(stat)))}
