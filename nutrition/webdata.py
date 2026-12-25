"""Write one compact JSON file the browser app reads (docs/data/app.json)."""
from __future__ import annotations

import csv
import json
from pathlib import Path

import pandas as pd

from . import catalog as C
from . import who

STATUS = {"Normal": 0, "MAM": 1, "SAM": 2}
STATES = ["Active", "Missed last visit", "Defaulter", "With UNICEF care", "Turned five"]


def _day(d) -> int | None:
    if d is None or (isinstance(d, float) and pd.isna(d)) or d is pd.NaT:
        return None
    return (d - C.START).days


def _num(x, nd=2):
    return None if x is None or pd.isna(x) else round(float(x), nd)


def _who_tables() -> dict:
    out = {}
    for ind in ("wfa", "lhfa", "wfl", "wfh"):
        out[ind] = {}
        for sex in ("M", "F"):
            with open(who.TABLE_DIR / f"{ind}_{sex}.csv") as f:
                rows = list(csv.reader(f))[1:]
            out[ind][sex] = {"start": round(float(rows[0][0]) * (1 if ind in ("wfa", "lhfa") else 10)),
                             "lms": [[float(l), float(m), float(s)] for _, l, m, s in rows]}
    return out


def write(path: Path, reg: dict, ref: dict, visits: pd.DataFrame, referrals: pd.DataFrame,
          episodes: pd.DataFrame, current: pd.DataFrame) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    sites = ref["sites"].to_dict("records")
    site_ix = {s["site_id"]: i for i, s in enumerate(sites)}
    children = reg["children"].sort_values("child_id").reset_index(drop=True)
    child_ix = {c: i for i, c in enumerate(children["child_id"])}
    mothers = reg["mothers"].set_index("mother_id")

    valid = visits[visits["valid"] & visits["status"].notna()].sort_values(["child_id", "visit_date"])
    deos = sorted(valid["submitted_by"].unique())
    deo_ix = {d: i for i, d in enumerate(deos)}
    plw_ix = {p: i for i, p in enumerate(C.PLW_STATUS)}
    v_rows = [[child_ix[r.child_id], _day(r.visit_date), _num(r.weight_kg, 1), _num(r.height_cm, 1) if "Height" not in r.flags else None,
               _num(r.muac_mm, 0), _num(r.whz), _num(r.haz), _num(r.waz), STATUS[r.status], plw_ix.get(r.plw_status, 3),
               deo_ix[r.submitted_by], 1 if r.scan_method == "typed" else 0, 1 if r.flags else 0]
              for r in valid.itertuples(index=False)]

    issues = visits[visits["flags"] != ""].sort_values("visit_date")
    i_rows = [[r.submission_id.replace("uuid:", "")[:8], r.child_id, _day(r.visit_date), site_ix.get(r.site_id),
               r.submitted_by, r.flags, r.form_status, r.status if isinstance(r.status, str) else None, bool(r.valid)]
              for r in issues.itertuples(index=False)]

    ref_rows = [[child_ix[r.child_id], _day(r.referred_on), _day(r.returned_on) if pd.notna(r.returned_on) else None,
                 STATUS.get(r.status_on_return) if isinstance(r.status_on_return, str) else None, r.reason]
                for r in referrals.itertuples(index=False)] if not referrals.empty else []
    ep_rows = [[child_ix[r.child_id], _day(r.start), _day(r.end) if pd.notna(r.end) else None, r.outcome, int(r.visits)]
               for r in episodes.itertuples(index=False)] if not episodes.empty else []
    cur = {child_ix[r.child_id]: [STATES.index(r.state), _day(r.next_due) if pd.notna(r.next_due) else None,
                                  None if pd.isna(r.days_overdue) else int(r.days_overdue)]
           for r in current.itertuples(index=False)}

    data = {
        "meta": {"start": C.START.isoformat(), "end": C.END.isoformat(), "as_of": C.AS_OF.isoformat(),
                 "note": "Fictional data generated for a portfolio project."},
        "rules": {"revisit_normal": C.REVISIT_NORMAL, "revisit_mam": C.REVISIT_MAM, "muac_sam": C.MUAC_SAM,
                  "muac_mam": C.MUAC_MAM, "whz_sam": C.WHZ_SAM, "whz_mam": C.WHZ_MAM, "muac_from_months": C.MUAC_FROM_MONTHS,
                  "max_age_months": C.MAX_AGE_MONTHS, "missed_after_days": C.MISSED_AFTER_DAYS,
                  "entitlements": C.ENTITLEMENTS, "plw": C.PLW_STATUS, "states": STATES},
        "orgs": ref["organisations"].to_dict("records"),
        "sites": sites,
        "users": [{k: (None if pd.isna(u[k]) else u[k]) for k in ("email", "name", "role", "scope")} | ({"site_id": u["site_id"]} if u["role"] == "data_entry" else {})
                  for u in ref["users"].to_dict("records")],
        "deos": deos,
        "mothers": {m: [r["name"], r["phone"], r["date_of_birth"], r["family_case_id"]] for m, r in mothers.iterrows()},
        "children": [[c.child_id, c.name, c.sex, c.date_of_birth, c.family_case_id, c.mother_id, site_ix[c.site_id]]
                     for c in children.itertuples(index=False)],
        "visit_cols": ["child", "day", "weight", "height", "muac", "whz", "haz", "waz", "status", "plw", "deo", "typed", "flagged"],
        "visits": v_rows,
        "issues": i_rows,
        "referrals": ref_rows,
        "episodes": ep_rows,
        "current": [cur.get(i) for i in range(len(children))],
        "who": _who_tables(),
    }
    text = json.dumps(data, separators=(",", ":"), allow_nan=False)
    path.write_text(text)
    return len(text)
