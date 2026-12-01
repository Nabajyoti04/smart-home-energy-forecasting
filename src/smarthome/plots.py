"""Shared figure style: one palette, so a colour always means the same model."""
from __future__ import annotations

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

INK = "#15232d"
INK2 = "#4a5866"
MUTED = "#6b7783"
GRID = "#dde3e8"
TEAL = "#0f766e"        # the house's measured energy
AMBER = "#d97706"       # peaks, alerts, test period
MODEL_COLORS = {
    "LSTM": "#2563eb",
    "Transformer": "#db2777",
    "Gradient boosting": "#16a34a",
    "Random forest": "#65a30d",
    "Ridge": "#7c3aed",
    "Daily profile": "#94a3b8",
    "Seasonal naive": "#b45309",
    "Persistence": "#64748b",
}


def setup() -> None:
    plt.rcParams.update({
        "font.family": "DejaVu Sans", "font.size": 10,
        "axes.edgecolor": "#b8c2cb", "axes.labelcolor": INK2, "axes.titlesize": 11,
        "axes.titleweight": "bold", "axes.titlecolor": INK, "axes.titlelocation": "left",
        "axes.grid": True, "grid.color": GRID, "grid.linewidth": 0.8,
        "axes.spines.top": False, "axes.spines.right": False,
        "xtick.color": INK2, "ytick.color": INK2, "legend.frameon": False,
        "figure.dpi": 110, "savefig.dpi": 160, "savefig.bbox": "tight",
        "lines.linewidth": 1.6,
    })


def save(fig, path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(path)
    plt.close(fig)
    print("  ", path.name)
