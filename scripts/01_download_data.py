"""Step 1: download the smart-home dataset (12 MB CSV) and run the integrity checks.

Usage:  python scripts/01_download_data.py
"""
import _bootstrap  # noqa: F401

from smarthome import config as C
from smarthome import data as D


def main():
    D.download()
    df = D.load()       # raises if rows, spacing or values are not as documented
    print(f"{C.RAW_FILE}  {len(df):,} rows  {df.index[0]} -> {df.index[-1]}")
    print(f"10-min spacing, no gaps, no missing values; {len(C.WSN_COLUMNS)} ZigBee channels, "
          f"{len(C.WEATHER_COLUMNS)} weather variables")
    print("rv1 == rv2 (the authors' random check variables):", bool((df.rv1 == df.rv2).all()))


if __name__ == "__main__":
    main()
