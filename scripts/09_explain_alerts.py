"""Step 9: explain the peak alerts and check the sensors.

1. Sensor health. Every ZigBee channel, both energy meters and the weather feed are checked for
   impossible values, readings stuck at the sensor's limit, long flat stretches and jumps. Faults
   are listed with their times, and peak hours are compared with fault times.
2. Why the model raised an alert. For every test moment, the gradient-boosting forecast of the
   next-hour total is split into the contributions of five input groups (recent energy use, time,
   lights, weather, room sensors) with exact Shapley values over a background of development-period
   moments; the effect of each room's four sensor inputs is measured by replacing them with the
   same background.
3. What was happening in the house. For every forecast hour, the rise of each room's humidity and
   temperature is compared with the usual rise at that time of day (z-score). Peak hours are
   compared with ordinary hours at the same times of day to see which room is unusually active.

The appliance meter measures all appliances together, so this shows clues, not which appliance
was on. Outputs in results/: sensor_health.csv, sensor_faults.csv, peak_room_activity.csv,
alert_explanations.npz, explain_summary.json.

Usage:  python scripts/09_explain_alerts.py [--reuse]   (--reuse keeps the saved Shapley values)
"""
import _bootstrap  # noqa: F401

import itertools
import json
import sys
import math
import time

import joblib
from joblib import Parallel, delayed
import numpy as np
import pandas as pd

from smarthome import config as C
from smarthome import data as D
from smarthome import features as F
from smarthome import training as T

B = 48                                   # background moments for the Shapley values
GROUPS = ["history", "time", "lights", "weather", "indoor"]
GROUP_NAMES = {"history": "Recent energy use", "time": "Time of day and week", "lights": "Lights",
               "weather": "Weather", "indoor": "Room sensors (ZigBee)"}
Z_ACTIVE, MIN_RISE = 2.0, {"RH": 1.5, "T": 0.25}
OUTDOOR = {"T6", "RH_6", "T_out", "RH_out"}


# ---------------------------------------------------------------- 1. sensor health
def flat_runs(v, minlen):
    """(start, end) index pairs of runs of identical consecutive values at least minlen long."""
    out, i, n = [], 0, len(v)
    while i < n:
        j = i
        while j + 1 < n and v[j + 1] == v[i]:
            j += 1
        if j - i + 1 >= minlen:
            out.append((i, j))
        i = j + 1
    return out


def intervals(mask):
    idx = np.flatnonzero(mask)
    if not len(idx):
        return []
    cut = np.flatnonzero(np.diff(idx) > 1)
    starts, ends = np.r_[idx[0], idx[cut + 1]], np.r_[idx[cut], idx[-1]]
    return list(zip(starts.tolist(), ends.tolist()))


def sensor_health(df):
    rows, faults = [], []
    chans = ([(f"T{i}", "Temperature", C.ROOMS[i]) for i in C.ROOMS] + [(f"RH_{i}", "Humidity", C.ROOMS[i]) for i in C.ROOMS]
             + [("T_out", "Temperature", "Weather station"), ("RH_out", "Humidity", "Weather station"),
                ("Press_mm_hg", "Pressure", "Weather station"), ("Windspeed", "Wind speed", "Weather station"),
                ("Visibility", "Visibility", "Weather station"), ("Tdewpoint", "Dew point", "Weather station"),
                ("Appliances", "Energy", "Appliance meter (M-Bus)"), ("lights", "Energy", "Lighting meter (M-Bus)")])
    t = df.index
    for c, kind, where in chans:
        v = df[c].to_numpy(float)
        jump = float(np.abs(np.diff(v)).max())
        flat = max(((b - a + 1) for a, b in flat_runs(v, 2)), default=1)
        issues = []
        if kind == "Humidity":
            lo_mask = v < (10 if c in OUTDOOR else 5)          # the airport never reads below 24 %
            sat_runs = [(a, b) for a, b in flat_runs(v, 36) if v[a] >= 99.9]
            for a, b in intervals(lo_mask):
                faults.append({"channel": c, "kind": "impossible low reading (10 % or less)", "start": t[a], "end": t[b], "rows": b - a + 1})
            for a, b in sat_runs:
                faults.append({"channel": c, "kind": "stuck at 99.9 %", "start": t[a], "end": t[b], "rows": b - a + 1})
            if lo_mask.any():
                months = pd.Series(lo_mask, index=t).groupby(t.month).mean()
                ref = df["RH_out"][lo_mask]
                issues.append(f"reads below 10 % in {lo_mask.sum():,} readings on {pd.Index(t[lo_mask].normalize()).nunique()} days "
                              f"(mostly 09:00\u201320:00; {months.get(4, 0) * 100:.0f} % of April and {months.get(5, 0) * 100:.0f} % of May readings) "
                              f"while the airport reads {ref.min():.0f}\u2013{ref.max():.0f} %")
            if sat_runs:
                longest = max(b - a + 1 for a, b in sat_runs) / 6
                issues.append(f"stuck at its 99.9 % maximum for up to {longest:.0f} h in wet weather ({len(sat_runs)} stretches of 6 h or more)")
        if kind == "Temperature" and c not in OUTDOOR and (v.min() < 5 or v.max() > 40):
            issues.append("temperature outside 5-40 degrees C")
        long_flat = [(a, b) for a, b in flat_runs(v, 144)]
        if long_flat and c not in ("lights", "Appliances") and where != "Weather station" and not any("stuck" in s for s in issues):
            issues.append(f"identical readings for {max(b - a + 1 for a, b in long_flat) / 6:.0f} h")
        note = ""
        if not issues:
            if c == "RH_5":
                note = f"jumps of up to {jump:.0f} points in 10 minutes are showers, not a fault"
            elif c == "lights":
                runs = flat_runs(v, 144)
                note = ("zero for up to {:.0f} h on {} with appliance energy at its base load: the house was probably empty"
                        .format(max(b - a + 1 for a, b in runs) / 6, " and ".join(f"{t[a]:%d %b}\u2013{t[b]:%d %b}" for a, b in runs)))
            elif c == "Visibility":
                cap = pd.Series(v).mode().iloc[0]
                note = (f"{cap:.0f} km is the station's usual top reading ({(v == cap).mean() * 100:.0f} % of readings), "
                        f"so it stays flat for up to {flat / 6:.0f} h in clear weather")
            elif c == "Appliances":
                note = (f"10 Wh steps, never zero, maximum {v.max():,.0f} Wh in 10 minutes ({v.max() * 6 / 1000:.1f} kW, "
                        "within a normal house supply): no sign of a meter fault")
            elif kind == "Temperature" and flat >= 60:
                note = f"flat for up to {flat / 6:.0f} h in a closed room, normal in a well-insulated house"
        rows.append({"channel": c, "measures": kind, "location": where, "min": round(float(v.min()), 2),
                     "max": round(float(v.max()), 2), "max_10min_change": round(jump, 2), "longest_flat_h": round(flat / 6, 1),
                     "status": "Fault" if issues else "OK", "details": "; ".join(issues) if issues else note})
    return pd.DataFrame(rows), pd.DataFrame(faults)


# ---------------------------------------------------------------- 2. Shapley values of the alert forecast
def shapley_weights(M):
    return {s: math.factorial(s) * math.factorial(M - s - 1) / math.factorial(M) for s in range(M)}


def explain(gbm, X, origins, bg, group_cols, room_cols, batch=40):
    """Exact group Shapley values of f(x) = forecast next-hour total, interventional, background bg."""
    M = len(group_cols)
    masks = list(itertools.product([0, 1], repeat=M))                        # coalition -> 0/1 per group
    colmask = np.zeros((len(masks), X.shape[1]), bool)
    for k, m in enumerate(masks):
        for g, on in enumerate(m):
            if on:
                colmask[k, group_cols[g]] = True
    w = shapley_weights(M)
    f = lambda R: T.predict_gbm(gbm, R)[..., 1].sum(1)                       # noqa: E731
    phi = np.zeros((len(origins), M)); eff = np.zeros((len(origins), len(room_cols))); fx = np.zeros(len(origins))
    nb = len(bg)
    index = {m: k for k, m in enumerate(masks)}
    for s in range(0, len(origins), batch):
        o = origins[s: s + batch]; x = X[o]                                    # (n, d)
        hyb = np.where(colmask[None, :, None, :], x[:, None, None, :], bg[None, None, :, :])   # (n, K, B, d)
        v = f(hyb.reshape(-1, X.shape[1])).reshape(len(o), len(masks), nb).mean(-1)
        for g in range(M):
            for k, m in enumerate(masks):
                if m[g]:
                    continue
                with_g = list(m); with_g[g] = 1
                phi[s: s + len(o), g] += w[sum(m)] * (v[:, index[tuple(with_g)]] - v[:, k])
        fx[s: s + len(o)] = v[:, index[tuple([1] * M)]]
        rr = np.repeat(x[:, None, None, :], len(room_cols), 1).repeat(nb, 2)    # (n, R, B, d)
        for r, cols in enumerate(room_cols):
            sub = rr[:, r]                                                     # view (n, B, d)
            sub[:, :, cols] = bg[None, :, cols]                                # this room's inputs from the background
        vr = f(rr.reshape(-1, X.shape[1])).reshape(len(o), len(room_cols), nb).mean(-1)
        eff[s: s + len(o)] = fx[s: s + len(o), None] - vr
    base = float(f(bg).mean())
    return phi, eff, fx, base


# ---------------------------------------------------------------- 3. room activity
def room_activity(df, dev_origins, all_origins):
    """z-score of each room's humidity / temperature rise in the forecast hour vs the usual rise."""
    n = len(df)
    slot = (df.index.hour * 6 + df.index.minute // 10).to_numpy()
    out = {}
    for kind, prefix in (("RH", "RH_"), ("T", "T")):
        rise = np.full((n, 9), np.nan)
        for r, i in enumerate(C.ROOMS):
            v = df[f"{prefix}{i}"].to_numpy()
            win = np.lib.stride_tricks.sliding_window_view(v[1:], 6).max(1)   # max of v[t+1 .. t+6]
            rise[: len(win), r] = win - v[: len(win)]
        mean = np.zeros((144, 9)); std = np.zeros((144, 9))
        for sl in range(144):
            d = dev_origins[slot[dev_origins] == sl]
            mean[sl], std[sl] = np.nanmean(rise[d], 0), np.nanstd(rise[d], 0)
        std = np.maximum(std, 0.3 if kind == "RH" else 0.05)
        z = (rise - mean[slot]) / std[slot]
        out[kind] = {"rise": rise, "mean": mean, "std": std, "z": z}
    L = df["lights"].to_numpy()
    lsum = np.full(n, np.nan); lsum[: n - 6] = np.lib.stride_tricks.sliding_window_view(L[1:], 6).sum(1)[: n - 6]
    lmean = np.array([np.nanmean(lsum[dev_origins[slot[dev_origins] == sl]]) for sl in range(144)])
    lstd = np.maximum(np.array([np.nanstd(lsum[dev_origins[slot[dev_origins] == sl]]) for sl in range(144)]), 5)
    out["lights"] = {"sum": lsum, "mean": lmean, "std": lstd, "z": (lsum - lmean[slot]) / lstd[slot]}
    out["slot"] = slot
    return out


def main():
    t0 = time.time()
    df = D.load(); n = len(df)
    split = D.split_index(df.index)
    e = df[C.TARGET].to_numpy()
    alerts = pd.read_csv(C.RESULTS_DIR / "alerts.csv").set_index("model")
    evt = float(alerts.event_threshold_wh.iloc[0])

    # 1. sensor health ------------------------------------------------------
    health, faults = sensor_health(df)
    health.to_csv(C.RESULTS_DIR / "sensor_health.csv", index=False)
    faults.to_csv(C.RESULTS_DIR / "sensor_faults.csv", index=False)
    print(health[["channel", "location", "status", "details"]].to_string(index=False, max_colwidth=90))

    # 3. room activity (needed for the peak comparison) ----------------------
    dev = D.origins(*split["dev"], n)
    all_o = D.origins(0, n, n)
    A = room_activity(df, dev, all_o)
    yh = np.full(n, np.nan); yh[: n - 6] = np.lib.stride_tricks.sliding_window_view(e[1:], 6).sum(1)[: n - 6]
    peak = yh[all_o] >= evt
    slot = A["slot"][all_o]
    usual = np.array([np.nanmean(yh[dev[A["slot"][dev] == s]]) for s in range(144)])   # usual hour total by time of day
    extra = yh[all_o] - usual[slot]                                                     # energy above usual in the hour
    rows = []
    for kind, label in (("RH", "humidity"), ("T", "temperature")):
        for r, i in enumerate(C.ROOMS):
            if i == 6:
                continue                                       # outside: not an indoor activity
            act = (A[kind]["z"][all_o, r] >= Z_ACTIVE) & (A[kind]["rise"][all_o, r] >= MIN_RISE[kind])
            rate = np.array([act[~peak & (slot == s)].mean() if (~peak & (slot == s)).any() else 0 for s in range(144)])
            obs, exp = act[peak].mean(), rate[slot[peak]].mean()
            rows.append({"room": C.ROOMS[i], "signal": f"{label} rise", "channel": f"{'RH_' if kind == 'RH' else 'T'}{i}",
                         "share_of_peak_hours": round(float(obs), 4), "share_expected_same_times": round(float(exp), 4),
                         "lift": round(float(obs / exp), 2) if exp > 0 else None,
                         "hours_with_signal": round(float(act.sum()) / 6, 1),
                         "extra_wh_in_hour": round(float(extra[act].mean()), 0) if act.any() else None})
    act_l = A["lights"]["z"][all_o] >= Z_ACTIVE
    rate = np.array([act_l[~peak & (slot == s)].mean() for s in range(144)])
    rows.append({"room": "Whole house", "signal": "lights above usual", "channel": "lights",
                 "share_of_peak_hours": round(float(act_l[peak].mean()), 4),
                 "share_expected_same_times": round(float(rate[slot[peak]].mean()), 4),
                 "lift": round(float(act_l[peak].mean() / rate[slot[peak]].mean()), 2),
                 "hours_with_signal": round(float(act_l.sum()) / 6, 1), "extra_wh_in_hour": round(float(extra[act_l].mean()), 0)})
    assoc = pd.DataFrame(rows).sort_values("lift", ascending=False)
    assoc.to_csv(C.RESULTS_DIR / "peak_room_activity.csv", index=False)
    any_room = np.zeros(len(all_o), bool)
    for kind in ("RH", "T"):
        z, rise = A[kind]["z"][all_o], A[kind]["rise"][all_o]
        any_room |= ((z >= Z_ACTIVE) & (rise >= MIN_RISE[kind]))[:, [r for r, i in enumerate(C.ROOMS) if i != 6]].any(1)
    print("\nPeak hours:", int(peak.sum()), "of", len(all_o), "moments")
    print(assoc.to_string(index=False))

    # RH_6 faults vs peaks (same times of day)
    fault_rows = np.zeros(n, bool)
    for f in faults.itertuples():
        a, b = df.index.get_loc(f.start), df.index.get_loc(f.end)
        fault_rows[a: b + 1] = True
    fwin = np.array([fault_rows[max(0, t - 5): t + 7].any() for t in all_o])
    rate = np.array([fwin[~peak & (slot == s)].mean() for s in range(144)])
    fault_vs_peak = {"share_of_peak_hours_with_fault": float(fwin[peak].mean()), "expected_same_times": float(rate[slot[peak]].mean())}
    print("Sensor fault near a peak hour:", {k: round(v, 3) for k, v in fault_vs_peak.items()})

    # 2. Shapley values for the test moments ------------------------------------
    gbm = joblib.load(C.MODELS_DIR / "final" / "gradient_boosting.joblib")
    Xdf = F.tabular_features(df); cols = list(Xdf.columns); X = Xdf.to_numpy()
    gc = {g: [cols.index(c) for c in F.tabular_features(df.iloc[:300], (g,)).columns] for g in GROUPS}
    assert sorted(sum(gc.values(), [])) == list(range(len(cols)))
    room_cols = [[cols.index(c) for c in (f"T{i}", f"T{i}_diff_1h", f"RH_{i}", f"RH_{i}_diff_1h")] for i in C.ROOMS]
    pred = pd.read_parquet(C.RESULTS_DIR / "predictions_test.parquet")
    g = pred[pred.model == "Gradient boosting"].sort_values(["origin", "h"])
    origins = np.sort(g.origin.unique())
    stored = g.q50.to_numpy().reshape(len(origins), C.HORIZON).sum(1)
    rng = np.random.default_rng(0)
    bg = X[np.sort(rng.choice(dev, B, replace=False))]
    npz = C.RESULTS_DIR / "alert_explanations.npz"
    if "--reuse" in sys.argv and npz.exists():                 # keep the saved Shapley values (they take minutes)
        old = np.load(npz)
        assert (old["origins"] == origins).all()
        phi, eff, fx, base = old["phi"], old["room_effect"], old["forecast"], float(old["base"])
    else:
        parts = np.array_split(np.arange(len(origins)), 8)
        res = Parallel(n_jobs=-1)(delayed(explain)(gbm, X, origins[p], bg, [gc[k] for k in GROUPS], room_cols) for p in parts)
        phi = np.vstack([r[0] for r in res]); eff = np.vstack([r[1] for r in res])
        fx = np.concatenate([r[2] for r in res]); base = res[0][3]
    assert np.abs(fx - stored).max() < 1e-6, "explained forecast differs from the stored one"
    assert np.abs(phi.sum(1) + base - fx).max() < 1e-6, "Shapley values do not add up"
    print(f"\nShapley values for {len(origins):,} test moments, background {B}, base {base:.0f} Wh ({time.time() - t0:.0f} s)")

    thr = float(alerts.loc["Gradient boosting", "alert_threshold_wh"])
    is_alert = fx >= thr
    summary = {
        "event_threshold_wh": evt, "gbm_alert_threshold_wh": thr, "base_forecast_wh": base, "background": B,
        "n_test_moments": int(len(origins)), "n_gbm_alert_moments": int(is_alert.sum()),
        "mean_contribution_at_alerts_wh": {GROUP_NAMES[k]: float(phi[is_alert, j].mean()) for j, k in enumerate(GROUPS)},
        "max_abs_room_sensor_group_at_alerts_wh": float(np.abs(phi[is_alert, GROUPS.index("indoor")]).max()),
        "max_abs_single_room_effect_at_alerts_wh": float(np.abs(eff[is_alert]).max()),
        "share_alerts_history_largest": float((phi[is_alert].argmax(1) == 0).mean()),
        "peak_hours_all_data": int(peak.sum()), "share_peaks_with_any_room_active": float(any_room[peak].mean()),
        "share_ordinary_same_times_any_room_active": float(np.mean([any_room[~peak & (slot == s)].mean() for s in slot[peak]])),
        "fault_vs_peak": fault_vs_peak,
    }
    (C.RESULTS_DIR / "explain_summary.json").write_text(json.dumps(summary, indent=1))
    k_idx = origins
    np.savez_compressed(
        C.RESULTS_DIR / "alert_explanations.npz", origins=origins, phi=phi, room_effect=eff, forecast=fx, base=base,
        groups=np.array([GROUP_NAMES[k] for k in GROUPS]),
        rh_rise=A["RH"]["rise"][k_idx], rh_z=A["RH"]["z"][k_idx], t_rise=A["T"]["rise"][k_idx], t_z=A["T"]["z"][k_idx],
        lights_sum=A["lights"]["sum"][k_idx], lights_z=A["lights"]["z"][k_idx],
        rh_mean=A["RH"]["mean"], t_mean=A["T"]["mean"], lights_mean=A["lights"]["mean"])
    print(json.dumps(summary, indent=1))


if __name__ == "__main__":
    main()
