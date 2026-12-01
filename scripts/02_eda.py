"""Step 2: exploratory analysis -> results/figures/fig01-06 and results/data_summary.json.

Usage:  python scripts/02_eda.py
"""
import _bootstrap  # noqa: F401

import json

import matplotlib.dates as mdates
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

from smarthome import config as C
from smarthome import data as D
from smarthome import plots as P


def overview(df, split):
    e = df[C.TARGET]
    daily = e.resample("1D").mean()
    fig, ax = plt.subplots(figsize=(10, 3.4))
    ax.plot(e.index, e, color=P.TEAL, lw=0.35, alpha=0.35, label="10-min energy")
    ax.plot(daily.index + pd.Timedelta(hours=12), daily, color=P.INK, lw=1.8, label="daily mean")
    t0 = df.index[split["test"][0]]
    ax.axvspan(t0, df.index[-1], color=P.AMBER, alpha=0.12, lw=0)
    ax.text(t0 + pd.Timedelta(days=1), 1000, "test period\n(used once)", color=P.AMBER, fontsize=9, va="top")
    for a, b in C.CV_BLOCKS:
        ax.axvspan(pd.Timestamp(a), pd.Timestamp(b), ymin=0.97, ymax=1.0, color=P.INK2, alpha=0.5, lw=0)
    ax.text(pd.Timestamp(C.CV_BLOCKS[0][0]), 1075, "cross-validation blocks", color=P.INK2, fontsize=8, va="top")
    ax.set_ylim(0, 1100)
    ax.xaxis.set_major_locator(mdates.WeekdayLocator(byweekday=mdates.MO, interval=2))
    ax.xaxis.set_major_formatter(mdates.DateFormatter("%d %b"))
    ax.set_ylabel("Appliance energy [Wh per 10 min]")
    ax.set_title("Appliance energy of the house, 11 Jan to 27 May 2016")
    ax.legend(loc="upper left", ncol=2)
    P.save(fig, C.FIG_DIR / "fig01_overview.png")


def profiles(df):
    e = df[C.TARGET]
    fig, (a1, a2) = plt.subplots(1, 2, figsize=(10, 3.4), gridspec_kw={"width_ratios": [1, 1.3]})
    bins = np.logspace(1, np.log10(1100), 45)
    a1.hist(e, bins=bins, color=P.TEAL, alpha=0.85)
    a1.set_xscale("log")
    top = a1.get_ylim()[1]
    for v, name, y in [(e.median(), "median", 0.97), (e.mean(), "mean", 0.80), (np.percentile(e, 95), "95th pct", 0.97)]:
        a1.axvline(v, color=P.INK, lw=1, ls="--")
        a1.text(v * 1.06, top * y, f"{name} {v:.0f} Wh", fontsize=8, color=P.INK2, va="top", zorder=5,
                bbox=dict(facecolor="white", edgecolor="none", pad=1.0))
    a1.set_xlabel("Energy in a 10-min interval [Wh, log scale]")
    a1.set_ylabel("Number of intervals")
    a1.set_title("Mostly low, with rare large peaks")
    hour = df.index.hour + df.index.minute / 60
    wk = df.index.dayofweek >= 5
    for mask, label, color in [(~wk, "Weekdays", P.TEAL), (wk, "Weekends", P.AMBER)]:
        g = e[mask].groupby(hour[mask])
        a2.plot(g.mean().index, g.mean(), color=color, lw=2, label=f"{label} (mean)")
        a2.fill_between(g.quantile(0.25).index, g.quantile(0.25), g.quantile(0.75), color=color, alpha=0.15, lw=0)
    a2.set_xticks(range(0, 25, 3))
    a2.set_xlim(0, 24)
    a2.set_xlabel("Time of day [h]")
    a2.set_ylabel("Wh per 10 min")
    a2.set_title("Daily profile (band: 25-75 % of days)")
    a2.legend(loc="upper left")
    P.save(fig, C.FIG_DIR / "fig02_distribution_profile.png")


def heatmap(df):
    e = df[C.TARGET]
    hourly = e.resample("1h").sum()
    tab = pd.DataFrame({"day": hourly.index.normalize(), "hour": hourly.index.hour, "v": hourly.values})
    mat = tab.pivot(index="day", columns="hour", values="v")
    fig, ax = plt.subplots(figsize=(10, 3.6))
    im = ax.imshow(mat.T.values, aspect="auto", cmap="YlGnBu", vmin=0, vmax=np.nanpercentile(mat.values, 98),
                   extent=[0, len(mat), 24, 0])
    ticks = np.arange(0, len(mat), 14)
    ax.set_xticks(ticks + 0.5, [mat.index[i].strftime("%d %b") for i in ticks])
    ax.set_yticks([0, 6, 12, 18, 24])
    ax.set_ylabel("Hour of day")
    ax.set_title("Hourly appliance energy, day by day")
    ax.grid(False)
    cb = fig.colorbar(im, ax=ax, pad=0.01)
    cb.set_label("Wh per hour")
    P.save(fig, C.FIG_DIR / "fig03_calendar_heatmap.png")


def autocorr(df):
    e = df[C.TARGET]
    lags = np.arange(1, 2 * C.STEPS_PER_DAY + 1)
    acf = np.array([e.autocorr(int(k)) for k in lags])
    fig, ax = plt.subplots(figsize=(10, 3.0))
    ax.bar(lags / 6, acf, width=1 / 6, color=P.TEAL, alpha=0.8)
    for k, label, dx, dy in [(1, "10 min", 2.0, -0.02), (6, "1 h", 1.6, 0.12), (144, "24 h", 1.2, 0.12)]:
        ax.annotate(f"{label}: {acf[k - 1]:.2f}", (k / 6, acf[k - 1]), xytext=(k / 6 + dx, acf[k - 1] + dy),
                    fontsize=9, color=P.INK2, arrowprops=dict(arrowstyle="-", color=P.MUTED, lw=0.8))
    ax.set_ylim(-0.15, 0.85)
    ax.set_xlabel("Lag [hours]")
    ax.set_ylabel("Autocorrelation")
    ax.set_xlim(0, 48.2)
    ax.set_title("Memory of the energy series: strong for minutes, weak after an hour, a bump at 24 h")
    P.save(fig, C.FIG_DIR / "fig04_autocorrelation.png")
    return {int(k): float(acf[k - 1]) for k in (1, 2, 3, 6, 36, 72, 144, 288)}


def sensor_week(df):
    w = df.loc["2016-03-07":"2016-03-13 23:50"]
    fig, axes = plt.subplots(3, 1, figsize=(10, 6.2), sharex=True)
    axes[0].plot(w.index, w[C.TARGET], color=P.TEAL, lw=1)
    axes[0].set_ylabel("Appliances [Wh]")
    axes[0].set_title("One week of the ZigBee network next to the energy meter (7-13 March 2016)")
    for c, color in [("RH_1", "#0284c7"), ("RH_5", "#7c3aed"), ("RH_3", "#64748b")]:
        axes[1].plot(w.index, w[c], color=color, lw=1.1, label=f"{c}  {C.ROOMS[int(c[-1])]}")
    axes[1].set_ylabel("Humidity [%]")
    axes[1].legend(loc="upper left", ncol=3, fontsize=8)
    for c, color in [("T2", "#dc2626"), ("T3", "#ea580c"), ("T_out", "#475569")]:
        lab = f"{c}  {C.ROOMS[int(c[1:])]}" if c[1:].isdigit() else "T_out  outdoor (weather station)"
        axes[2].plot(w.index, w[c], color=color, lw=1.1, label=lab)
    axes[2].set_ylabel("Temperature [C]")
    axes[2].set_ylim(-3, 31)
    axes[1].set_ylim(28, 96)
    axes[2].legend(loc="upper left", ncol=3, fontsize=8)
    axes[2].xaxis.set_major_formatter(mdates.DateFormatter("%a %d %b"))
    P.save(fig, C.FIG_DIR / "fig05_sensor_week.png")


def correlations(df):
    cols = C.WSN_COLUMNS + C.WEATHER_COLUMNS + ["lights"]
    corr = df[cols].corrwith(df[C.TARGET]).sort_values()
    color = ["#0284c7" if c in C.WSN_COLUMNS else ("#475569" if c in C.WEATHER_COLUMNS else P.AMBER) for c in corr.index]
    fig, ax = plt.subplots(figsize=(10, 3.3))
    ax.bar(range(len(corr)), corr.values, color=color)
    ax.set_xticks(range(len(corr)), corr.index, rotation=90, fontsize=8)
    ax.axhline(0, color=P.INK2, lw=0.8)
    ax.grid(axis="x", visible=False)
    ax.set_ylabel("Correlation with energy")
    ax.set_title("No single sensor explains the energy use (blue: ZigBee sensors, grey: weather, amber: lights)")
    P.save(fig, C.FIG_DIR / "fig06_correlations.png")
    return {k: float(v) for k, v in corr.items()}


def architecture():
    """IoT system overview (figure 0)."""
    from matplotlib.patches import FancyArrowPatch, FancyBboxPatch

    fig, ax = plt.subplots(figsize=(11, 3.9))
    ax.set_xlim(0, 110)
    ax.set_ylim(0, 39)
    ax.axis("off")
    boxes = [
        ("1  Sense", "9 ZigBee nodes\nXBee + ATmega328P\n+ DHT-22 (T, RH)\nevery ~3.3 min", "#e0f2f1"),
        ("2  Collect", "Home gateway\naverages to 10 min,\nadds M-BUS energy\nmeter + weather", "#e0f2f1"),
        ("3  Publish", "Message broker\n(MQTT topics per\nroom and meter)", "#e8eef3"),
        ("4  Forecast", "Edge forecaster\nfeatures -> LSTM /\nTransformer / GBM\nnext hour, 80 % range", "#dbeafe"),
        ("5  Act", "Dashboard and\npeak-hour alerts;\nshift flexible loads", "#fdecc8"),
    ]
    w, gap, y = 19, 3.0, 15
    for i, (title, body, color) in enumerate(boxes):
        x = 1 + i * (w + gap)
        ax.add_patch(FancyBboxPatch((x, y), w, 20, boxstyle="round,pad=0.4,rounding_size=1.5", fc=color, ec="#94a3b8", lw=1))
        ax.text(x + 1.2, y + 17.6, title, fontsize=10.5, fontweight="bold", color=P.INK, va="top")
        ax.text(x + 1.2, y + 13.6, body, fontsize=8.8, color=P.INK2, va="top", linespacing=1.35)
        if i < len(boxes) - 1:
            ax.add_patch(FancyArrowPatch((x + w + 0.5, y + 10), (x + w + gap - 0.5, y + 10), arrowstyle="-|>",
                                         mutation_scale=12, color=P.INK2, lw=1.2))
    ax.add_patch(FancyBboxPatch((14, 1.5), 72, 8, boxstyle="round,pad=0.4,rounding_size=1.5", fc="white", ec="#94a3b8", lw=1, ls="--"))
    ax.text(16, 7.9, "Offline (this project's scripts)", fontsize=9.5, fontweight="bold", color=P.INK, va="top")
    ax.text(16, 4.6, "history store -> cross-validation on past weeks -> final models -> deploy to the edge",
            fontsize=8.8, color=P.INK2, va="top")
    ax.add_patch(FancyArrowPatch((76.5, 9.9), (76.5, 14.6), arrowstyle="-|>", mutation_scale=12, color=P.INK2, lw=1.2))
    P.save(fig, C.FIG_DIR / "fig00_architecture.png")


def main():
    P.setup()
    architecture()
    df = D.load()
    split = D.split_index(df.index)
    e = df[C.TARGET]
    overview(df, split)
    profiles(df)
    heatmap(df)
    acf = autocorr(df)
    sensor_week(df)
    corr = correlations(df)
    hour_total = e.rolling(6).sum().dropna()
    summary = {
        "rows": len(df), "start": str(df.index[0]), "end": str(df.index[-1]),
        "days": float((df.index[-1] - df.index[0]).total_seconds() / 86400),
        "test_start": str(df.index[split["test"][0]]), "test_rows": split["test"][1] - split["test"][0],
        "dev_rows": split["dev"][1],
        "energy_wh": {k: float(v) for k, v in e.describe().items()},
        "energy_percentiles": {str(p): float(np.percentile(e, p)) for p in (50, 75, 90, 95, 99)},
        "hourly_total_wh": {k: float(v) for k, v in hour_total.describe().items()},
        "lights_zero_share": float((df.lights == 0).mean()),
        "total_kwh": float(e.sum() / 1000),
        "evening_peak_hour_mean_wh": float(e.groupby(df.index.hour).mean().max()),
        "night_hour_mean_wh": float(e.groupby(df.index.hour).mean().min()),
        "acf": acf, "correlations": corr,
    }
    (C.RESULTS_DIR / "data_summary.json").write_text(json.dumps(summary, indent=2))
    print("-> results/data_summary.json")


if __name__ == "__main__":
    main()
