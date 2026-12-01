#!/usr/bin/env bash
# Reproduce the whole project from scratch (about 1-1.5 hours on a 2-core laptop CPU).
set -euo pipefail
cd "$(dirname "$0")"
python scripts/01_download_data.py        # 12 MB CSV from the dataset author's repository
python scripts/02_eda.py                  # figures 01-06, data summary
python scripts/03_replicate_paper.py      # published benchmark: random vs chronological split, figure 07
python scripts/04_select_models.py        # expanding-window cross-validation inside the development period
python scripts/05_train_final.py --seeds 5
python scripts/06_evaluate.py             # test-week metrics, alerts, ablation, edge latency, figures 08-14
python scripts/09_explain_alerts.py        # sensor health, why each alert fired, room clues (before the website)
python scripts/07_export_demo.py          # project website: demo/smart_home_energy_monitor.html
python scripts/08_build_notebook.py       # executed walkthrough notebook
python -m pytest -q tests
echo "Done. Live demo:  streamlit run app/streamlit_app.py   or open demo/smart_home_energy_monitor.html"
