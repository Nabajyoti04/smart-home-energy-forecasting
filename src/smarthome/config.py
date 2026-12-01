"""Project-wide constants and paths.

Everything that describes the dataset lives here, so the rest of the code never
hard-codes dataset facts. Facts are taken from the dataset paper:
L. M. Candanedo, V. Feldheim, D. Deramaix, "Data driven prediction models of energy use
of appliances in a low-energy house", Energy and Buildings 140 (2017) 81-97.
"""
from __future__ import annotations

import os
from pathlib import Path

# --------------------------------------------------------------------------- paths
ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = Path(os.environ.get("SMARTHOME_DATA_DIR", ROOT / "data"))
RAW_DIR = DATA_DIR / "raw"
RAW_FILE = RAW_DIR / "energydata_complete.csv"
PROCESSED_DIR = DATA_DIR / "processed"
MODELS_DIR = ROOT / "models"
RESULTS_DIR = ROOT / "results"
FIG_DIR = RESULTS_DIR / "figures"

# Public copy of the dataset published by its first author
DATA_URL = ("https://raw.githubusercontent.com/LuisM78/Appliances-energy-prediction-data/"
            "master/energydata_complete.csv")
EXPECTED_ROWS = 19_735

# ------------------------------------------------------------- acquisition facts
INTERVAL_MIN = 10                 # energy meters log every 10 min; ZigBee readings averaged to 10 min
STEPS_PER_HOUR = 6
STEPS_PER_DAY = 144
NODE_TX_INTERVAL_MIN = 3.3        # each ZigBee node transmits about every 3.3 min

TARGET = "Appliances"             # appliance energy use in the 10-min interval [Wh]

# ZigBee wireless sensor network: XBee radios + ATmega328P + DHT-22 (+-0.5 C, +-3 % RH)
ROOMS = {
    1: "Kitchen",
    2: "Living room",
    3: "Laundry room",
    4: "Office",
    5: "Bathroom",
    6: "Outside (north side)",
    7: "Ironing room",
    8: "Teenager room",
    9: "Parents room",
}
INDOOR_T = [f"T{i}" for i in ROOMS]
INDOOR_RH = [f"RH_{i}" for i in ROOMS]
WSN_COLUMNS = INDOOR_T + INDOOR_RH                     # 18 sensor channels of the ZigBee network
WEATHER_COLUMNS = ["T_out", "Press_mm_hg", "RH_out", "Windspeed", "Visibility", "Tdewpoint"]
WEATHER_SOURCE = "Chievres Airport weather station (12 km away), hourly data interpolated to 10 min"
RANDOM_COLUMNS = ["rv1", "rv2"]                        # random noise variables added by the dataset authors

# ------------------------------------------------------------------ forecasting set-up
HORIZON = 6                       # forecast the next 6 intervals = the next hour
QUANTILES = (0.1, 0.5, 0.9)       # 80 % prediction interval + median
MIN_HISTORY = STEPS_PER_DAY       # every model gets at least 24 h of history (same origins for all)

# Chronological split: the last three weeks are the test period, used once at the end.
TEST_START = "2016-05-07 00:00"
# Expanding-window cross-validation inside the development period (before TEST_START):
# each fold trains on everything before its 14-day validation block.
CV_BLOCKS = [("2016-03-26 00:00", "2016-04-09 00:00"),
             ("2016-04-09 00:00", "2016-04-23 00:00"),
             ("2016-04-23 00:00", "2016-05-07 00:00")]

# Published benchmark (random 75/25 split, contemporaneous predictors), Table 5 of the paper
PAPER_TEST_RESULTS = {
    "LM": {"RMSE": 93.18, "R2": 0.16, "MAE": 51.97, "MAPE": 59.93},
    "SVM radial": {"RMSE": 70.74, "R2": 0.52, "MAE": 31.36, "MAPE": 29.76},
    "GBM": {"RMSE": 66.65, "R2": 0.57, "MAE": 35.22, "MAPE": 38.29},
    "RF": {"RMSE": 68.48, "R2": 0.54, "MAE": 31.85, "MAPE": 31.39},
}
