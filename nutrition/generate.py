"""Generate a fictional nutrition dataset in the shape ODK Collect and a registry export produce.

What it simulates, January 2021 to December 2022 (sites closed on Fridays):
- a registry of households: mother (contact point, with phone number) and children under five,
  with the data a beneficiary QR code carries (name, individual ID, family case ID, sex, date of birth);
- 10 nutrition sites run by 4 partner organisations;
- each visit: weight, length/height and MUAC, then the form's own result (status, entitlement,
  next visit) worked out on the device with the WHO tables;
- revisits every 28 days (normal) or 14 days (MAM), missed visits, families who stop coming,
  SAM referrals to UNICEF care centres and children who come back months later, babies born
  during the period, and children who turn five and leave.

Realistic mistakes are planted (see PLANTED below) so the pipeline's checks have something to find.
"""
from __future__ import annotations

import json
import math
import random
import uuid
from datetime import date, datetime, timedelta
from pathlib import Path

from . import catalog as C
from . import who
from .classify import age_days, age_months, next_step, status

PLANTED = {"muac_in_cm": 25, "height_too_low": 20, "weight_typo": 15, "duplicate": 30,
           "unknown_id": 20, "status_override": 15}


def open_day(d: date) -> date:
    return d + timedelta(days=1) if d.weekday() == 4 else d


class Simulator:
    def __init__(self, seed: int = C.SEED):
        self.r = random.Random(seed)
        self.households, self.children, self.mothers = [], {}, {}
        self.visits = []          # true visits: dict with truth values
        self.submissions = []
        self.planted = {k: [] for k in PLANTED}
        self.deos = {}

    def uid(self) -> str:
        return str(uuid.UUID(int=self.r.getrandbits(128), version=4))

    # ------------------------------------------------------------------ registry
    def build_registry(self):
        r, n_fam, n_ind = self.r, 0, 0
        for site_id, camp, org, n_children in C.SITES:
            made = 0
            while made < n_children:
                n_fam += 1
                fam = f"FAM-{n_fam:06d}"
                fam_name = r.choice(C.FAMILY_NAMES)
                n_ind += 1
                mother_age = r.randint(18, 40)
                mdob = date(2021 - mother_age, r.randint(1, 12), r.randint(1, 28))
                mother = {"individual_id": f"IND-{n_ind:07d}", "name": f"{r.choice(C.FEMALE_NAMES)} {r.choice(C.FAMILY_NAMES)}",
                          "date_of_birth": mdob.isoformat(), "phone": f"+880 1{r.choice('3456789')}{r.randint(10, 99)} {r.randint(100000, 999999)}",
                          "family_case_id": fam}
                self.mothers[mother["individual_id"]] = mother
                kids, last_dob = [], None
                k = r.choices([1, 2, 3], [0.55, 0.35, 0.10])[0]
                for j in range(k):
                    if last_dob is None:
                        dob = START_DOB_MIN + timedelta(days=r.randint(0, (C.START - START_DOB_MIN).days - 20))
                    else:
                        dob = last_dob + timedelta(days=r.randint(420, 900))
                    last_dob = dob
                    kids.append(dob)
                # some mothers have a baby during the period
                if r.random() < 0.28:
                    nb = C.START + timedelta(days=r.randint(20, (C.END - C.START).days - 60))
                    if last_dob is None or (nb - last_dob).days > 420:
                        kids.append(nb)
                for dob in kids:
                    if dob > C.END - timedelta(days=45):
                        continue
                    n_ind += 1
                    sex = r.choice("MF")
                    first = r.choice(C.MALE_NAMES if sex == "M" else C.FEMALE_NAMES)
                    child = {"individual_id": f"IND-{n_ind:07d}", "name": f"{first} {fam_name}", "sex": sex,
                             "date_of_birth": dob.isoformat(), "family_case_id": fam, "mother_id": mother["individual_id"],
                             "site_id": site_id, "camp": camp}
                    self.children[child["individual_id"]] = child
                    if age_months(dob, C.START) <= C.MAX_AGE_MONTHS:
                        made += 1
                self.households.append({"family_case_id": fam, "camp": camp, "block": f"{camp}-{r.choice('ABCDEFG')}{r.randint(1, 12)}",
                                        "site_id": site_id, "mother_id": mother["individual_id"]})

    def plw_status(self, mother_id: str, on: date) -> str:
        dobs = [date.fromisoformat(c["date_of_birth"]) for c in self.children.values() if c["mother_id"] == mother_id]
        pregnant = any(0 < (d - on).days <= 270 for d in dobs)
        lactating = any(0 <= (on - d).days < 730 for d in dobs)
        return {(True, True): "Pregnant and lactating", (True, False): "Pregnant",
                (False, True): "Lactating", (False, False): "Neither"}[(pregnant, lactating)]

    # ------------------------------------------------------------------ visits
    def deo(self, site_id: str):
        if site_id not in self.deos:
            org = next(s[2] for s in C.SITES if s[0] == site_id)
            dom = next(o[2] for o in C.ORGANISATIONS if o[0] == org)
            self.deos[site_id] = [(f"deo.{site_id.lower().replace('-', '')}.{k}@{dom}", f"collect:{self.r.getrandbits(40):010x}")
                                  for k in range(1, C.DEOS_PER_SITE + 1)]
        return self.r.choice(self.deos[site_id])

    def measure(self, child, on: date, haz_t: float, whz_t: float):
        r, sex = self.r, child["sex"]
        dob = date.fromisoformat(child["date_of_birth"])
        d = age_days(dob, on)
        h = who.height_at(haz_t, d, sex)
        lo, hi = (45.0, 110.0) if d < who.LYING_UNTIL_DAYS else (65.0, 120.0)
        h = min(max(h, lo), hi)
        h = round(h + r.gauss(0, 0.3), 1)
        w = who.weight_at(whz_t, h, d, sex)
        w = round(w + r.gauss(0, 0.05), 1)
        months = age_months(dob, on)
        muac = None
        if months >= 3:
            muac = round(141 + 0.38 * max(months - 6, 0) + 9.5 * whz_t + r.gauss(0, 3.2))
        return w, h, muac

    def simulate_child(self, child):
        r = self.r
        dob = date.fromisoformat(child["date_of_birth"])
        join = C.START + timedelta(days=r.randint(0, 27))
        if r.random() < 0.3:      # found later through community screening, or newly arrived
            join = C.START + timedelta(days=r.randint(28, (C.END - C.START).days - 30))
        first = open_day(max(join, dob + timedelta(days=r.randint(28, 60))))
        if first > C.END:
            return
        base_whz = r.gauss(-1.7, 0.5) if r.random() < 0.18 else r.gauss(-0.6, 0.65)
        haz_t = r.gauss(-1.4, 0.9)
        whz_t = base_whz + r.gauss(0, 0.4)
        frailty = r.random()        # some families find it harder to come back
        due, on, last_status, missed = first, first, None, 0
        while on <= C.END:
            months = age_months(dob, on)
            if months > C.MAX_AGE_MONTHS:
                break
            w, h, muac = self.measure(child, on, haz_t, whz_t)
            d = age_days(dob, on)
            whz_v = who.whz(w, h, d, child["sex"])
            st = status(whz_v, muac, months)
            ent, nxt = next_step(st, on)
            self.visits.append({"child_id": child["individual_id"], "date": on, "weight_kg": w, "height_cm": h,
                                "muac_mm": muac, "status": st, "entitlement": ent, "next_visit": nxt})
            last_status, missed = st, 0
            if st == "SAM":
                # with UNICEF until health improves; some come back months later
                if r.random() < 0.62:
                    away = r.randint(60, 240)
                    on = open_day(on + timedelta(days=away))
                    whz_t = r.gauss(-1.5, 0.45)
                    haz_t += r.gauss(-0.05, 0.08)
                    continue
                break
            # step to the next visit
            gap = (nxt - on).days
            season = -0.12 if on.month in (6, 7, 8, 9) else 0.03
            treat = 0.17 if st == "MAM" else 0.0
            for _ in range(max(1, gap // 14)):
                whz_t += -0.18 * (whz_t - base_whz) + season / 2 + treat + r.gauss(0, 0.26)
                if r.random() < 0.035:      # an illness episode (diarrhoea, fever)
                    whz_t -= r.uniform(0.6, 1.5)
            haz_t += r.gauss(0, 0.04)
            due = nxt
            # does the family come?
            p_show = (0.93 if last_status == "Normal" else 0.88) - 0.18 * frailty
            while True:
                if r.random() < p_show:
                    delay = r.choices([0, 1, 2, 3, 5, 6], [0.62, 0.14, 0.09, 0.07, 0.05, 0.03])[0]
                    on = open_day(due + timedelta(days=delay))
                    break
                missed += 1
                if missed >= 2 and r.random() < 0.15 + 0.3 * frailty:
                    return              # stopped coming (defaulter)
                due = due + timedelta(days=C.REVISIT_MAM if last_status == "MAM" else C.REVISIT_NORMAL)
                whz_t += -0.18 * (whz_t - base_whz) + r.gauss(0, 0.3)
                if due > C.END:
                    return

    # ------------------------------------------------------------------ ODK submissions
    def form_result(self, child, on, w, h, muac):
        dob = date.fromisoformat(child["date_of_birth"])
        whz_v = who.whz(w, h, age_days(dob, on), child["sex"])
        st = status(whz_v, muac, age_months(dob, on))
        ent, nxt = next_step(st, on)
        return {"status": st, "entitlement": ent, "next_visit": nxt.isoformat() if nxt else None}

    def submission(self, v, *, typed_id=None, muac=None, height=None, weight=None, override=None, minute=None):
        r = self.r
        child = self.children[v["child_id"]]
        mother = self.mothers[child["mother_id"]]
        email, device = self.deo(child["site_id"])
        on = v["date"]
        w = weight if weight is not None else v["weight_kg"]
        h = height if height is not None else v["height_cm"]
        m = muac if muac is not None else v["muac_mm"]
        method = "typed" if typed_id else r.choices(["qr", "typed"], [0.86, 0.14])[0]
        cid = typed_id or child["individual_id"]
        qr = None
        if method == "qr":
            qr = json.dumps({"name": child["name"], "individual_id": cid, "family_case_id": child["family_case_id"],
                             "gender": child["sex"], "date_of_birth": child["date_of_birth"]})
        res = self.form_result(child, on, w, h, m)
        if override:
            res["status"] = override
            res["entitlement"], nxt = next_step(override, on)
            res["next_visit"] = nxt.isoformat() if nxt else None
        minute = minute if minute is not None else r.randint(0, 7 * 60)
        ts = datetime(on.year, on.month, on.day, 8, 30) + timedelta(minutes=minute)
        iid = self.uid()
        return {
            "__id": f"uuid:{iid}",
            "__system": {"submitterName": email, "deviceId": device,
                         "submissionDate": (ts + timedelta(minutes=r.randint(2, 240))).isoformat() + "Z", "reviewState": None},
            "meta": {"instanceID": f"uuid:{iid}"},
            "site_id": child["site_id"],
            "visit_date": on.isoformat(),
            "child": {"scan_method": method, "child_id": cid, "qr_payload": qr},
            "measurements": {"weight_kg": w, "height_cm": h, "muac_mm": m,
                             "measured": "lying" if age_days(date.fromisoformat(child["date_of_birth"]), on) < who.LYING_UNTIL_DAYS else "standing"},
            "mother": {"mother_id": mother["individual_id"], "phone": mother["phone"],
                       "plw_status": self.plw_status(mother["individual_id"], on)},
            "form_result": res,
            "start": ts.isoformat(),
        }

    def build_submissions(self):
        r = self.r
        idx = list(range(len(self.visits)))
        r.shuffle(idx)
        picks, used = {}, set()
        has_recent_prev, last = set(), {}
        for i, v in enumerate(self.visits):
            p = last.get(v["child_id"])
            if p is not None and (v["date"] - p).days <= 60:
                has_recent_prev.add(i)
            last[v["child_id"]] = v["date"]
        for kind, n in PLANTED.items():
            chosen = []
            for i in idx:
                if i in used:
                    continue
                v = self.visits[i]
                if kind == "muac_in_cm" and (v["muac_mm"] is None or v["status"] != "Normal"):
                    continue
                if kind in ("height_too_low", "weight_typo") and v["status"] != "Normal":
                    continue
                if kind == "height_too_low" and i not in has_recent_prev:
                    continue
                if kind == "weight_typo" and v["weight_kg"] >= 10:
                    continue
                chosen.append(i); used.add(i)
                if len(chosen) == n:
                    break
            picks[kind] = set(chosen)
        all_ids = {c for c in self.children} | set(self.mothers)
        for i, v in enumerate(self.visits):
            kw = {}
            if i in picks["muac_in_cm"]:
                kw["muac"] = round(v["muac_mm"] / 10, 1)
            elif i in picks["height_too_low"]:
                kw["height"] = round(v["height_cm"] - r.uniform(5, 9), 1)
            elif i in picks["weight_typo"]:
                kw["weight"] = round(v["weight_kg"] + 10, 1)
            elif i in picks["unknown_id"]:
                cid = v["child_id"]
                for _ in range(20):
                    pos = r.randint(5, len(cid) - 1)
                    t = cid[:pos] + str((int(cid[pos]) + r.randint(1, 9)) % 10) + cid[pos + 1:]
                    if t not in all_ids:
                        kw["typed_id"] = t
                        break
            elif i in picks["status_override"]:
                kw["override"] = {"Normal": "MAM", "MAM": "Normal", "SAM": "MAM"}[v["status"] or "Normal"]
            sub = self.submission(v, **kw)
            self.submissions.append(sub)
            for kind in ("muac_in_cm", "height_too_low", "weight_typo", "unknown_id", "status_override"):
                if i in picks[kind]:
                    self.planted[kind].append(sub["__id"])
            if i in picks["duplicate"]:
                dup = self.submission(v, minute=int(sub["start"][14:16]) + 400)
                self.submissions.append(dup)
                self.planted["duplicate"].append(dup["__id"])
        self.submissions.sort(key=lambda s: s["start"])

    # ------------------------------------------------------------------ run / export
    def run(self):
        self.build_registry()
        for child in self.children.values():
            self.simulate_child(child)
        self.build_submissions()
        return self

    def export(self, out: Path):
        out.mkdir(parents=True, exist_ok=True)
        registry = []
        for h in self.households:
            m = self.mothers[h["mother_id"]]
            kids = [c for c in self.children.values() if c["family_case_id"] == h["family_case_id"]]
            registry.append({**h, "mother": {k: m[k] for k in ("individual_id", "name", "date_of_birth", "phone")},
                             "children": [{k: c[k] for k in ("individual_id", "name", "sex", "date_of_birth")} for c in kids]})
        users = [{"email": e, "name": n, "role": r_, "scope": s} for e, n, r_, s in C.USERS]
        for site_id, _, org, _ in C.SITES:
            self.deo(site_id)
            for k, (email, device) in enumerate(self.deos[site_id]):
                users.append({"email": email, "name": f"Data entry operator {k + 1}, {site_id}", "role": "data_entry",
                              "scope": org, "site_id": site_id, "device_id": device})
        files = {
            "organisations.json": [{"org_id": a, "name": b, "email_domain": c, "type": t} for a, b, c, t in C.ORGANISATIONS],
            "sites.json": [{"site_id": s, "camp": c, "area": C.area_of(c), "org_id": o,
                            "care_centre": C.CARE_CENTRES[C.area_of(c)]} for s, c, o, _ in C.SITES],
            "registry.json": registry,
            "users.json": users,
        }
        for name, data in files.items():
            (out / name).write_text(json.dumps({"meta": {"source": "Nutrition Tracker (fictional data)", "seed": C.SEED},
                                                "value": data}, indent=1))
        (out / "odk_submissions.json").write_text(json.dumps({"meta": {"source": "Nutrition Tracker (fictional data)", "form": "nutrition_visit_v3"},
                                                              "value": self.submissions}))
        (out / "_simulator_planted.json").write_text(json.dumps(self.planted, indent=1))
        return {k: len(v) for k, v in files.items()} | {"odk_submissions.json": len(self.submissions)}


START_DOB_MIN = date(2016, 2, 1)


if __name__ == "__main__":
    import sys
    out = Path(sys.argv[1] if len(sys.argv) > 1 else "data/raw")
    print(Simulator().run().export(out))
