"""Run the whole pipeline: (optionally) generate data, flatten, apply rules, write CSVs and the web data.

    python -m nutrition.pipeline --generate
"""
from __future__ import annotations

import argparse
import shutil
from pathlib import Path

from . import flatten, rules, webdata
from .generate import Simulator

ROOT = Path(__file__).resolve().parent.parent
RAW, PROCESSED, OUTPUTS, SAMPLE = (ROOT / "data" / p for p in ("raw", "processed", "outputs", "sample"))
DOCS = ROOT / "docs"


def run(generate: bool = False, quiet: bool = False) -> dict:
    if generate or not (RAW / "odk_submissions.json").exists():
        Simulator().run().export(RAW)
    for d in (PROCESSED, OUTPUTS, SAMPLE):
        d.mkdir(parents=True, exist_ok=True)

    reg = flatten.registry(RAW)
    ref = flatten.reference(RAW)
    subs = flatten.submissions(RAW)
    for name, df in {**reg, "submissions": subs}.items():
        df.to_csv(PROCESSED / f"{name}.csv", index=False)

    resolved = rules.resolve(subs, reg["children"], ref["sites"], ref["organisations"])
    visits = rules.check_visits(resolved, reg["children"])
    episodes, referrals, missed, current = rules.journeys(visits, reg["children"], ref["sites"])
    month = rules.monthly(visits, episodes, referrals)

    keep = ["submission_id", "child_id", "visit_date", "site_id", "camp", "area", "org_id", "submitted_by", "scan_method",
            "weight_kg", "height_cm", "muac_recorded", "muac_mm", "age_months", "whz", "haz", "waz", "status",
            "status_reason", "entitlement", "next_due", "form_status", "plw_status", "flags", "valid"]
    visits[keep].to_csv(OUTPUTS / "visits_checked.csv", index=False)
    visits[visits["flags"] != ""][keep].to_csv(OUTPUTS / "data_quality_issues.csv", index=False)
    episodes.to_csv(OUTPUTS / "mam_episodes.csv", index=False)
    referrals.to_csv(OUTPUTS / "sam_referrals.csv", index=False)
    missed.to_csv(OUTPUTS / "missed_visits.csv", index=False)
    current.to_csv(OUTPUTS / "children_current.csv", index=False)
    month.to_csv(OUTPUTS / "monthly_site_report.csv", index=False)

    # small samples so the repository shows the shapes without the full raw file
    shutil.copy(RAW / "sites.json", SAMPLE / "sites.json")
    import json
    raw = json.loads((RAW / "odk_submissions.json").read_text())
    (SAMPLE / "odk_submissions_sample.json").write_text(json.dumps({"meta": raw["meta"], "value": raw["value"][:5]}, indent=1))
    reg_raw = json.loads((RAW / "registry.json").read_text())
    (SAMPLE / "registry_sample.json").write_text(json.dumps({"meta": reg_raw["meta"], "value": reg_raw["value"][:3]}, indent=1))

    size = webdata.write(DOCS / "data" / "app.json", reg, ref, visits, referrals, episodes, current)
    summary = {"submissions": len(subs), "valid_visits": int(visits["valid"].sum()),
               "children": int(visits.loc[visits["valid"], "child_id"].nunique()),
               "issues": int((visits["flags"] != "").sum()), "mam_episodes": len(episodes),
               "sam_referrals": len(referrals), "missed_visits": len(missed), "app_json_kb": size // 1024}
    if not quiet:
        print(summary)
    return {"visits": visits, "episodes": episodes, "referrals": referrals, "missed": missed,
            "current": current, "monthly": month, "summary": summary}


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--generate", action="store_true", help="regenerate the fictional raw data first")
    run(ap.parse_args().generate)
