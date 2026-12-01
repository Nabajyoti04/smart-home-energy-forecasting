# Smart-Home Energy Forecasting with an IoT Sensor Network

Every 10 minutes, this project forecasts how much energy a home's appliances will use in each of the next six
10-minute intervals (the next hour), as a median and an 80 % range, from the readings of a ZigBee sensor
network, two energy meters and a weather feed. An LSTM and a Transformer are compared with six baselines under a
leakage-free protocol, the value of every sensor and room is measured, and the trained model runs as a streaming
forecaster behind a live dashboard.

## Results on the three unseen test weeks (7-27 May 2016, 2,984 forecasts)

| Model | MAE (Wh) | RMSE (Wh) | R² | Skill vs persistence | Next-hour total MAE (Wh) | Inside 80 % range | Peak-alert F1 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Gradient boosting** | **29.3** | 76.8 | 0.28 | 24.6 % | 147 | 78.6 % | 0.55 |
| Random forest | 32.2 | 72.5 | 0.35 | 17.3 % | 151 | – | 0.51 |
| Ridge | 32.2 | 75.6 | 0.30 | 17.2 % | 159 | – | 0.50 |
| LSTM | 32.6 | 77.9 | 0.26 | 16.1 % | 163 | 92.9 % | 0.48 |
| Transformer | 33.5 | 78.1 | 0.25 | 14.0 % | 170 | 88.2 % | 0.50 |
| Persistence | 38.9 | 91.9 | −0.04 | 0.0 % | 205 | – | 0.49 |
| Daily profile | 45.9 | 84.3 | 0.13 | −18.0 % | 235 | – | 0.31 |
| Seasonal naive | 52.0 | 108.8 | −0.45 | −33.6 % | 268 | – | 0.25 |

* **Gradient boosting wins** on MAE, pinball loss, interval calibration and peak alerts; Diebold-Mariano tests put it ahead of
  the LSTM by 3.3 Wh and the Transformer by 4.1 Wh (p < 0.001). The random forest has the best RMSE / R2 because it estimates a mean.
* **The deep networks** beat every naive baseline and run in 0.48-0.85 ms per forecast on one CPU thread
  (285-443 kB each), but their 80 % ranges are too wide.
* **The ZigBee sensors add almost nothing** to a next-hour forecast: lighting, weather and all 18 room channels change the
  test MAE by at most 0.09 Wh (`results/ablation.csv`, `results/room_importance.csv`).
* **The published benchmark is optimistic:** with the paper's same-time predictors, gradient boosting scores R2
  0.53 on a random split but -2.04 when tested on the last 34 days (`results/replication_summary.csv`).

## The project website

`demo/smart_home_energy_monitor.html` is a single offline file (no internet needed) that replays the three test weeks
with every model's real forecasts. Open it in any browser, press Play, then **Next peak hour**.

![Project website: overview with the 3D house](demo/website_overview.png)

| Page | What it shows |
| --- | --- |
| Overview | 3D model of the house driven by the data, headline results, the system in four steps |
| Live monitor | next-hour gauge with the 80 % range, right-now power and cost, next six intervals, measured vs forecast chart (compare models, 6 h / 24 h / 3 days), all 9 ZigBee nodes, weather, peak-hour alert log, running accuracy, and a **Why?** explainer for every alert (the model's reasons, room clues, sensor check) |
| 3D house | Three.js digital twin: rooms coloured by temperature, humidity or importance, windows lit by the lighting meter, day and night sky, ZigBee packets to the gateway, power line glowing with the load; lift the floors, floor plans, click a room for its 24-hour history |
| Models | sortable leaderboard, error by horizon, interval calibration, an alert-threshold tuner with its precision-recall curve, Diebold-Mariano tests, error by hour, forecast vs actual, seeds, the random-split replication |
| Sensors | 3D energy skyline of every hour (click a test-week bar to replay it), ablation, permutation importance, correlations, autocorrelation, daily profile, what happens in the house during peak hours, and a sensor health check |
| How it works | animated IoT architecture, 3D model of a sensor node, model architectures, the 69 inputs, evaluation protocol, edge latency, pipeline |
| About | what the project does, the tools it uses, the dataset and its licence, references |

Extras: guided tour (?), keyboard shortcuts (Space, arrows, N, M, 1-7, T, F), light and dark themes, full screen for
presenting, peak-alert pop-ups with an optional chime, editable electricity tariff, 3D quality setting for slow PCs.
`python scripts/07_export_demo.py` rebuilds it from `results/` and the sources in `demo/site/`.

![Live monitor](demo/dashboard_screenshot.png)

![3D house](demo/website_3d_house.png)

![IoT architecture](results/figures/fig00_architecture.png)

## Why did an alert fire?

`scripts/09_explain_alerts.py` answers three questions for every peak alert, and the website shows the answers behind each
**Why?** button:

* **What made the model raise it.** The gradient-boosting forecast of the next-hour total is split exactly (Shapley values)
  into recent energy use, time, lights, weather and room sensors. In all 207 alerts recent energy use is the largest part
  (+545 Wh on average); the room sensors add +19 Wh on average.
* **What was happening in the house.** The appliance meter measures all appliances together, so the rooms give the clues:
  the laundry room warms up or gets more humid in 22-27 % of peak hours against under 1 % of ordinary hours at the same
  times (likely a washing machine or dryer; such hours use about 1.0-1.3 kWh more than usual), the kitchen in 11-12 %
  (cooking). 36 % of peak hours leave no trace on any room sensor (`results/peak_room_activity.csv`).
* **Was a sensor faulty?** One sensor is: the outside humidity sensor on the north wall (RH_6) reads 1 % in the daytime on
  46 days from April and sticks at 99.9 % for up to 59 h in January. Faults are not linked to peaks (a fault was within an
  hour of 28 % of peak hours, the same as ordinary hours). The outside node moves the forecast by a median 4 Wh near a
  fault, and it tips the alert decision only at 10 of 2,984 test moments, all within 20 Wh of the alert level; the
  explainer flags those (`results/sensor_health.csv`, `results/sensor_faults.csv`).

## Quick start

```bash
pip install -r requirements.txt          # CPU only; for PyTorch: --index-url https://download.pytorch.org/whl/cpu
bash run_all.sh                          # every step below, then the unit tests
streamlit run app/streamlit_app.py       # live replay with the trained models
```

Or open `demo/smart_home_energy_monitor.html` in any browser: the offline project website replays the three test
weeks with every model's forecasts embedded, next to a live 3D model of the house.

## The data

A low-energy house in Stambruges, Belgium, monitored from 11 January to 27 May 2016 (Candanedo, Feldheim and
Deramaix, *Energy and Buildings* 140, 2017): 19,735 records at 10-minute resolution, no gaps, no missing values.

| Group | Signals | Device |
| --- | --- | --- |
| Appliance energy (target), Wh per 10 min | `Appliances` | M-Bus meter |
| Lighting energy, Wh per 10 min | `lights` | M-Bus meter |
| Temperature and humidity in 8 rooms and outside | `T1`-`T9`, `RH_1`-`RH_9` | ZigBee nodes (XBee, ATmega328P, DHT-22), every ~3.3 min, averaged to 10 min |
| Weather | `T_out`, `Press_mm_hg`, `RH_out`, `Windspeed`, `Visibility`, `Tdewpoint` | Chievres Airport station, 12 km away |

`scripts/01_download_data.py` fetches the CSV from the dataset author's repository and checks it; a copy is
included in `data/raw/`.

## Method in one screen

* **Task.** At every 10-minute origin, using data up to that moment only, forecast the next six intervals as the
  10 / 50 / 90 % quantiles. All models forecast from the same origins.
* **Inputs.** 69 causal features: energy history (lags, same time yesterday, rolling statistics), calendar,
  lighting, weather and the 18 ZigBee channels with their 1-hour changes. The networks read a window of 32 raw
  channels per step and get the 69 features as context.
* **Models.** Persistence, seasonal naive, daily profile, ridge, random forest, gradient boosting (pinball loss,
  one model per step and quantile), an LSTM (2 x 64) and a Transformer (2 pre-norm layers, width 64, 4 heads).
  Both networks end in a non-crossing quantile head and are trained with the pinball loss on log(1 + energy).
* **Protocol.** Test set = the last three weeks (7-27 May), scored once. Every setting is chosen by
  expanding-window cross-validation on three 14-day blocks before it. Metrics: MAE (primary), RMSE, R2, MAPE,
  next-hour totals, 80 % interval coverage, pinball loss, peak-hour alert precision / recall / F1, and
  Diebold-Mariano tests with a Newey-West variance.

## Project layout

| Path | What it holds |
| --- | --- |
| `src/smarthome/` | config, data loading and checks, features, models, training, evaluation, streaming forecaster, plot style |
| `scripts/01_*.py` ... `09_*.py` | the nine pipeline steps, run by `run_all.sh` (step 9, which explains the alerts and checks the sensors, runs before the website) |
| `results/` | every metric table (`*.csv`, `summary.json`), figures and logs |
| `models/final/` | trained networks (5 seeds each), gradient-boosting models, preprocessing metadata |
| `demo/` | the offline project website (`smart_home_energy_monitor.html`) and its sources in `demo/site/` (CSS, JavaScript, Three.js r147 under the MIT licence, Barlow and JetBrains Mono fonts under the SIL Open Font Licence) |
| `app/streamlit_app.py` | live replay that feeds one reading at a time to the trained models |
| `notebooks/walkthrough.ipynb` | executed tour of the data, protocol and results |
| `tests/test_pipeline.py` | unit tests: split, causality of features, targets, baselines, metrics, non-crossing quantiles, streaming = batch |

## Reproducibility

Seeds are fixed, so a rerun on the same machine reproduces the numbers. `run_all.sh` takes about 75 minutes on a
2-core laptop-class CPU. The unit tests check that no feature uses future data and that the streaming forecaster
reproduces the offline forecasts to within 0.001 Wh.

## References

* L. M. Candanedo, V. Feldheim, D. Deramaix (2017). Data driven prediction models of energy use of appliances in a
  low-energy house. *Energy and Buildings* 140, 81-97. https://doi.org/10.1016/j.enbuild.2017.01.083
* C. Bergmeir, J. M. Benitez (2012). On the use of cross-validation for time series predictor evaluation.
  *Information Sciences* 191, 192-213.
* T. Hong, S. Fan (2016). Probabilistic electric load forecasting: a tutorial review. *International Journal of
  Forecasting* 32(3), 914-938.
* L. Grinsztajn, E. Oyallon, G. Varoquaux (2022). Why do tree-based models still outperform deep learning on
  typical tabular data? *NeurIPS Datasets and Benchmarks*.
* F. X. Diebold, R. S. Mariano (1995). Comparing predictive accuracy. *Journal of Business & Economic Statistics*
  13(3), 253-263.
