"""Unit tests:  python -m pytest -q"""
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
import torch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from smarthome import config as C  # noqa: E402
from smarthome import data as D  # noqa: E402
from smarthome import evaluation as E  # noqa: E402
from smarthome import features as F  # noqa: E402
from smarthome import training as T  # noqa: E402
from smarthome.models import build_model  # noqa: E402

needs_data = pytest.mark.skipif(not C.RAW_FILE.exists(), reason="run scripts/01_download_data.py first")


@pytest.fixture(scope="module")
def df():
    return D.load()


@needs_data
def test_data_and_split(df):
    assert len(df) == C.EXPECTED_ROWS
    s = D.split_index(df.index)
    assert df.index[s["test"][0]] == pd.Timestamp(C.TEST_START)
    for fold in D.cv_folds(df.index):
        assert fold["val"][1] <= s["test"][0]                 # validation never touches the test weeks


@needs_data
def test_features_are_causal(df):
    """Features at row t must not change when data after t is removed."""
    k = 3000
    for fn in (F.tabular_features, F.step_features):
        full = fn(df).iloc[:k]
        cut = fn(df.iloc[:k])
        pd.testing.assert_frame_equal(full, cut)


@needs_data
def test_targets_and_origins(df):
    e = df[C.TARGET].to_numpy()
    Y = F.targets(df)
    t = 5000
    assert np.allclose(Y[t], e[t + 1:t + 1 + C.HORIZON])
    fold = D.cv_folds(df.index)[0]
    tr = D.origins(*fold["train"], len(df))
    va = D.origins(*fold["val"], len(df))
    assert tr.max() + C.HORIZON < fold["train"][1]          # training targets end before validation
    assert va.min() + 1 >= fold["val"][0] and va.max() + C.HORIZON < fold["val"][1]
    assert tr.min() >= C.MIN_HISTORY - 1


@needs_data
def test_baselines(df):
    e = df[C.TARGET].to_numpy()
    o = np.array([1000, 2000])
    assert np.all(T.persistence(e, o)[:, 3] == e[o])
    assert np.all(T.seasonal_naive(e, o)[:, 0] == e[o + 1 - C.STEPS_PER_DAY])


def test_metrics():
    y = np.array([10.0, 20.0, 30.0])
    m = E.point_metrics(y, y + 1)
    assert m["MAE"] == pytest.approx(1.0) and m["RMSE"] == pytest.approx(1.0)
    Q = np.stack([y - 5, y, y + 5], axis=-1)[None]
    assert E.interval_metrics(y[None], Q)["coverage_80"] == 1.0
    assert E.pinball(y[None], Q) == pytest.approx(np.mean([0.1 * 5, 0, 0.1 * 5]) )
    a = E.peak_alerts(np.array([100, 900, 1000]), np.array([950, 100, 990]), 800, 900)
    assert (a["tp"], a["fp"], a["fn"]) == (1, 1, 1)


def test_quantiles_never_cross():
    torch.manual_seed(0)
    for name in ("LSTM", "Transformer"):
        m = build_model(name, 8, n_context=5).eval()
        q = m(torch.randn(16, 24, 8), torch.randn(16, 5)).detach().numpy()
        assert q.shape == (16, C.HORIZON, 3)
        assert np.all(q[..., 0] <= q[..., 1]) and np.all(q[..., 1] <= q[..., 2])


BUNDLE = C.MODELS_DIR / "final"


@needs_data
@pytest.mark.skipif(not (BUNDLE / "preprocessing.json").exists(), reason="run scripts/05_train_final.py first")
def test_streaming_matches_batch(df):
    """The gateway-style streaming forecaster must reproduce the offline forecasts."""
    from smarthome.online import StreamingForecaster

    meta = json.loads((BUNDLE / "preprocessing.json").read_text())
    batch = pd.read_parquet(C.RESULTS_DIR / "predictions_test.parquet")
    sf = StreamingForecaster(BUNDLE, "LSTM", seeds=meta["models"]["LSTM"]["seeds"])
    t_end = int(batch.origin.min()) + 3
    cols = [c for c in df.columns if c != "date"]
    out = None
    for t in range(t_end - sf.needed + 1, t_end + 1):
        out = sf.update(df.index[t], df.iloc[t][cols].to_dict())
    ref = batch[(batch.model == "LSTM") & (batch.origin == t_end)].sort_values("h")
    assert np.allclose(out["q50"], ref.q50.to_numpy(), atol=1e-3)
