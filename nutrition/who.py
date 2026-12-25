"""WHO Child Growth Standards (2006): z-scores for children aged 0-59 months.

The L, M and S values in who_tables/ are the published WHO tables:
weight-for-age and length/height-for-age by age in days, weight-for-length (under 2 years,
measured lying down) and weight-for-height (2 years and over, measured standing) in 0.1 cm steps.

Method: the LMS formula z = ((y / M) ** L - 1) / (L * S). For weight-based indicators WHO
"restricts" the formula beyond +/-3 SD so that the distance between SD lines stays constant
(WHO Child Growth Standards, Methods and development, 2006, chapter 7). Length/height-for-age
has L = 1 and needs no adjustment.
"""
from __future__ import annotations

import csv
import math
from functools import lru_cache
from pathlib import Path

TABLE_DIR = Path(__file__).parent / "who_tables"
MAX_AGE_DAYS = 1856          # end of the WHO 0-5 tables (60 months)
LYING_UNTIL_DAYS = 731       # children under 2 are measured lying down (length)

# Flags for biologically implausible values (WHO Anthro / WHO 2019 recommendations)
PLAUSIBLE = {"waz": (-6, 5), "haz": (-6, 6), "whz": (-5, 5)}


@lru_cache(maxsize=None)
def table(indicator: str, sex: str) -> dict:
    """Return {key: (L, M, S)}. Key is age in days, or length/height in tenths of a cm."""
    out = {}
    with open(TABLE_DIR / f"{indicator}_{sex}.csv", newline="") as f:
        reader = csv.reader(f)
        next(reader)
        for key, l, m, s in reader:
            k = int(key) if indicator in ("wfa", "lhfa") else round(float(key) * 10)
            out[k] = (float(l), float(m), float(s))
    return out


def _value_at(z: float, l: float, m: float, s: float) -> float:
    """Measurement that sits exactly on z (inverse LMS)."""
    return m * (1 + l * s * z) ** (1 / l) if l != 0 else m * math.exp(s * z)


def lms_z(y: float, l: float, m: float, s: float, restricted: bool = True) -> float:
    z = math.log(y / m) / s if l == 0 else ((y / m) ** l - 1) / (l * s)
    if not restricted:
        return z
    if z > 3:
        sd3, sd2 = _value_at(3, l, m, s), _value_at(2, l, m, s)
        z = 3 + (y - sd3) / (sd3 - sd2)
    elif z < -3:
        sd3n, sd2n = _value_at(-3, l, m, s), _value_at(-2, l, m, s)
        z = -3 + (y - sd3n) / (sd2n - sd3n)
    return z


def _check(sex: str, age_days: int) -> bool:
    return sex in ("M", "F") and 0 <= age_days <= MAX_AGE_DAYS


def waz(weight_kg: float, age_days: int, sex: str) -> float | None:
    """Weight-for-age z-score (underweight)."""
    if not _check(sex, age_days) or not weight_kg:
        return None
    return round(lms_z(weight_kg, *table("wfa", sex)[age_days]), 2)


def haz(height_cm: float, age_days: int, sex: str) -> float | None:
    """Length/height-for-age z-score (stunting)."""
    if not _check(sex, age_days) or not height_cm:
        return None
    return round(lms_z(height_cm, *table("lhfa", sex)[age_days], restricted=False), 2)


def whz(weight_kg: float, height_cm: float, age_days: int, sex: str) -> float | None:
    """Weight-for-length (under 2) or weight-for-height (2 and over) z-score (wasting)."""
    if not _check(sex, age_days) or not weight_kg or not height_cm:
        return None
    indicator = "wfl" if age_days < LYING_UNTIL_DAYS else "wfh"
    row = table(indicator, sex).get(round(height_cm * 10))
    if row is None:              # outside the table (45-110 cm lying, 65-120 cm standing)
        return None
    return round(lms_z(weight_kg, *row), 2)


def height_at(z: float, age_days: int, sex: str) -> float:
    return _value_at(z, *table("lhfa", sex)[min(age_days, MAX_AGE_DAYS)])


def weight_at(z: float, height_cm: float, age_days: int, sex: str) -> float | None:
    indicator = "wfl" if age_days < LYING_UNTIL_DAYS else "wfh"
    row = table(indicator, sex).get(round(height_cm * 10))
    return None if row is None else _value_at(z, *row)


def plausible(name: str, z: float | None) -> bool:
    if z is None:
        return True
    lo, hi = PLAUSIBLE[name]
    return lo <= z <= hi
