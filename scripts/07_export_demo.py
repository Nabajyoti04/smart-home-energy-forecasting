"""Step 7: build the project website demo/smart_home_energy_monitor.html.

One self-contained HTML file that works offline from disk: the three unseen test weeks
(sensor readings, energy and every model's forecasts from step 5), all result tables from
step 6, and the site code in demo/site/ (CSS, JavaScript, Three.js, fonts) are inlined.

Usage:  python scripts/07_export_demo.py [--artifact OUT.html]
        --artifact also writes a copy without the <html>/<head>/<body> skeleton, for hosting
        as a claude.ai artifact.
"""
import _bootstrap  # noqa: F401

import argparse
import base64
import json
import math

import numpy as np
import pandas as pd

from smarthome import config as C
from smarthome import data as D
from smarthome import evaluation as E
from smarthome import training as T

DEMO_DIR = C.ROOT / "demo"
SITE = DEMO_DIR / "site"
OUT = DEMO_DIR / "smart_home_energy_monitor.html"
PROB = ["Gradient boosting", "LSTM", "Transformer"]
MODELS = PROB + ["Random forest", "Ridge", "Persistence", "Daily profile", "Seasonal naive"]
JS_FILES = ["00_core.js", "10_charts.js", "20_shell.js", "30_monitor.js", "35_explain.js", "40_twin.js", "50_models.js",
            "60_sensors.js", "70_how.js", "80_about.js", "99_main.js"]
FONTS = [("Barlow", 400, "barlow-latin-400-normal"), ("Barlow", 500, "barlow-latin-500-normal"),
         ("Barlow", 600, "barlow-latin-600-normal"),
         ("Barlow Condensed", 500, "barlow-condensed-latin-500-normal"),
         ("Barlow Condensed", 600, "barlow-condensed-latin-600-normal"),
         ("Barlow Condensed", 700, "barlow-condensed-latin-700-normal"),
         ("JetBrains Mono", 400, "jetbrains-mono-latin-400-normal"),
         ("JetBrains Mono", 500, "jetbrains-mono-latin-500-normal")]


def clean(x):
    """JSON-safe copy: NaN -> None, numpy -> python, floats rounded."""
    if isinstance(x, dict):
        return {str(k): clean(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [clean(v) for v in x]
    if isinstance(x, (np.integer,)):
        return int(x)
    if isinstance(x, (float, np.floating)):
        return None if math.isnan(x) else round(float(x), 4)
    return x


def records(df):
    return clean(df.to_dict(orient="records"))


def r1(x):
    return [round(float(v), 1) for v in x]


def b64_u16(a: np.ndarray) -> str:
    a = np.round(np.asarray(a, dtype=float) * 10)
    assert a.min() >= 0 and a.max() < 65535, "forecast out of Uint16 range"
    return base64.b64encode(a.astype("<u2").tobytes()).decode()


def b64_arr(a, dtype) -> str:
    return base64.b64encode(np.ascontiguousarray(a, dtype=dtype).tobytes()).decode()


def explain_data(df, i0, origins, n_series):
    """Alert explainer and sensor-health data from scripts/09_explain_alerts.py (if it has been run)."""
    p = C.RESULTS_DIR / "alert_explanations.npz"
    if not p.exists():
        print("(results/alert_explanations.npz missing: run scripts/09_explain_alerts.py to add the alert explainer)")
        return None
    X = np.load(p)
    assert (X["origins"] == origins).all(), "explanations were made for other forecast origins"
    i16 = lambda a, k=1: b64_arr(np.clip(np.round(np.nan_to_num(a) * k), -32768, 32767), "<i2")   # noqa: E731
    i8 = lambda a: b64_arr(np.clip(np.round(np.nan_to_num(a) * 10), -127, 127), "i1")               # noqa: E731
    faults = []
    for f in pd.read_csv(C.RESULTS_DIR / "sensor_faults.csv", parse_dates=["start", "end"]).itertuples():
        a, b = df.index.get_loc(f.start) - i0, df.index.get_loc(f.end) - i0
        if b >= 0 and a < n_series:
            faults.append({"ch": f.channel, "kind": f.kind, "a": int(max(a, 0)), "b": int(min(b, n_series - 1))})
    return {
        "base": round(float(X["base"]), 1), "groups": [str(g) for g in X["groups"]],
        "phi": i16(X["phi"]), "room_eff": i16(X["room_effect"], 10),
        "rh_rise": i16(X["rh_rise"], 100), "rh_z": i8(X["rh_z"]), "t_rise": i16(X["t_rise"], 100), "t_z": i8(X["t_z"]),
        "lights_sum": i16(X["lights_sum"]),
        "rh_mean": np.round(X["rh_mean"], 2).tolist(), "t_mean": np.round(X["t_mean"], 2).tolist(),
        "lights_mean": np.round(X["lights_mean"], 1).tolist(),
        "z_active": 2.0, "min_rise": {"RH": 1.5, "T": 0.25},          # same rule as scripts/09_explain_alerts.py
        "health": records(pd.read_csv(C.RESULTS_DIR / "sensor_health.csv")),
        "faults": faults,
        "assoc": records(pd.read_csv(C.RESULTS_DIR / "peak_room_activity.csv")),
        "summary": json.loads((C.RESULTS_DIR / "explain_summary.json").read_text()),
    }


def build_data():
    df = D.load()
    split = D.split_index(df.index)
    test0 = split["test"][0]
    i0 = test0 - C.STEPS_PER_DAY                       # 24 h of history before the test weeks
    s = df.iloc[i0:]
    e_all = df[C.TARGET].to_numpy()

    pred = pd.read_parquet(C.RESULTS_DIR / "predictions_test.parquet")
    origins = np.sort(pred.origin.unique())
    n = len(origins)
    fc, hour50 = {}, {}
    for m in MODELS:
        d = pred[pred.model == m].sort_values(["origin", "h"])
        assert (d.origin.unique() == origins).all() and len(d) == n * C.HORIZON, m
        # sanity: the stored truth is the energy series
        assert np.allclose(d.y.to_numpy(), e_all[d.origin.to_numpy() + d.h.to_numpy()]), m
        cols = ["q10", "q50", "q90"] if m in PROB else ["q50"]
        fc[m] = {"q": len(cols), "b64": b64_u16(d[cols].to_numpy().ravel())}
        hour50[m] = (np.round(d.q50.to_numpy() * 10) / 10).reshape(n, C.HORIZON).sum(1)

    # the website recomputes alerts from the rounded forecasts: check it reproduces step 6
    alerts = pd.read_csv(C.RESULTS_DIR / "alerts.csv").set_index("model")
    y_hour = np.stack([e_all[origins + h] for h in range(1, C.HORIZON + 1)], 1).sum(1)
    for m in MODELS:
        a = E.peak_alerts(y_hour, hour50[m], alerts.loc[m, "event_threshold_wh"], alerts.loc[m, "alert_threshold_wh"])
        assert (a["tp"], a["fp"], a["fn"]) == tuple(alerts.loc[m, ["tp", "fp", "fn"]]), (m, a)
    event_thr = float(alerts.event_threshold_wh.iloc[0])

    # opening moment: half an hour before the first evening peak hour of the test weeks
    t_orig = df.index[origins]
    start_k = 0
    for k in range(n):
        hr = (t_orig[k] + pd.Timedelta(minutes=10)).hour
        if y_hour[k] >= event_thr and 17 <= hr <= 21:
            start_k = max(0, k - 3)
            break

    prof = T.DailyProfile().fit(e_all[: split["dev"][1]], df.index[: split["dev"][1]])

    # hourly totals over the whole dataset (energy skyline); incomplete hours -> None
    hourly = df[C.TARGET].resample("1h").agg(["sum", "count"])
    hourly.loc[hourly["count"] < 6, "sum"] = np.nan
    days = pd.date_range(df.index[0].normalize(), df.index[-1].normalize(), freq="D")
    grid = hourly["sum"].reindex(pd.date_range(days[0], days[-1] + pd.Timedelta(hours=23), freq="1h"))
    sky = [[None if pd.isna(v) else int(v) for v in grid.iloc[d * 24:(d + 1) * 24]] for d in range(len(days))]

    summary = json.loads((C.RESULTS_DIR / "summary.json").read_text())
    data_summary = json.loads((C.RESULTS_DIR / "data_summary.json").read_text())
    rd = lambda f: pd.read_csv(C.RESULTS_DIR / f)  # noqa: E731

    data = {
        "meta": {
            "t0": s.index[0].strftime("%Y-%m-%dT%H:%M:%S"), "first_origin": int(origins[0] - i0), "n": int(n),
            "start_k": int(start_k), "test_start": C.TEST_START, "test_period": summary["test_period"],
            "cv_blocks": C.CV_BLOCKS, "data_start": str(df.index[0]), "data_end": str(df.index[-1]),
            "node_tx_min": C.NODE_TX_INTERVAL_MIN, "weather_source": C.WEATHER_SOURCE,
        },
        "series": {
            "energy": [int(v) for v in s[C.TARGET]], "lights": [int(v) for v in s["lights"]],
            "T": [r1(s[f"T{i}"]) for i in C.ROOMS], "RH": [r1(s[f"RH_{i}"]) for i in C.ROOMS],
            "T_out": r1(s["T_out"]), "RH_out": r1(s["RH_out"]), "Press": r1(s["Press_mm_hg"]),
            "Wind": r1(s["Windspeed"]), "Vis": r1(s["Visibility"]), "Tdew": r1(s["Tdewpoint"]),
        },
        "rooms": [{"id": i, "name": C.ROOMS[i], "t": f"T{i}", "rh": f"RH_{i}"} for i in C.ROOMS],
        "fc": fc,
        "models": MODELS,
        "profile": {"weekday": r1(prof.table_[0]), "weekend": r1(prof.table_[1])},
        "event_thr": event_thr,
        "alert_thr": {m: round(float(alerts.loc[m, "alert_threshold_wh"]), 3) for m in MODELS},
        "metrics": records(rd("metrics_summary.csv")),
        "horizon": records(rd("metrics_horizon.csv")),
        "alerts": records(rd("alerts.csv")),
        "dm": records(rd("dm_tests.csv")),
        "ablation": records(rd("ablation.csv")),
        "importance": records(rd("room_importance.csv")),
        "replication": records(rd("replication_summary.csv")),
        "drift": records(rd("replication_drift.csv")),
        "paper": C.PAPER_TEST_RESULTS,
        "edge": clean(summary["edge"]),
        "seeds": clean(summary["seed_mae"]),
        "selected": clean(summary["selected"]),
        "data": clean(data_summary),
        "sky": {"start": str(days[0].date()), "days": len(days), "hours": sky},
        "features": {"Energy history": 18, "Calendar": 5, "Lighting": 2, "Weather": 8, "ZigBee network": 36},
    }
    ex = explain_data(df, i0, origins, len(s))
    if ex:
        data["explain"] = ex
    return data


def font_faces():
    out = []
    for fam, w, f in FONTS:
        b = base64.b64encode((SITE / "fonts" / f"{f}.woff2").read_bytes()).decode()
        out.append(f'@font-face{{font-family:"{fam}";font-style:normal;font-weight:{w};font-display:swap;'
                   f'src:url(data:font/woff2;base64,{b}) format("woff2")}}')
    return "\n".join(out)


def script(js: str) -> str:
    return "<script>\n" + js.replace("</script", "<\\/script") + "\n</script>"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--artifact", help="also write a copy without the document skeleton")
    args = ap.parse_args()

    data = build_data()
    tpl = (SITE / "index.html").read_text()
    css = (SITE / "css" / "site.css").read_text().replace("/*@FONTS@*/", font_faces())
    js = "\n".join((SITE / "js" / f).read_text() for f in JS_FILES)
    vendor = "\n".join(script((SITE / "vendor" / f).read_text()) for f in ["three.min.js", "OrbitControls.js"])
    payload = json.dumps(data, separators=(",", ":")).replace("</", "<\\/")
    body = (tpl.replace("<!--@CSS@-->", "<style>\n" + css + "\n</style>")
               .replace("<!--@DATA@-->", f'<script type="application/json" id="data">{payload}</script>')
               .replace("<!--@VENDOR@-->", vendor)
               .replace("<!--@JS@-->", script(js)))
    head, rest = body.split("<!--@BODY@-->")
    full = ('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
            '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
            + head + "</head>\n<body>\n" + rest + "\n</body>\n</html>\n")
    OUT.write_text(full)
    print(f"-> {OUT}  ({OUT.stat().st_size / 1e6:.2f} MB, {data['meta']['n']:,} forecast origins, "
          f"opens at origin {data['meta']['start_k']})")
    if args.artifact:
        with open(args.artifact, "w") as f:
            f.write(head + rest)
        print(f"-> {args.artifact}")


if __name__ == "__main__":
    main()
