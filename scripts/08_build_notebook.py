"""Step 8: build and execute notebooks/walkthrough.ipynb (a guided tour of the project).

Usage:  python scripts/08_build_notebook.py
"""
import _bootstrap  # noqa: F401

import nbformat
from nbclient import NotebookClient

from smarthome import config as C

CELLS = [
    ("md", "# Smart-home energy forecasting with an IoT sensor network\n"
           "This notebook walks through the project end to end: the ZigBee smart-home data, the forecasting task, "
           "the trained models and how they are evaluated. Every number comes from files the pipeline wrote "
           "(`results/`, `models/`)."),
    ("code", "import sys, json\nsys.path.insert(0, '../src')\nimport numpy as np, pandas as pd\n"
             "from smarthome import config as C, data as D, features as F\n"
             "df = D.load()\nprint(df.shape, df.index[0], '->', df.index[-1])\ndf.head(3)"),
    ("md", "## 1. The house and its sensors\nNine ZigBee nodes (XBee radio + ATmega328P + DHT-22) report temperature "
           "and humidity about every 3.3 minutes; readings are averaged to the 10-minute grid of the energy meter. "
           "Weather comes from the nearest airport station."),
    ("code", "pd.DataFrame({'node': list(C.ROOMS), 'place': list(C.ROOMS.values())}).set_index('node')"),
    ("code", "from IPython.display import Image\nImage('../results/figures/fig01_overview.png')"),
    ("code", "Image('../results/figures/fig05_sensor_week.png')"),
    ("md", "## 2. The task\nAt every 10-minute mark, forecast the appliance energy of the next six intervals "
           "(the next hour) as a median and an 80 % range, using only data up to that moment."),
    ("code", "Y = F.targets(df)\nX = F.tabular_features(df)\nprint('inputs per origin:', X.shape[1])\n"
             "print('targets for origin 5000:', Y[5000], ' = energy of', df.index[5001], '...', df.index[5006])"),
    ("md", "## 3. Why the split matters\nThe published benchmark shuffled 10-minute rows into train and test sets. "
           "Re-running the same models with a chronological split shows how much of that score came from "
           "neighbouring rows."),
    ("code", "pd.read_csv('../results/replication_summary.csv').round(3)"),
    ("code", "Image('../results/figures/fig07_split_leakage.png')"),
    ("md", "## 4. Model selection (development period only)"),
    ("code", "json.load(open('../models/selected_config.json'))"),
    ("code", "Image('../results/figures/fig08_cv_curves.png')"),
    ("md", "## 5. Results on the three unseen test weeks"),
    ("code", "m = pd.read_csv('../results/metrics_summary.csv')\n"
             "m[['model','MAE','RMSE','R2','skill_vs_persistence','hour_MAE','coverage_80']].round(3)"),
    ("code", "Image('../results/figures/fig09_mae_by_horizon.png')"),
    ("code", "Image('../results/figures/fig10_forecast_examples.png')"),
    ("code", "pd.read_csv('../results/alerts.csv')[['model','alert_threshold_wh','events','alerts','precision','recall','f1']].round(3)"),
    ("md", "## 6. Is the sensor network worth it?"),
    ("code", "Image('../results/figures/fig11_sensor_ablation.png')"),
    ("code", "Image('../results/figures/fig12_room_importance.png')"),
    ("md", "## 7. Streaming inference, as on a home gateway\nThe `StreamingForecaster` receives one reading at a "
           "time and keeps only the history it needs."),
    ("code", "from smarthome.online import StreamingForecaster\n"
             "sf = StreamingForecaster(C.MODELS_DIR / 'final', 'LSTM')\n"
             "t_end = D.split_index(df.index)['test'][0] + 100\n"
             "for t in range(t_end - sf.needed + 1, t_end + 1):\n"
             "    out = sf.update(df.index[t], df.iloc[t].to_dict())\n"
             "print('forecast made at', out['time'])\n"
             "pd.DataFrame({'median Wh': out['q50'].round(1), 'low (10 %)': out['q10'].round(1), "
             "'high (90 %)': out['q90'].round(1), 'actual Wh': df.Appliances.iloc[t_end+1:t_end+7].values}, "
             "index=[f'+{10*(h+1)} min' for h in range(6)])"),
    ("code", "json.load(open('../results/edge.json'))"),
]


def main():
    nb = nbformat.v4.new_notebook()
    nb.cells = [nbformat.v4.new_markdown_cell(s) if k == "md" else nbformat.v4.new_code_cell(s) for k, s in CELLS]
    nb.metadata["kernelspec"] = {"name": "python3", "display_name": "Python 3", "language": "python"}
    out_dir = C.ROOT / "notebooks"
    out_dir.mkdir(exist_ok=True)
    NotebookClient(nb, timeout=600, kernel_name="python3", resources={"metadata": {"path": str(out_dir)}}).execute()
    path = out_dir / "walkthrough.ipynb"
    nbformat.write(nb, path)
    print("->", path)


if __name__ == "__main__":
    main()
