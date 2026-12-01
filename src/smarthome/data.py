"""Download, load and split the smart-home dataset."""
from __future__ import annotations

import urllib.request

import numpy as np
import pandas as pd

from . import config as C


def download(force: bool = False) -> None:
    """Fetch the CSV (12 MB) from the dataset author's public repository."""
    C.RAW_DIR.mkdir(parents=True, exist_ok=True)
    if C.RAW_FILE.exists() and not force:
        return
    tmp = C.RAW_FILE.with_suffix(".part")
    urllib.request.urlretrieve(C.DATA_URL, tmp)
    tmp.replace(C.RAW_FILE)


def load(path=None) -> pd.DataFrame:
    """Return the data indexed by time stamp, one row per 10-min interval, checked for gaps."""
    df = pd.read_csv(path or C.RAW_FILE, parse_dates=["date"])
    df = df.set_index("date").sort_index()
    df.index.name = "time"
    step = df.index.to_series().diff().dropna()
    if len(df) != C.EXPECTED_ROWS:
        raise ValueError(f"expected {C.EXPECTED_ROWS} rows, found {len(df)}")
    if not (step == pd.Timedelta(minutes=C.INTERVAL_MIN)).all():
        raise ValueError("time stamps are not evenly spaced at 10 min")
    if df.isna().any().any():
        raise ValueError("missing values in the raw data")
    return df.astype(float)


def split_index(index: pd.DatetimeIndex) -> dict:
    """Integer positions of the development and test periods."""
    test0 = int(np.searchsorted(index.values, np.datetime64(C.TEST_START)))
    return {"dev": (0, test0), "test": (test0, len(index))}


def cv_folds(index: pd.DatetimeIndex) -> list[dict]:
    """Expanding-window folds: train on [0, a), validate on [a, b)."""
    folds = []
    for a, b in C.CV_BLOCKS:
        ia = int(np.searchsorted(index.values, np.datetime64(a)))
        ib = int(np.searchsorted(index.values, np.datetime64(b)))
        folds.append({"train": (0, ia), "val": (ia, ib), "name": f"{a[:10]} to {b[:10]}"})
    return folds


def origins(lo: int, hi: int, n: int, horizon: int = C.HORIZON, min_history: int = C.MIN_HISTORY) -> np.ndarray:
    """Forecast origins t whose targets t+1 .. t+horizon all fall inside [lo, hi).
    History before lo may be used (it is the past); targets outside [lo, hi) may not."""
    first = max(lo - 1, min_history - 1)
    last = min(hi, n) - 1 - horizon
    return np.arange(first, last + 1)
