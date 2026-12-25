"""Turn the nested JSON exports into flat tables."""
from __future__ import annotations

import json
from pathlib import Path

import pandas as pd

SUBMISSION_COLUMNS = {
    "__id": "submission_id",
    "__system.submitterName": "submitted_by",
    "__system.deviceId": "device_id",
    "__system.submissionDate": "submitted_at",
    "site_id": "site_id",
    "visit_date": "visit_date",
    "child.scan_method": "scan_method",
    "child.child_id": "child_id_typed",
    "child.qr_payload": "qr_payload",
    "measurements.weight_kg": "weight_kg",
    "measurements.height_cm": "height_cm",
    "measurements.muac_mm": "muac_recorded",
    "measurements.measured": "measured",
    "mother.mother_id": "mother_id",
    "mother.phone": "mother_phone",
    "mother.plw_status": "plw_status",
    "form_result.status": "form_status",
    "form_result.entitlement": "form_entitlement",
    "form_result.next_visit": "form_next_visit",
    "start": "form_started",
}


def load(path: Path) -> list:
    return json.loads(Path(path).read_text())["value"]


def submissions(raw: Path) -> pd.DataFrame:
    df = pd.json_normalize(load(raw / "odk_submissions.json"))
    return df.rename(columns=SUBMISSION_COLUMNS)[list(SUBMISSION_COLUMNS.values())]


def registry(raw: Path) -> dict[str, pd.DataFrame]:
    rows = load(raw / "registry.json")
    households = pd.DataFrame([{k: h[k] for k in ("family_case_id", "camp", "block", "site_id", "mother_id")} for h in rows])
    mothers = pd.json_normalize([dict(h["mother"], family_case_id=h["family_case_id"]) for h in rows]).rename(
        columns={"individual_id": "mother_id"})
    children = pd.DataFrame([dict(c, family_case_id=h["family_case_id"], mother_id=h["mother"]["individual_id"],
                                  site_id=h["site_id"], camp=h["camp"]) for h in rows for c in h["children"]]).rename(
        columns={"individual_id": "child_id"})
    return {"households": households, "mothers": mothers, "children": children}


def reference(raw: Path) -> dict[str, pd.DataFrame]:
    return {name: pd.DataFrame(load(raw / f"{name}.json")) for name in ("organisations", "sites", "users")}
