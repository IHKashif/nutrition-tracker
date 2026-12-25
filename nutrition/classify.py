"""Nutrition status from WHO cut-offs, and what happens next.

SAM: weight-for-height/length below -3 SD, or MUAC below 115 mm (children 6-59 months).
MAM: weight-for-height/length from -3 to below -2 SD, or MUAC from 115 to below 125 mm.
Children under 6 months are classified on weight-for-length only (no MUAC cut-off at that age).
Oedema was not recorded in this programme, so it is not part of the rule.
"""
from __future__ import annotations

from datetime import date, timedelta

from . import catalog as C
from . import who


def age_days(dob: date, on: date) -> int:
    return (on - dob).days


def age_months(dob: date, on: date) -> int:
    m = (on.year - dob.year) * 12 + on.month - dob.month
    return m - (1 if on.day < dob.day else 0)


def zscores(weight_kg, height_cm, dob: date, on: date, sex: str) -> dict:
    d = age_days(dob, on)
    return {"whz": who.whz(weight_kg, height_cm, d, sex),
            "haz": who.haz(height_cm, d, sex),
            "waz": who.waz(weight_kg, d, sex)}


def status(whz: float | None, muac_mm: float | None, months: int) -> str | None:
    """Normal / MAM / SAM, or None when nothing usable was measured."""
    use_muac = muac_mm is not None and months >= C.MUAC_FROM_MONTHS
    if whz is None and not use_muac:
        return None
    if (whz is not None and whz < C.WHZ_SAM) or (use_muac and muac_mm < C.MUAC_SAM):
        return "SAM"
    if (whz is not None and whz < C.WHZ_MAM) or (use_muac and muac_mm < C.MUAC_MAM):
        return "MAM"
    return "Normal"


def reason(whz, muac_mm, months) -> str:
    """Which measurement decided the status, for the form and the profile."""
    parts = []
    if whz is not None and whz < C.WHZ_MAM:
        parts.append(f"WHZ {whz:+.2f}")
    if muac_mm is not None and months >= C.MUAC_FROM_MONTHS and muac_mm < C.MUAC_MAM:
        parts.append(f"MUAC {muac_mm:.0f} mm")
    return " and ".join(parts)


def next_step(st: str | None, on: date) -> tuple[str | None, date | None]:
    """Entitlement and next visit date. SAM children leave for UNICEF care, so no WFP revisit."""
    if st == "Normal":
        return C.ENTITLEMENTS["Normal"], on + timedelta(days=C.REVISIT_NORMAL)
    if st == "MAM":
        return C.ENTITLEMENTS["MAM"], on + timedelta(days=C.REVISIT_MAM)
    if st == "SAM":
        return C.ENTITLEMENTS["SAM"], None
    return None, None
