"""Step 6: score every model on the three test weeks and draw the result figures.

Usage:  python scripts/06_evaluate.py
Outputs: results/metrics_summary.csv, metrics_horizon.csv, alerts.csv, dm_tests.csv,
         room_importance.csv, edge.json, summary.json and figures fig08-fig14.
"""
import _bootstrap  # noqa: F401

import io
import json
import time

import joblib
import matplotlib.dates as mdates
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import torch

from smarthome import config as C
from smarthome import data as D
from smarthome import evaluation as E
from smarthome import features as F
from smarthome import plots as P
from smarthome.models import build_model

ORDER = ["Persistence", "Seasonal naive", "Daily profile", "Ridge", "Random forest", "Gradient boosting",
         "LSTM", "Transformer"]
QUANTILE_MODELS = ["Gradient boosting", "LSTM", "Transformer"]


def cube(pred, model, col):
    d = pred[pred.model == model].sort_values(["origin", "h"])
    return d[col].to_numpy().reshape(-1, C.HORIZON)


def metric_tables(pred):
    rows, hrows = [], []
    Yt = cube(pred, ORDER[0], "y")
    base = np.mean(np.abs(cube(pred, "Persistence", "q50") - Yt))
    for m in ORDER:
        Pm = cube(pred, m, "q50")
        pm = E.point_metrics(Yt, Pm)
        hm = E.hourly(Yt, Pm)
        row = {"model": m, **pm, "skill_vs_persistence": 1 - pm["MAE"] / base,
               "hour_MAE": hm["MAE"], "hour_RMSE": hm["RMSE"], "hour_R2": hm["R2"], "hour_MAPE": hm["MAPE"]}
        if m in QUANTILE_MODELS:
            Q = np.stack([cube(pred, m, c) for c in ("q10", "q50", "q90")], axis=-1)
            row.update(E.interval_metrics(Yt, Q))
            for h in range(C.HORIZON):
                inside = (Yt[:, h] >= Q[:, h, 0]) & (Yt[:, h] <= Q[:, h, 2])
                hrows_cov = {"model": m, "h": h + 1, "coverage_80": float(inside.mean())}
                hrows.append(hrows_cov)
        rows.append(row)
    per_h = []
    for m in ORDER:
        for r in E.per_horizon(Yt, cube(pred, m, "q50")):
            per_h.append({"model": m, **r})
    cov = pd.DataFrame(hrows)
    return pd.DataFrame(rows), pd.DataFrame(per_h).merge(cov, on=["model", "h"], how="left")


def alerts(pred, df, sel):
    """Peak-hour alerts. Event = the coming hour's total reaches the 90th percentile of hourly
    totals in the development period. Each model's alert threshold is the one that maximised
    F1 on the last cross-validation block, frozen before looking at the test weeks."""
    n = len(df)
    Y = F.targets(df)
    split = D.split_index(df.index)
    dev = D.origins(*split["dev"], n)
    event_thr = float(np.percentile(Y[dev].sum(1), 90))
    cvp = np.load(C.RESULTS_DIR / "cv_fold3_predictions.npz")
    va = cvp["origins"]
    yv = Y[va].sum(1)
    keys = {"Persistence": "Persistence__-__0", "Seasonal naive": "Seasonal naive__-__0",
            "Daily profile": "Daily profile__-__0",
            "Ridge": f"Ridge__alpha-{sel['Ridge']['alpha']:g}__0", "Random forest": "Random forest__default__0",
            "Gradient boosting": f"Gradient boosting__iter-{sel['Gradient boosting']['max_iter']}__0",
            "LSTM": f"LSTM__window-{sel['LSTM']['window']}__{sel['LSTM']['epoch']}",
            "Transformer": f"Transformer__window-{sel['Transformer']['window']}__{sel['Transformer']['epoch']}"}
    Yt = cube(pred, ORDER[0], "y").sum(1)
    rows = []
    for m in ORDER:
        v = cvp[keys[m]]
        pv = (v[..., 1] if v.ndim == 3 else v).sum(1)
        thr = E.best_alert_threshold(yv, pv, event_thr)
        res = E.peak_alerts(Yt, cube(pred, m, "q50").sum(1), event_thr, thr)
        rows.append({"model": m, "event_threshold_wh": event_thr, "alert_threshold_wh": thr, **res})
    return pd.DataFrame(rows), event_thr


def dm_tests(pred):
    Yt = cube(pred, ORDER[0], "y")
    loss = {m: np.mean(np.abs(cube(pred, m, "q50") - Yt), axis=1) for m in ORDER}
    pairs = [("Gradient boosting", "LSTM"), ("Gradient boosting", "Transformer"), ("LSTM", "Transformer"),
             ("Gradient boosting", "Random forest"), ("LSTM", "Persistence"), ("Gradient boosting", "Persistence")]
    return pd.DataFrame([{"model_a": a, "model_b": b, **E.diebold_mariano(loss[a], loss[b])} for a, b in pairs])


def room_importance(df, sel, test, Y, repeats=3):
    """Grouped permutation importance for the gradient-boosting median forecasts: shuffle all
    inputs of one room (or one data source) together and measure the MAE increase."""
    gbm = joblib.load(C.MODELS_DIR / "final" / "gradient_boosting.joblib")
    X = F.tabular_features(df)
    cols = list(X.columns)
    Xt = X.to_numpy()[test]
    med = {h: m for (h, q), m in gbm.items() if q == 0.5}

    def mae(Xm):
        return float(np.mean([np.mean(np.abs(np.expm1(med[h].predict(Xm)) - Y[test][:, h])) for h in range(C.HORIZON)]))

    base = mae(Xt)
    groups = {f"{C.ROOMS[i]} (T{i}, RH_{i})": [c for c in cols if c.startswith((f"T{i}", f"RH_{i}"))] for i in C.ROOMS}
    groups["Weather station"] = [c for c in cols if c in C.WEATHER_COLUMNS or c in ("T_out_diff_1h", "Press_diff_1h")]
    groups["Lights meter"] = ["lights", "lights_sum_1h"]
    groups["Time of day / week"] = ["tod_sin", "tod_cos", "dow_sin", "dow_cos", "weekend"]
    groups["Energy history"] = [c for c in cols if c.startswith(("log_e", "e_"))]
    rng = np.random.default_rng(0)
    rows = []
    for g, gc in groups.items():
        idx = [cols.index(c) for c in gc]
        incs = []
        for _ in range(repeats):
            Xp = Xt.copy()
            perm = rng.permutation(len(Xp))
            Xp[:, idx] = Xt[perm][:, idx]
            incs.append(mae(Xp) - base)
        rows.append({"group": g, "n_inputs": len(idx), "mae_increase_wh": float(np.mean(incs)),
                     "kind": "ZigBee room" if g.split(" (")[0] in C.ROOMS.values() else "other"})
    return pd.DataFrame(rows).sort_values("mae_increase_wh", ascending=False), base


def edge_benchmark(sel, df):
    """Model size and single-forecast latency on this CPU, 1 thread (a gateway-class budget)."""
    meta = json.loads((C.MODELS_DIR / "final" / "preprocessing.json").read_text())
    torch.set_num_threads(1)
    out = {}
    nf, nc = len(meta["step_columns"]), len(meta["context_columns"])
    for name in ("LSTM", "Transformer"):
        L = meta["models"][name]["window"]
        m = build_model(name, nf, n_context=nc)
        m.load_state_dict(torch.load(C.MODELS_DIR / "final" / f"{name}_seed0.pt", map_location="cpu"))
        m.eval()
        x, c = torch.randn(1, L, nf), torch.randn(1, nc)
        with torch.no_grad():
            ts = torch.jit.trace(m, (x, c), check_trace=False)   # eval mode: deterministic graph
            x2, c2 = torch.randn(8, L, nf), torch.randn(8, nc)
            assert torch.allclose(ts(x2, c2), m(x2, c2), atol=1e-5), "TorchScript export differs from the model"
        buf = io.BytesIO()
        torch.jit.save(ts, buf)
        with torch.no_grad():
            for _ in range(20):
                ts(x, c)
            times = []
            for _ in range(200):
                t0 = time.perf_counter()
                ts(x, c)
                times.append(time.perf_counter() - t0)
        out[name] = {"parameters": meta["models"][name]["parameters"], "torchscript_kb": len(buf.getvalue()) / 1024,
                     "ms_per_forecast_1_model": 1000 * float(np.median(times)),
                     "ms_per_forecast_ensemble": 1000 * float(np.median(times)) * len(meta["models"][name]["seeds"])}
    gbm_path = C.MODELS_DIR / "final" / "gradient_boosting.joblib"
    gbm = joblib.load(gbm_path)
    x = F.tabular_features(df).to_numpy()[-1:]
    for _ in range(3):
        [m.predict(x) for m in gbm.values()]
    times = []
    for _ in range(50):
        t0 = time.perf_counter()
        [m.predict(x) for m in gbm.values()]
        times.append(time.perf_counter() - t0)
    out["Gradient boosting"] = {"models": len(gbm), "joblib_kb": gbm_path.stat().st_size / 1024,
                                "ms_per_forecast_all_quantiles": 1000 * float(np.median(times))}
    torch.set_num_threads(2)
    return out


# ------------------------------------------------------------------------------ figures
def fig_cv(sel):
    cv = pd.read_csv(C.RESULTS_DIR / "cv_results.csv")
    mean = cv.groupby(["model", "setting", "epoch"]).mae.mean().reset_index()
    fig, axes = plt.subplots(1, 2, figsize=(10, 3.6), sharey=True)
    flat = {m: mean[(mean.model == m)].mae.min() for m in ["Gradient boosting", "Random forest", "Ridge", "Persistence"]}
    for ax, name in zip(axes, ["LSTM", "Transformer"]):
        settings = sorted(mean[mean.model == name].setting.unique(), key=lambda st: int(st.split("=")[1]))
        for setting, ls in zip(settings, ["-", "--"]):
            g = mean[(mean.model == name) & (mean.setting == setting)]
            ax.plot(g.epoch, g.mae, ls, color=P.MODEL_COLORS[name], lw=2, label=f"{name}, {int(setting.split('=')[1]) // 6} h window")
        for m, v in flat.items():
            ax.axhline(v, color=P.MODEL_COLORS[m], lw=1.2, ls=":" if m == "Persistence" else "-", label=f"{m} (best setting)")
        s = sel[name]
        best = mean[(mean.model == name) & (mean.setting == s["setting"]) & (mean.epoch == s["epoch"])].mae.iloc[0]
        ax.plot([s["epoch"]], [best], "o", color=P.INK, ms=7, zorder=5)
        ax.annotate(f"chosen: {s['window'] // 6} h window, {s['epoch']} epochs", (s["epoch"], best),
                    xytext=(s["epoch"] - 0.3, best + 2.4), fontsize=8, color=P.INK2, ha="right",
                    arrowprops=dict(arrowstyle="-", color=P.INK2, lw=0.8))
        ax.set_title(name)
        ax.set_xlabel("Epoch")
        ax.set_xticks(range(2, 13, 2))
        ax.set_ylim(28, 46)
        ax.legend(fontsize=7, loc="upper right")
    axes[0].set_ylabel("Validation MAE [Wh], mean of 3 folds")
    P.save(fig, C.FIG_DIR / "fig08_cv_curves.png")


def fig_horizon(per_h):
    fig, ax = plt.subplots(figsize=(8, 3.8))
    for m in ORDER:
        g = per_h[per_h.model == m]
        ax.plot(g.minutes, g.MAE, "o-", color=P.MODEL_COLORS[m], lw=2 if m in QUANTILE_MODELS else 1.3, ms=4, label=m)
    ax.set_xticks(range(10, 61, 10))
    ax.set_xlabel("Forecast horizon [minutes ahead]")
    ax.set_ylabel("MAE on the test weeks [Wh per 10 min]")
    ax.set_title("Error grows with the horizon; gradient boosting is lowest at every step")
    ax.legend(fontsize=8, ncol=2)
    P.save(fig, C.FIG_DIR / "fig09_mae_by_horizon.png")


def fig_examples(pred, df):
    start, end = pd.Timestamp("2016-05-14 06:00"), pd.Timestamp("2016-05-16 06:00")
    fig, axes = plt.subplots(2, 1, figsize=(10, 5.6), sharex=True)
    for ax, m in zip(axes, ["Gradient boosting", "LSTM"]):
        d = pred[(pred.model == m) & (pred.h == 6)].copy()
        d["target_time"] = d.time + pd.Timedelta(minutes=60)
        d = d[(d.target_time >= start) & (d.target_time <= end)]
        act = df.loc[start:end, C.TARGET]
        ax.plot(act.index, act, color=P.TEAL, lw=1.1, label="Measured")
        ax.fill_between(d.target_time, d.q10, d.q90, color=P.MODEL_COLORS[m], alpha=0.18, lw=0, label="80 % interval")
        ax.plot(d.target_time, d.q50, color=P.MODEL_COLORS[m], lw=1.4, label=f"{m}, forecast made 1 h earlier")
        ax.set_ylabel("Wh per 10 min")
        ax.set_title(m)
        ax.set_ylim(0, 760)
        ax.legend(loc="upper left", fontsize=8, ncol=3)
    axes[1].xaxis.set_major_locator(mdates.HourLocator(byhour=[0, 6, 12, 18]))
    axes[1].xaxis.set_major_formatter(mdates.DateFormatter("%a %H:%M"))
    P.save(fig, C.FIG_DIR / "fig10_forecast_examples.png")


def fig_ablation(abl):
    m = abl.groupby(["features", "split"]).mae.mean().unstack()
    order = list(F.ABLATION_SETS)
    cv = abl[abl.split != "test"].groupby("features").mae.mean().reindex(order)
    te = m["test"].reindex(order)
    fig, ax = plt.subplots(figsize=(8, 3.4))
    x = np.arange(len(order))
    b1 = ax.bar(x - 0.18, cv, 0.36, color="#94a3b8", label="Cross-validation (mean of 3 folds)")
    b2 = ax.bar(x + 0.18, te, 0.36, color=P.MODEL_COLORS["Gradient boosting"], label="Test weeks")
    ax.bar_label(b1, fmt="%.1f", fontsize=8, padding=2)
    ax.bar_label(b2, fmt="%.1f", fontsize=8, padding=2)
    ax.set_xticks(x, order, fontsize=9)
    ax.set_ylim(min(cv.min(), te.min()) - 4, max(cv.max(), te.max()) + 2.5)
    ax.set_ylabel("MAE [Wh per 10 min]")
    ax.set_title("Lights, weather and ZigBee sensors change the error by less than 0.25 Wh")
    ax.legend(fontsize=8, loc="upper right")
    P.save(fig, C.FIG_DIR / "fig11_sensor_ablation.png")


def fig_rooms(imp):
    d = imp.sort_values("mae_increase_wh")
    fig, ax = plt.subplots(figsize=(8, 4.2))
    colors = ["#0284c7" if k == "ZigBee room" else "#475569" for k in d.kind]
    ax.barh(d.group, d.mae_increase_wh, color=colors)
    for y, v in enumerate(d.mae_increase_wh):
        ax.text(v + 0.05, y, f"{v:.2f}", va="center", fontsize=8, color=P.INK2)
    ax.set_xlabel("MAE increase when the inputs are shuffled [Wh]")
    ax.set_title("Which inputs the gradient-boosting forecaster relies on (blue: ZigBee rooms)")
    ax.grid(axis="y", visible=False)
    P.save(fig, C.FIG_DIR / "fig12_room_importance.png")


def fig_alerts(pred, df, al, event_thr):
    m = "Gradient boosting"
    thr = al[al.model == m].alert_threshold_wh.iloc[0]
    d = pred[pred.model == m].groupby("origin").agg(time=("time", "first"), y=("y", "sum"), p=("q50", "sum")).reset_index()
    d = d[(d.time >= "2016-05-16") & (d.time < "2016-05-23")]
    fig, ax = plt.subplots(figsize=(10, 3.4))
    ax.plot(d.time, d.y, color=P.TEAL, lw=1, label="Measured energy of the coming hour")
    ax.plot(d.time, d.p, color=P.MODEL_COLORS[m], lw=1, label="Forecast (gradient boosting)")
    ax.axhline(event_thr, color=P.AMBER, ls="--", lw=1, label=f"Peak hour: {event_thr:.0f} Wh")
    ev, al_ = d.y >= event_thr, d.p >= thr
    top_ = d.y.max()
    ax.scatter(d.time[ev & al_], np.full((ev & al_).sum(), top_ * 1.07), marker="v", color="#16a34a", s=14, label="Caught")
    ax.scatter(d.time[ev & ~al_], np.full((ev & ~al_).sum(), top_ * 1.12), marker="v", color="#dc2626", s=14, label="Missed")
    ax.scatter(d.time[~ev & al_], np.full((~ev & al_).sum(), top_ * 1.17), marker="v", color="#94a3b8", s=14, label="False alarm")
    ax.set_ylim(0, top_ * 1.22)
    ax.xaxis.set_major_formatter(mdates.DateFormatter("%a %d %b"))
    ax.set_ylabel("Wh in the next hour")
    ax.set_title("Peak-hour alerts over one test week (gradient boosting)")
    ax.legend(fontsize=8, ncol=6, loc="upper center", bbox_to_anchor=(0.5, -0.12), frameon=False)
    P.save(fig, C.FIG_DIR / "fig13_peak_alerts.png")


def fig_coverage(per_h):
    fig, ax = plt.subplots(figsize=(7, 3.2))
    for m in QUANTILE_MODELS:
        g = per_h[per_h.model == m]
        ax.plot(g.minutes, 100 * g.coverage_80, "o-", color=P.MODEL_COLORS[m], label=m)
    ax.axhline(80, color=P.INK2, ls="--", lw=1, label="nominal 80 %")
    ax.set_xticks(range(10, 61, 10))
    ax.set_ylim(50, 100)
    ax.set_xlabel("Forecast horizon [minutes ahead]")
    ax.set_ylabel("Share inside the 80 % interval [%]")
    ax.set_title("Calibration of the 10-90 % prediction intervals on the test weeks")
    ax.legend(fontsize=8)
    P.save(fig, C.FIG_DIR / "fig14_interval_coverage.png")


def main():
    P.setup()
    sel = json.loads((C.MODELS_DIR / "selected_config.json").read_text())
    df = D.load()
    n = len(df)
    Y = F.targets(df)
    split = D.split_index(df.index)
    test = D.origins(*split["test"], n)
    pred = pd.read_parquet(C.RESULTS_DIR / "predictions_test.parquet")

    summ, per_h = metric_tables(pred)
    summ.to_csv(C.RESULTS_DIR / "metrics_summary.csv", index=False)
    per_h.to_csv(C.RESULTS_DIR / "metrics_horizon.csv", index=False)
    print(summ[["model", "MAE", "RMSE", "R2", "skill_vs_persistence", "hour_MAE", "hour_R2", "coverage_80"]].round(3).to_string(index=False))

    al, event_thr = alerts(pred, df, sel)
    al.to_csv(C.RESULTS_DIR / "alerts.csv", index=False)
    print(al[["model", "alert_threshold_wh", "events", "alerts", "precision", "recall", "f1"]].round(3).to_string(index=False))

    dm = dm_tests(pred)
    dm.to_csv(C.RESULTS_DIR / "dm_tests.csv", index=False)
    print(dm.round(4).to_string(index=False))

    imp, base = room_importance(df, sel, test, Y)
    imp.to_csv(C.RESULTS_DIR / "room_importance.csv", index=False)
    print(imp.round(3).to_string(index=False))

    seeds = pd.read_parquet(C.RESULTS_DIR / "predictions_seeds.parquet")
    seed_mae = seeds.assign(ae=(seeds.q50 - seeds.y).abs()).groupby(["model", "seed"]).ae.mean().reset_index()
    edge = edge_benchmark(sel, df)
    (C.RESULTS_DIR / "edge.json").write_text(json.dumps(edge, indent=2))
    print(json.dumps(edge, indent=2))

    fig_cv(sel)
    fig_horizon(per_h)
    fig_examples(pred, df)
    abl = pd.read_csv(C.RESULTS_DIR / "ablation.csv")
    fig_ablation(abl)
    fig_rooms(imp)
    fig_alerts(pred, df, al, event_thr)
    fig_coverage(per_h)

    summary = {
        "test_period": [str(df.index[split["test"][0]]), str(df.index[-1])], "test_origins": int(len(test)),
        "metrics": summ.set_index("model").round(4).to_dict(orient="index"),
        "seed_mae": {m: g.ae.round(3).tolist() for m, g in seed_mae.groupby("model")},
        "alerts": al.set_index("model").round(4).to_dict(orient="index"),
        "dm_tests": dm.round(5).to_dict(orient="records"),
        "ablation": abl.groupby(["features", "split"]).mae.mean().unstack().round(3).to_dict(orient="index"),
        "room_importance": imp.round(4).to_dict(orient="records"), "gbm_test_mae_unshuffled": base,
        "edge": edge, "selected": sel,
    }
    (C.RESULTS_DIR / "summary.json").write_text(json.dumps(summary, indent=2, default=float))
    print("-> results/summary.json")


if __name__ == "__main__":
    main()
