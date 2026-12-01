"""Step 3: reproduce the published benchmark, then show why it is optimistic.

Candanedo et al. (2017) estimated the energy of each 10-min interval from the sensor and
weather readings of the SAME interval, with a random 75/25 split (Table 5: GBM test R2 0.57).
A random split puts neighbouring 10-min intervals in both sets, so the test set is not
"unseen" in time. This script trains the same kind of models on the same predictors with
(a) a random 75/25 split, repeated over 5 seeds, and (b) a chronological 75/25 split
(train on the first 75 % of the days, test on the last 25 %).

Usage:  python scripts/03_replicate_paper.py   ->  results/replication.csv, fig07
"""
import _bootstrap  # noqa: F401

import time

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor, RandomForestRegressor
from sklearn.linear_model import LinearRegression
from sklearn.model_selection import train_test_split

from smarthome import config as C
from smarthome import data as D
from smarthome import evaluation as E
from smarthome import plots as P


def paper_features(df):
    """The paper's predictors: every sensor and weather reading of the interval, lights,
    the two random variables, seconds from midnight (NSM), week status and day of week."""
    X = df[["lights"] + C.WSN_COLUMNS + C.WEATHER_COLUMNS + C.RANDOM_COLUMNS].copy()
    X["NSM"] = df.index.hour * 3600 + df.index.minute * 60
    X["WeekStatus"] = (df.index.dayofweek >= 5).astype(int)
    X["Day_of_week"] = df.index.dayofweek
    return X


MODELS = {
    "LM": lambda seed: LinearRegression(),
    "RF": lambda seed: RandomForestRegressor(n_estimators=300, max_features=0.33, n_jobs=-1, random_state=seed),
    "GBM": lambda seed: HistGradientBoostingRegressor(max_iter=1500, learning_rate=0.05, max_leaf_nodes=63,
                                                      min_samples_leaf=10, random_state=seed),
}


def main():
    P.setup()
    df = D.load()
    X, y = paper_features(df).to_numpy(), df[C.TARGET].to_numpy()
    rows = []
    for seed in range(5):
        tr, te = train_test_split(np.arange(len(y)), test_size=0.25, random_state=seed)
        for name, make in MODELS.items():
            t0 = time.time()
            m = make(seed).fit(X[tr], y[tr])
            p = m.predict(X[te])
            rows.append({"split": "random 75/25", "seed": seed, "model": name, **E.point_metrics(y[te], p),
                         "train_R2": E.point_metrics(y[tr], m.predict(X[tr]))["R2"],
                         "mean_forecast": float(p.mean()), "mean_actual": float(y[te].mean())})
            print(f"random seed {seed} {name:4s} R2 {rows[-1]['R2']:.3f}  ({time.time() - t0:.0f} s)", flush=True)
    cut = int(0.75 * len(y))
    for name, make in MODELS.items():
        m = make(0).fit(X[:cut], y[:cut])
        p = m.predict(X[cut:])
        rows.append({"split": "chronological 75/25", "seed": 0, "model": name, **E.point_metrics(y[cut:], p),
                     "train_R2": E.point_metrics(y[:cut], m.predict(X[:cut]))["R2"],
                     "mean_forecast": float(p.mean()), "mean_actual": float(y[cut:].mean())})
        print(f"chronological {name:4s} R2 {rows[-1]['R2']:.3f}", flush=True)
    res = pd.DataFrame(rows)
    res.to_csv(C.RESULTS_DIR / "replication.csv", index=False)

    # Why the chronological split hurts: spring moves the sensor and weather levels outside the
    # range the models saw in training, and the trees had used those levels as a proxy for the date.
    Xdf = paper_features(df)
    drift = [{"column": c, "train_mean": Xdf[c].iloc[:cut].mean(), "test_mean": Xdf[c].iloc[cut:].mean(),
              "test_outside_train_range": float(np.mean((Xdf[c].iloc[cut:] < Xdf[c].iloc[:cut].min()) |
                                                        (Xdf[c].iloc[cut:] > Xdf[c].iloc[:cut].max())))}
             for c in C.WSN_COLUMNS + C.WEATHER_COLUMNS]
    pd.DataFrame(drift).to_csv(C.RESULTS_DIR / "replication_drift.csv", index=False)
    print(f"chronological test starts {df.index[cut]} ({len(y) - cut} rows)")

    summ = res.groupby(["split", "model"])[["RMSE", "R2", "MAE", "MAPE", "mean_forecast", "mean_actual"]].mean().reset_index()
    print(summ.round(3).to_string(index=False))
    summ.to_csv(C.RESULTS_DIR / "replication_summary.csv", index=False)

    fig, ax = plt.subplots(figsize=(8, 3.4))
    models = list(MODELS)
    xs = np.arange(len(models))
    paper = [C.PAPER_TEST_RESULTS[m]["R2"] for m in models]
    rnd = [summ[(summ.split == "random 75/25") & (summ.model == m)].R2.iloc[0] for m in models]
    chron = [summ[(summ.split == "chronological 75/25") & (summ.model == m)].R2.iloc[0] for m in models]
    for off, vals, label, color in [(-0.27, paper, "Paper (random split)", "#94a3b8"),
                                    (0.0, rnd, "This project, random split", P.TEAL),
                                    (0.27, chron, "This project, chronological split", P.AMBER)]:
        b = ax.bar(xs + off, vals, width=0.26, color=color, label=label)
        ax.bar_label(b, fmt="%.2f", fontsize=8, padding=2)
    ax.axhline(0, color=P.INK2, lw=0.8)
    ax.set_xticks(xs, ["Linear model", "Random forest", "Gradient boosting"])
    ax.set_ylabel("Test R$^2$")
    ax.set_title("Same models, same predictors: a random split hides how hard the problem is")
    ax.legend(loc="lower left", fontsize=8)
    P.save(fig, C.FIG_DIR / "fig07_split_leakage.png")


if __name__ == "__main__":
    main()
