"""Step 5: train the final models on the whole development period (11 Jan - 6 May 2016)
with the settings chosen in step 4, and forecast the three test weeks (7 - 27 May).

Also runs the sensor-ablation study (which data sources are worth collecting?) with
gradient boosting, on the test weeks and on the three cross-validation folds.

Usage:  python scripts/05_train_final.py [--seeds 5]
Outputs: results/predictions_test.parquet, results/predictions_seeds.parquet,
         results/ablation.csv, models/final/ (network weights, preprocessing, boosting models)
"""
import _bootstrap  # noqa: F401

import argparse
import json
import time

import joblib
import numpy as np
import pandas as pd
import torch

from smarthome import config as C
from smarthome import data as D
from smarthome import features as F
from smarthome import training as T

OUT = C.MODELS_DIR / "final"


def long_format(name, origins, index, Y, Q=None, P=None):
    """(n, H) or (n, H, 3) forecasts -> tidy rows (model, origin, time, h, y, q10, q50, q90)."""
    n = len(origins)
    rows = {"model": np.repeat(name, n * C.HORIZON), "origin": np.repeat(origins, C.HORIZON),
            "time": np.repeat(index[origins], C.HORIZON), "h": np.tile(np.arange(1, C.HORIZON + 1), n),
            "y": Y.ravel()}
    if Q is not None:
        rows.update({"q10": Q[..., 0].ravel(), "q50": Q[..., 1].ravel(), "q90": Q[..., 2].ravel()})
    else:
        rows.update({"q10": np.nan, "q50": P.ravel(), "q90": np.nan})
    return pd.DataFrame(rows)


def ablation(df, Y, folds, dev, test, n, max_iter):
    rows = []
    for label, groups in F.ABLATION_SETS.items():
        X = F.tabular_features(df, groups).to_numpy()
        for k, (tr, va) in enumerate(folds + [(dev, test)], start=1):
            g = T.fit_gbm(X[tr], Y[tr], max_iter=max_iter, quantiles=(0.5,))
            P = T.predict_gbm(g, X[va], quantiles=(0.5,))[..., 0]
            rows.append({"features": label, "groups": "+".join(groups), "n_features": X.shape[1],
                         "split": "test" if k == len(folds) + 1 else f"cv fold {k}",
                         "mae": float(np.mean(np.abs(P - Y[va]))),
                         "mae_hour_total": float(np.mean(np.abs(P.sum(1) - Y[va].sum(1))))})
        print(f"   ablation {label:24s} test MAE {rows[-1]['mae']:.2f} Wh", flush=True)
    return pd.DataFrame(rows)


def main(args):
    torch.set_num_threads(2)
    sel = json.loads((C.MODELS_DIR / "selected_config.json").read_text())
    df = D.load()
    n = len(df)
    e = df[C.TARGET].to_numpy()
    Y = F.targets(df)
    split = D.split_index(df.index)
    dev = D.origins(*split["dev"], n)
    test = D.origins(*split["test"], n)
    print(f"development origins {len(dev):,}  test origins {len(test):,}", flush=True)
    Xtab = F.tabular_features(df).to_numpy()
    Yt = Y[test]
    frames, seed_frames = [], []
    t0 = time.time()

    frames.append(long_format("Persistence", test, df.index, Yt, P=T.persistence(e, test)))
    frames.append(long_format("Seasonal naive", test, df.index, Yt, P=T.seasonal_naive(e, test)))
    prof = T.DailyProfile().fit(e[: split["dev"][1]], df.index[: split["dev"][1]])
    frames.append(long_format("Daily profile", test, df.index, Yt, P=prof.predict(df.index, test)))
    ridge = T.fit_ridge(Xtab[dev], Y[dev], sel["Ridge"]["alpha"])
    frames.append(long_format("Ridge", test, df.index, Yt, P=T.predict_ridge(ridge, Xtab[test])))
    rf = T.fit_forest(Xtab[dev], Y[dev])
    frames.append(long_format("Random forest", test, df.index, Yt, P=rf.predict(Xtab[test])))
    gbm = T.fit_gbm(Xtab[dev], Y[dev], max_iter=sel["Gradient boosting"]["max_iter"])
    frames.append(long_format("Gradient boosting", test, df.index, Yt, Q=T.predict_gbm(gbm, Xtab[test])))
    OUT.mkdir(parents=True, exist_ok=True)
    joblib.dump(gbm, OUT / "gradient_boosting.joblib", compress=3)
    print(f"baselines and gradient boosting done ({time.time() - t0:.0f} s)", flush=True)

    # ---------------------------------------------------------------- networks
    Zraw = F.step_features(df)
    step_std = F.Standardizer().fit(Zraw.to_numpy()[: split["dev"][1]])
    Z = step_std.transform(Zraw.to_numpy())
    ctx_cols = list(F.tabular_features(df.iloc[:200]).columns)
    ctx_std = F.Standardizer().fit(Xtab[dev])
    Ctx = ctx_std.transform(Xtab)
    meta = {"groups": list(F.ALL_GROUPS), "use_context": True, "log_target": T.TRAIN_CFG["log_target"],
            "step_columns": list(Zraw.columns), "context_columns": ctx_cols,
            "step_standardizer": step_std.to_dict(), "context_standardizer": ctx_std.to_dict(),
            "train_cfg": T.TRAIN_CFG, "trained_on": [str(df.index[0]), str(df.index[split["dev"][1] - 1])],
            "models": {}}
    for name in ("LSTM", "Transformer"):
        L, epochs = sel[name]["window"], sel[name]["epoch"]
        Xd, Xt = F.windows(Z, dev, L), F.windows(Z, test, L)
        Qs = []
        for seed in range(args.seeds):
            t1 = time.time()
            model, _ = T.train_network(name, Xd, Y[dev].astype(np.float32), epochs=epochs, seed=seed, Ctx=Ctx[dev])
            Q = T.predict_network(model, Xt, Ctx[test])
            Qs.append(Q)
            torch.save(model.state_dict(), OUT / f"{name}_seed{seed}.pt")
            seed_frames.append(long_format(name, test, df.index, Yt, Q=Q).assign(seed=seed))
            print(f"   {name} seed {seed}: test MAE {np.mean(np.abs(Q[..., 1] - Yt)):.2f} Wh ({time.time() - t1:.0f} s)", flush=True)
        frames.append(long_format(name, test, df.index, Yt, Q=np.mean(Qs, axis=0)))
        meta["models"][name] = {"window": L, "epochs": epochs, "seeds": list(range(args.seeds)),
                                "parameters": int(sum(p.numel() for p in model.parameters()))}
    (OUT / "preprocessing.json").write_text(json.dumps(meta))

    pred = pd.concat(frames, ignore_index=True)
    pred.to_parquet(C.RESULTS_DIR / "predictions_test.parquet", index=False)
    pd.concat(seed_frames, ignore_index=True)[["model", "seed", "origin", "h", "y", "q10", "q50", "q90"]].to_parquet(
        C.RESULTS_DIR / "predictions_seeds.parquet", index=False)
    summary = pred.assign(ae=(pred.q50 - pred.y).abs()).groupby("model").ae.mean().sort_values()
    print(summary.round(2).to_string(), flush=True)

    # ---------------------------------------------------------------- sensor ablation
    folds = [(D.origins(*f["train"], n), D.origins(*f["val"], n)) for f in D.cv_folds(df.index)]
    abl = ablation(df, Y, folds, dev, test, n, sel["Gradient boosting"]["max_iter"])
    abl.to_csv(C.RESULTS_DIR / "ablation.csv", index=False)
    print(f"done ({time.time() - t0:.0f} s)")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--seeds", type=int, default=5)
    main(ap.parse_args())
