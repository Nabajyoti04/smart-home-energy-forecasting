"""Live smart-home energy monitor: true streaming inference with the trained models.

Each step feeds ONE 10-min reading (energy meter, lights, 18 ZigBee channels, weather) into
the StreamingForecaster, exactly as a home gateway would, and shows the forecast for the
next hour. Run with:   streamlit run app/streamlit_app.py
"""
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
import plotly.graph_objects as go
import streamlit as st

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from smarthome import config as C  # noqa: E402
from smarthome import data as D  # noqa: E402
from smarthome.online import StreamingForecaster  # noqa: E402

st.set_page_config(page_title="Smart Home Energy Monitor", layout="wide")
COLORS = {"LSTM": "#2563eb", "Transformer": "#db2777", "Gradient boosting": "#16a34a"}


@st.cache_data
def load():
    return D.load()


@st.cache_resource
def forecaster(name):
    return StreamingForecaster(C.MODELS_DIR / "final", name)


df = load()
cols = [c for c in df.columns]
test0 = D.split_index(df.index)["test"][0]
alerts = pd.read_csv(C.RESULTS_DIR / "alerts.csv").set_index("model")

st.title("Smart Home Energy Monitor")
st.caption("Live replay of the unseen test weeks (7-27 May 2016). Every step sends one 10-min reading to the "
           "trained model, which forecasts the next hour with an 80 % range.")
with st.sidebar:
    model = st.radio("Model", list(COLORS), index=2)
    start_day = st.date_input("Start", value=pd.Timestamp("2016-05-16").date(),
                              min_value=df.index[test0].date(), max_value=pd.Timestamp("2016-05-26").date())
    start_hour = st.slider("Start hour", 0, 23, 6)
    steps = st.slider("Steps to replay (10 min each)", 6, 288, 72, step=6)
    delay = st.slider("Seconds per step", 0.0, 1.0, 0.15, 0.05)
    go_btn = st.button("Run", type="primary")

c1, c2, c3 = st.columns(3)
now_box, next_box, acc_box = c1.empty(), c2.empty(), c3.empty()
chart_box = st.empty()
rooms_box = st.empty()

if go_btn:
    sf = forecaster(model)
    sf.buffer.clear()
    start = int(np.searchsorted(df.index.values, np.datetime64(pd.Timestamp(start_day) + pd.Timedelta(hours=start_hour))))
    for t in range(start - sf.needed + 1, start):          # warm-up: fill the gateway's memory
        sf.update(df.index[t], df.iloc[t][cols].to_dict())
    hist_t, hist_y, fc = [], [], {}
    errs, naive = [], []
    thr = float(alerts.loc[model, "alert_threshold_wh"])
    for t in range(start, min(start + steps, len(df) - C.HORIZON)):
        t0 = time.time()
        out = sf.update(df.index[t], df.iloc[t][cols].to_dict())
        ms = 1000 * (time.time() - t0)
        fc[t] = out
        y_next = df[C.TARGET].iloc[t + 1:t + 1 + C.HORIZON].to_numpy()
        errs.append(np.mean(np.abs(out["q50"] - y_next)))
        naive.append(np.mean(np.abs(df[C.TARGET].iloc[t] - y_next)))
        e = df[C.TARGET].iloc[t]
        now_box.metric("Right now", f"{e * 6:,.0f} W", f"{e:.0f} Wh in the last 10 min", delta_color="off")
        peak = out["next_hour_wh"] >= thr
        next_box.metric("Next hour forecast", f"{out['next_hour_wh']:,.0f} Wh",
                        "Peak hour expected" if peak else "Normal hour", delta_color="inverse" if peak else "off")
        acc_box.metric(f"Error so far ({model})", f"{np.mean(errs):.1f} Wh",
                       f"naive forecast {np.mean(naive):.1f} Wh · {ms:.0f} ms per update", delta_color="off")
        lo = max(start - C.STEPS_PER_DAY, t - C.STEPS_PER_DAY)
        x = df.index[lo:t + 1]
        fig = go.Figure()
        fig.add_trace(go.Scatter(x=x, y=df[C.TARGET].iloc[lo:t + 1], name="Measured", line=dict(color="#0f766e", width=2)))
        past = [k for k in fc if k + C.HORIZON <= t]
        if past:
            fig.add_trace(go.Scatter(x=[df.index[k + C.HORIZON] for k in past], y=[fc[k]["q50"][-1] for k in past],
                                     name="Forecast made 1 h earlier", line=dict(color=COLORS[model], width=1.5)))
        fx = [df.index[t] + pd.Timedelta(minutes=10 * (h + 1)) for h in range(C.HORIZON)]
        fig.add_trace(go.Scatter(x=fx + fx[::-1], y=list(out["q90"]) + list(out["q10"][::-1]), fill="toself", mode="lines",
                                 fillcolor="rgba(15,118,110,0.15)", line=dict(width=0), name="80 % range", hoverinfo="skip"))
        fig.add_trace(go.Scatter(x=fx, y=out["q50"], name="Next-hour forecast", mode="lines+markers",
                                 line=dict(color=COLORS[model], width=3)))
        fig.update_layout(height=380, margin=dict(l=10, r=10, t=10, b=10), yaxis_title="Wh per 10 min",
                          legend=dict(orientation="h", y=1.08))
        chart_box.plotly_chart(fig, width="stretch")
        r = df.iloc[t]
        rooms = pd.DataFrame({"Room": [C.ROOMS[i] for i in C.ROOMS],
                              "Temperature (C)": [round(r[f"T{i}"], 1) for i in C.ROOMS],
                              "Humidity (%)": [round(r[f"RH_{i}"], 1) for i in C.ROOMS]})
        rooms_box.dataframe(rooms, hide_index=True, width="stretch")
        time.sleep(delay)
else:
    st.info("Choose a model and a start time in the sidebar, then press Run.")
