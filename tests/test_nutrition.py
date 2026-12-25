import json
from datetime import date

import pytest

from nutrition import catalog as C
from nutrition import who
from nutrition.classify import age_months, next_step, status
from nutrition.rules import normalise_id


# ---------------------------------------------------------------- WHO z-scores
def test_z_is_zero_at_the_median():
    l, m, s = who.table("wfa", "F")[365]
    assert who.waz(m, 365, "F") == 0


@pytest.mark.parametrize("z", [-3, -2, 2, 3])
def test_z_matches_the_who_sd_lines(z):
    l, m, s = who.table("wfh", "M")[850]          # boy, 85.0 cm, standing
    weight = who._value_at(z, l, m, s)
    assert who.whz(weight, 85.0, 1000, "M") == pytest.approx(z, abs=0.01)


def test_restricted_method_below_minus_three():
    # beyond -3 SD the distance between SD lines stays fixed (WHO restricted LMS)
    l, m, s = who.table("wfa", "M")[548]
    sd3, sd2 = who._value_at(-3, l, m, s), who._value_at(-2, l, m, s)
    assert who.waz(sd3 - (sd2 - sd3), 548, "M") == pytest.approx(-4, abs=0.01)


def test_length_under_two_height_from_two():
    # the same weight and size give a different table before and after 24 months
    assert who.whz(9.0, 80.0, 700, "F") != who.whz(9.0, 80.0, 760, "F")


def test_out_of_table_returns_none():
    assert who.whz(5.0, 40.0, 30, "M") is None
    assert who.waz(10.0, 2000, "M") is None


# ---------------------------------------------------------------- status rules
@pytest.mark.parametrize("whz,muac,months,expected", [
    (-1.0, 130, 24, "Normal"),
    (-2.5, 130, 24, "MAM"),       # WHZ alone
    (-1.0, 120, 24, "MAM"),       # MUAC alone
    (-3.2, 130, 24, "SAM"),
    (-1.0, 112, 24, "SAM"),
    (-1.0, 112, 4, "Normal"),     # MUAC not used under 6 months
    (None, 120, 24, "MAM"),       # height missing, MUAC still classifies
    (None, None, 24, None),
])
def test_status(whz, muac, months, expected):
    assert status(whz, muac, months) == expected


def test_next_step():
    d = date(2022, 3, 1)
    assert next_step("Normal", d) == (C.ENTITLEMENTS["Normal"], date(2022, 3, 29))
    assert next_step("MAM", d) == (C.ENTITLEMENTS["MAM"], date(2022, 3, 15))
    assert next_step("SAM", d)[1] is None          # with UNICEF, no WFP revisit


def test_age_months():
    assert age_months(date(2020, 1, 31), date(2020, 2, 29)) == 0
    assert age_months(date(2020, 1, 15), date(2022, 1, 15)) == 24


def test_normalise_id():
    assert normalise_id("ind 0001234") == "IND-0001234"
    assert normalise_id("IND-1234") == "IND-0001234"
    assert normalise_id(None) is None


# ---------------------------------------------------------------- full pipeline
@pytest.fixture(scope="module")
def result():
    from nutrition.pipeline import run, RAW
    out = run(generate=True, quiet=True)
    out["planted"] = json.loads((RAW / "_simulator_planted.json").read_text())
    return out


def test_every_planted_issue_is_found(result):
    flagged = set(result["visits"].loc[result["visits"]["flags"] != "", "submission_id"])
    for kind, ids in result["planted"].items():
        assert ids and set(ids) <= flagged, kind


def test_no_false_alarms(result):
    planted = {i for ids in result["planted"].values() for i in ids}
    flagged = set(result["visits"].loc[result["visits"]["flags"] != "", "submission_id"])
    assert flagged == planted


def test_muac_in_cm_is_corrected_not_dropped(result):
    v = result["visits"]
    rows = v[v["submission_id"].isin(result["planted"]["muac_in_cm"])]
    assert rows["valid"].all() and (rows["muac_mm"] > 70).all()


def test_sam_children_get_no_revisit(result):
    v = result["visits"]
    assert v.loc[v["status"] == "SAM", "next_due"].isna().all()


def test_referral_returns_follow_the_referral(result):
    r = result["referrals"].dropna(subset=["returned_on"])
    assert (r["days_away"] > 0).all()


def test_prevalence_is_realistic(result):
    v = result["visits"]
    share = v[v["valid"]]["status"].value_counts(normalize=True)
    assert 0.05 < share["MAM"] < 0.2 and share["SAM"] < 0.02
