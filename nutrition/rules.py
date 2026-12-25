"""Business rules: from raw form submissions to checked visits, episodes, referrals and follow-ups."""
from __future__ import annotations

import json
import re
from datetime import date, timedelta

import pandas as pd

from . import catalog as C
from .classify import age_days, age_months, next_step, reason, status, zscores
from . import who


# ----------------------------------------------------------------------------- identifiers
def normalise_id(value) -> str | None:
    """'ind 0001234', 'IND0001234' and 'IND-1234' all become 'IND-0001234'."""
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return None
    m = re.search(r"(\d+)", str(value))
    return f"IND-{int(m.group(1)):07d}" if m else None


def resolve(subs: pd.DataFrame, children: pd.DataFrame, sites: pd.DataFrame, orgs: pd.DataFrame) -> pd.DataFrame:
    """Work out which child each submission is about and which organisation sent it."""
    df = subs.copy()

    def from_row(r):
        if r.scan_method == "qr" and isinstance(r.qr_payload, str):
            try:
                return json.loads(r.qr_payload).get("individual_id")
            except ValueError:
                pass
        return r.child_id_typed

    df["child_id"] = df.apply(from_row, axis=1).map(normalise_id)
    df["visit_date"] = pd.to_datetime(df["visit_date"]).dt.date
    domain_to_org = dict(zip(orgs["email_domain"], orgs["org_id"]))
    df["org_id"] = df["submitted_by"].str.split("@").str[1].map(domain_to_org)
    df = df.merge(sites[["site_id", "camp", "area"]], on="site_id", how="left")
    known = set(children["child_id"])
    df["matched"] = df["child_id"].isin(known)
    return df


# ----------------------------------------------------------------------------- visit checks
def check_visits(df: pd.DataFrame, children: pd.DataFrame) -> pd.DataFrame:
    """Duplicates, unit mistakes, implausible measurements, then WHO z-scores and status."""
    kids = children.set_index("child_id")
    df = df.sort_values(["child_id", "visit_date", "form_started"]).reset_index(drop=True)
    df["duplicate"] = df["matched"] & df.duplicated(["child_id", "visit_date"], keep="first")

    out, last_height = [], {}
    for r in df.itertuples(index=False):
        row = r._asdict()
        flags = []
        row.update(age_days=None, age_months=None, muac_mm=None, whz=None, haz=None, waz=None,
                   status=None, status_reason="", entitlement=None, next_due=None)
        if not r.matched:
            flags.append("Child ID not in registry")
        elif r.duplicate:
            flags.append("Duplicate visit (same child, same day)")
        else:
            k = kids.loc[r.child_id]
            dob = date.fromisoformat(k["date_of_birth"])
            d, months = age_days(dob, r.visit_date), age_months(dob, r.visit_date)
            row.update(age_days=d, age_months=months)
            if d < 0 or months > C.MAX_AGE_MONTHS:
                flags.append("Age outside 0-59 months")
            # MUAC: a value like 13.4 is centimetres typed into a millimetre field
            muac = r.muac_recorded if pd.notna(r.muac_recorded) else None
            if muac is not None and muac < 30 and 70 <= muac * 10 <= 220:
                flags.append(f"MUAC entered in cm ({muac:g}), used {muac * 10:.0f} mm")
                muac = round(muac * 10)
            elif muac is not None and not 70 <= muac <= 220:
                flags.append(f"MUAC {muac:g} mm out of range, not used")
                muac = None
            # Height: children do not shrink; more than 2 cm below the last visit is a measuring error
            height = r.height_cm
            prev = last_height.get(r.child_id)
            if prev and (r.visit_date - prev[0]).days <= 180 and height < prev[1] - 2:
                flags.append(f"Height {prev[1] - height:.1f} cm below last visit, not used")
                height = None
            z = zscores(r.weight_kg, height, dob, r.visit_date, k["sex"]) if d >= 0 else {"whz": None, "haz": None, "waz": None}
            for name in ("whz", "haz", "waz"):
                if not who.plausible(name, z[name]):
                    flags.append(f"{name.upper()} {z[name]:+.1f} implausible, not used")
                    z[name] = None
            st = None if "Age outside 0-59 months" in flags else status(z["whz"], muac, months)
            ent, nxt = next_step(st, r.visit_date)
            row.update(muac_mm=muac, status=st, status_reason=reason(z["whz"], muac, months),
                       entitlement=ent, next_due=nxt, **z)
            if st and r.form_status and st != r.form_status and not flags:
                flags.append(f"Form said {r.form_status}, WHO calculation says {st}")
            if height is not None:
                last_height[r.child_id] = (r.visit_date, height)
        row["flags"] = "; ".join(flags)
        row["valid"] = bool(r.matched and not r.duplicate)
        out.append(row)
    return pd.DataFrame(out)


# ----------------------------------------------------------------------------- journeys
def journeys(visits: pd.DataFrame, children: pd.DataFrame, sites: pd.DataFrame):
    """Per child: MAM episodes, SAM referrals and returns, missed visits, and where they stand today."""
    v = visits[visits["valid"] & visits["status"].notna()].sort_values(["child_id", "visit_date"])
    kids = children.set_index("child_id")
    care = dict(zip(sites["site_id"], sites["care_centre"]))
    episodes, referrals, missed, current = [], [], [], []
    for cid, g in v.groupby("child_id", sort=False):
        rows = list(g.itertuples(index=False))
        ep = None
        for i, r in enumerate(rows):
            nxt = rows[i + 1] if i + 1 < len(rows) else None
            # missed visits between this visit and the next one
            if r.next_due is not None:
                due, gap = r.next_due, (C.REVISIT_MAM if r.status == "MAM" else C.REVISIT_NORMAL)
                until = nxt.visit_date if nxt else C.AS_OF
                n = 0
                dob_c = date.fromisoformat(kids.loc[cid, "date_of_birth"])
                while due + timedelta(days=C.MISSED_AFTER_DAYS) < until and age_months(dob_c, due) <= C.MAX_AGE_MONTHS:
                    n += 1
                    if nxt is None and n > C.DEFAULTER_MISSED_VISITS:
                        break          # after two missed visits the child counts as a defaulter
                    missed.append({"child_id": cid, "due_date": due, "status_at_last_visit": r.status, "site_id": r.site_id})
                    due += timedelta(days=gap)
            if r.status == "MAM" and ep is None:
                ep = {"child_id": cid, "site_id": r.site_id, "org_id": r.org_id, "start": r.visit_date,
                      "muac_start": r.muac_mm, "whz_start": r.whz, "visits": 0}
            if ep is not None and r.status == "MAM":
                ep["visits"] += 1
            if ep is not None and r.status != "MAM":
                ep.update(end=r.visit_date, outcome="Recovered" if r.status == "Normal" else "Moved to SAM")
                episodes.append(ep)
                ep = None
            if r.status == "SAM":
                referrals.append({"child_id": cid, "site_id": r.site_id, "org_id": r.org_id, "referred_on": r.visit_date,
                                  "care_centre": care[r.site_id], "whz": r.whz, "muac_mm": r.muac_mm,
                                  "reason": r.status_reason,
                                  "returned_on": nxt.visit_date if nxt else None,
                                  "days_away": (nxt.visit_date - r.visit_date).days if nxt else None,
                                  "status_on_return": nxt.status if nxt else None})
        last = rows[-1]
        dob = date.fromisoformat(kids.loc[cid, "date_of_birth"])
        overdue = (C.AS_OF - last.next_due).days if last.next_due else None
        gap = C.REVISIT_MAM if last.status == "MAM" else C.REVISIT_NORMAL
        if last.status == "SAM":
            state = "With UNICEF care"
        elif age_months(dob, last.next_due or C.AS_OF) > C.MAX_AGE_MONTHS:
            state = "Turned five"
        elif overdue is not None and overdue >= gap + C.MISSED_AFTER_DAYS:
            state = "Defaulter"
        elif overdue is not None and overdue > C.MISSED_AFTER_DAYS:
            state = "Missed last visit"
        else:
            state = "Active"
        if ep is not None:
            ep.update(end=None, outcome="Defaulted" if state == "Defaulter" else ("Ongoing" if state != "Turned five" else "Turned five"))
            episodes.append(ep)
        current.append({"child_id": cid, "site_id": last.site_id, "org_id": last.org_id, "last_visit": last.visit_date,
                        "last_status": last.status, "next_due": last.next_due, "days_overdue": max(overdue, 0) if overdue is not None else None,
                        "state": state, "visits": len(rows)})
    return (pd.DataFrame(episodes), pd.DataFrame(referrals), pd.DataFrame(missed), pd.DataFrame(current))


# ----------------------------------------------------------------------------- reporting
def monthly(visits: pd.DataFrame, episodes: pd.DataFrame, referrals: pd.DataFrame) -> pd.DataFrame:
    v = visits[visits["valid"] & visits["status"].notna()].copy()
    v["month"] = pd.to_datetime(v["visit_date"]).dt.strftime("%Y-%m")
    base = v.groupby(["month", "site_id", "org_id"]).agg(
        visits=("submission_id", "size"), children=("child_id", "nunique"),
        normal=("status", lambda s: (s == "Normal").sum()), mam=("status", lambda s: (s == "MAM").sum()),
        sam=("status", lambda s: (s == "SAM").sum())).reset_index()

    def count(df, col, name, cond=None):
        if df.empty:
            return pd.DataFrame(columns=["month", "site_id", "org_id", name])
        d = df if cond is None else df[cond(df)]
        d = d.assign(month=pd.to_datetime(d[col]).dt.strftime("%Y-%m"))
        return d.groupby(["month", "site_id", "org_id"]).size().rename(name).reset_index()

    parts = [count(episodes, "start", "new_mam"),
             count(episodes, "end", "recovered", lambda d: d["outcome"] == "Recovered"),
             count(episodes, "end", "moved_to_sam", lambda d: d["outcome"] == "Moved to SAM"),
             count(referrals, "returned_on", "returned_from_unicef", lambda d: d["returned_on"].notna())]
    for p in parts:
        base = base.merge(p, on=["month", "site_id", "org_id"], how="left")
    return base.fillna(0).astype({c: int for c in base.columns if c not in ("month", "site_id", "org_id")})
