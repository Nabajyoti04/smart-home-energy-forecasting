"""Model inputs. Every feature at row t uses data up to and including t only (causal),
so a forecast made at t never sees the future. tests/test_pipeline.py checks this.

Feature groups (used by the sensor-ablation study):
* history  - past appliance energy: lags, same time yesterday, rolling statistics
* time     - time of day, day of week, weekend flag (known in advance)
* lights   - sub-metered lighting energy
* weather  - outdoor weather from the airport station
* indoor   - the 18 channels of the ZigBee network (temperature + humidity in 9 places)
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from . import config as C

GROUPS = ("history", "time", "lights", "weather", "indoor")
ABLATION_SETS = {
    "History + time": ("history", "time"),
    "+ lights": ("history", "time", "lights"),
    "+ weather": ("history", "time", "lights", "weather"),
    "+ ZigBee sensors (all)": ("history", "time", "lights", "weather", "indoor"),
}
ALL_GROUPS = ABLATION_SETS["+ ZigBee sensors (all)"]


def time_features(index: pd.DatetimeIndex) -> pd.DataFrame:
    minute = index.hour * 60 + index.minute
    dow = index.dayofweek
    return pd.DataFrame({
        "tod_sin": np.sin(2 * np.pi * minute / 1440), "tod_cos": np.cos(2 * np.pi * minute / 1440),
        "dow_sin": np.sin(2 * np.pi * dow / 7), "dow_cos": np.cos(2 * np.pi * dow / 7),
        "weekend": (dow >= 5).astype(float),
    }, index=index)


def targets(df: pd.DataFrame, horizon: int = C.HORIZON) -> np.ndarray:
    """Y[t, h-1] = appliance energy in interval t+h (NaN past the end)."""
    e = df[C.TARGET].to_numpy()
    n = len(e)
    Y = np.full((n, horizon), np.nan)
    for h in range(1, horizon + 1):
        Y[: n - h, h - 1] = e[h:]
    return Y


def tabular_features(df: pd.DataFrame, groups=ALL_GROUPS) -> pd.DataFrame:
    """One row per forecast origin t for the ridge / random-forest / gradient-boosting models."""
    e = df[C.TARGET]
    le = np.log1p(e)
    cols = {}
    if "history" in groups:
        for k in range(6):                                   # last hour, 10-min steps
            cols[f"log_e_lag{k}"] = le.shift(k)
        for h in range(1, C.HORIZON + 1):                    # same time yesterday, for each target step
            cols[f"log_e_day_h{h}"] = le.shift(C.STEPS_PER_DAY - h)
        for w, name in [(6, "1h"), (18, "3h"), (36, "6h"), (144, "24h")]:
            cols[f"e_mean_{name}"] = e.rolling(w).mean()
        cols["e_max_1h"] = e.rolling(6).max()
        cols["e_std_1h"] = e.rolling(6).std()
    if "time" in groups:
        for c, v in time_features(df.index).items():
            cols[c] = v
    if "lights" in groups:
        cols["lights"] = df["lights"]
        cols["lights_sum_1h"] = df["lights"].rolling(6).sum()
    if "weather" in groups:
        for c in C.WEATHER_COLUMNS:
            cols[c] = df[c]
        cols["T_out_diff_1h"] = df["T_out"].diff(6)
        cols["Press_diff_1h"] = df["Press_mm_hg"].diff(6)
    if "indoor" in groups:
        for c in C.WSN_COLUMNS:
            cols[c] = df[c]
            cols[f"{c}_diff_1h"] = df[c].diff(6)
    return pd.DataFrame(cols, index=df.index)


def step_features(df: pd.DataFrame, groups=ALL_GROUPS) -> pd.DataFrame:
    """Per-time-step inputs for the sequence models (read as a window of the last L steps)."""
    cols = {}
    if "history" in groups:
        le = np.log1p(df[C.TARGET])
        cols["log_e"] = le
        cols["log_e_yesterday"] = le.shift(C.STEPS_PER_DAY)          # same time 24 h earlier
    if "time" in groups:
        cols.update(time_features(df.index).to_dict("series"))
    if "lights" in groups:
        cols["lights"] = df["lights"]
    if "weather" in groups:
        cols.update({c: df[c] for c in C.WEATHER_COLUMNS})
    if "indoor" in groups:
        cols.update({c: df[c] for c in C.WSN_COLUMNS})
    return pd.DataFrame(cols, index=df.index)


class Standardizer:
    """z-score with statistics from the training rows only."""

    def fit(self, X: np.ndarray) -> "Standardizer":
        self.mean_ = np.nanmean(X, axis=0)
        self.std_ = np.nanstd(X, axis=0)
        self.std_[self.std_ < 1e-8] = 1.0
        return self

    def transform(self, X: np.ndarray) -> np.ndarray:
        """Missing values (only in the first day, before 24 h of history exist) become 0 = the mean."""
        return np.nan_to_num((X - self.mean_) / self.std_, nan=0.0).astype(np.float32)

    def to_dict(self) -> dict:
        return {"mean": self.mean_.tolist(), "std": self.std_.tolist()}

    @classmethod
    def from_dict(cls, d: dict) -> "Standardizer":
        s = cls()
        s.mean_, s.std_ = np.asarray(d["mean"]), np.asarray(d["std"])
        return s


def windows(Z: np.ndarray, origins: np.ndarray, length: int) -> np.ndarray:
    """Stack the windows Z[t-length+1 .. t] for every origin t -> (n, length, features)."""
    idx = origins[:, None] + np.arange(-length + 1, 1)[None, :]
    return Z[idx]
