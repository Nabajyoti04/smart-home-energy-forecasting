"""Step 4: choose every setting by expanding-window cross-validation inside the
development period (the three test weeks are never touched here).

Three folds, each validating on a 14-day block and training on everything before it:
  ridge penalty, gradient-boosting iterations, network window length and epochs.
The criterion is the mean absolute error (Wh) over the six forecast steps, averaged over folds.

Usage:  python scripts/04_select_models.py   ->  results/cv_results.csv, models/selected_config.json,
                                                  results/cv_fold3_predictions.npz (for the alert threshold)
"""
import _bootstrap  # noqa: F401

import argparse
import json
import time

import numpy as np
import pandas as pd
import torch

from smarthome import config as C
from smarthome import data as D
from smarthome import features as F
from smarthome import training as T

RIDGE_ALPHAS = [1.0, 10.0, 100.0, 1000.0]
GBM_ITERS = [150, 300, 600]
WINDOWS = {"LSTM": [72, 144], "Transformer": [36, 72]}   # 6-24 h of history


def mae(P, Y):
    return float(np.mean(np.abs(P - Y)))


def main(args):
    torch.set_num_threads(2)
    df = D.load()
    n = len(df)
    e = df[C.TARGET].to_numpy()
    Y = F.targets(df)
    Xtab = F.tabular_features(df).to_numpy()
    Zraw = F.step_features(df).to_numpy()
    rows, fold3 = [], {}
    folds = D.cv_folds(df.index)
    for k, fold in enumerate(folds, start=1):
        tr = D.origins(*fold["train"], n)
        va = D.origins(*fold["val"], n)
        Yv = Y[va]
        print(f"fold {k}: validate {fold['name']}  ({len(tr):,} train / {len(va):,} validation origins)", flush=True)

        def log(model, setting, epoch, P, Q=None):
            rows.append({"fold": k, "model": model, "setting": setting, "epoch": epoch, "mae": mae(P, Yv),
                         **{f"mae_h{h + 1}": float(np.mean(np.abs(P[:, h] - Yv[:, h]))) for h in range(C.HORIZON)}})
            if k == len(folds):
                fold3[f"{model}|{setting}|{epoch}"] = P if Q is None else Q

        log("Persistence", "-", 0, T.persistence(e, va))
        log("Seasonal naive", "-", 0, T.seasonal_naive(e, va))
        prof = T.DailyProfile().fit(e[: fold["train"][1]], df.index[: fold["train"][1]])
        log("Daily profile", "-", 0, prof.predict(df.index, va))
        for a in RIDGE_ALPHAS:
            log("Ridge", f"alpha={a:g}", 0, T.predict_ridge(T.fit_ridge(Xtab[tr], Y[tr], a), Xtab[va]))
        t0 = time.time()
        rf = T.fit_forest(Xtab[tr], Y[tr])
        log("Random forest", "default", 0, rf.predict(Xtab[va]))
        print(f"   baselines done ({time.time() - t0:.0f} s)", flush=True)
        for it in GBM_ITERS:
            g = T.fit_gbm(Xtab[tr], Y[tr], max_iter=it)
            Q = T.predict_gbm(g, Xtab[va])
            log("Gradient boosting", f"iter={it}", 0, Q[..., 1], Q)
        print(f"   gradient boosting done ({time.time() - t0:.0f} s)", flush=True)

        step_std = F.Standardizer().fit(Zraw[: fold["train"][1]])
        Z = step_std.transform(Zraw)
        ctx_std = F.Standardizer().fit(Xtab[tr])
        Ctx = ctx_std.transform(Xtab)
        for name in args.models:
            for L in WINDOWS[name]:
                t0 = time.time()
                Xtr, Xva = F.windows(Z, tr, L), F.windows(Z, va, L)
                model, hist = T.train_network(name, Xtr, Y[tr].astype(np.float32), epochs=T.TRAIN_CFG["max_epochs"],
                                              seed=0, X_val=Xva, Y_val=Yv, Ctx=Ctx[tr], Ctx_val=Ctx[va],
                                              keep_val_predictions=k == len(folds))
                for ep, m in enumerate(hist["mae"], start=1):
                    rows.append({"fold": k, "model": name, "setting": f"window={L}", "epoch": ep, "mae": m,
                                 **{f"mae_h{h + 1}": v for h, v in enumerate(hist["mae_h"][ep - 1])}})
                if k == len(folds):
                    for ep, Q in enumerate(hist["predictions"], start=1):
                        fold3[f"{name}|window={L}|{ep}"] = Q
                best = int(np.argmin(hist["mae"])) + 1
                print(f"   {name:11s} window {L:3d}: best {min(hist['mae']):.2f} Wh at epoch {best}  ({time.time() - t0:.0f} s)", flush=True)
        pd.DataFrame(rows).to_csv(C.RESULTS_DIR / "cv_results.csv", index=False)

    cv = pd.DataFrame(rows)
    mean = cv.groupby(["model", "setting", "epoch"]).mae.mean().reset_index()
    selected = {}
    for model, g in mean.groupby("model"):
        b = g.loc[g.mae.idxmin()]
        selected[model] = {"setting": b.setting, "epoch": int(b.epoch), "cv_mae": round(float(b.mae), 3)}
    for name in args.models:
        s = selected[name]
        s["window"] = int(s["setting"].split("=")[1])
    selected["Ridge"]["alpha"] = float(selected["Ridge"]["setting"].split("=")[1])
    selected["Gradient boosting"]["max_iter"] = int(selected["Gradient boosting"]["setting"].split("=")[1])
    C.MODELS_DIR.mkdir(exist_ok=True)
    (C.MODELS_DIR / "selected_config.json").write_text(json.dumps(selected, indent=2))
    np.savez_compressed(C.RESULTS_DIR / "cv_fold3_predictions.npz", origins=D.origins(*folds[-1]["val"], n),
                        **{k.replace("|", "__").replace("=", "-"): v for k, v in fold3.items()})
    print(json.dumps(selected, indent=2))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", nargs="+", default=["LSTM", "Transformer"])
    main(ap.parse_args())
