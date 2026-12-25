"""Reference data for the fictional nutrition dataset.

Every organisation, site, person, phone number and email here is invented for this portfolio
project. The rules (WHO cut-offs, revisit intervals, referral) follow the real programme design.
"""
from datetime import date

START = date(2021, 1, 3)
END = date(2022, 12, 29)
AS_OF = date(2022, 12, 31)
SEED = 21

# Revisit intervals (days)
REVISIT_NORMAL = 28
REVISIT_MAM = 14
MISSED_AFTER_DAYS = 7          # a visit is "missed" if the child has not come 7 days after the due date
DEFAULTER_MISSED_VISITS = 2    # two missed visits in a row = defaulter

# WHO cut-offs (children 6-59 months; under 6 months: weight-for-length only)
MUAC_SAM = 115                 # mm
MUAC_MAM = 125                 # mm
WHZ_SAM = -3.0
WHZ_MAM = -2.0
MUAC_FROM_MONTHS = 6
MAX_AGE_MONTHS = 59

ENTITLEMENTS = {
    "Normal": "Regular entitlement",
    "MAM": "MAM entitlement",
    "SAM": "Referred to UNICEF care centre",
}

PLW_STATUS = ["Pregnant", "Lactating", "Pregnant and lactating", "Neither"]

# org_id, name, email domain, type
ORGANISATIONS = [
    ("WFP", "World Food Programme", "wfp.example", "WFP"),
    ("CP01", "Brightwater Relief Society", "brightwater.example", "CP"),
    ("CP03", "Bayshore Community Action", "bayshore.example", "CP"),
    ("CP05", "Mothercare Outreach Foundation", "mothercare.example", "CP"),
    ("CP07", "Riverside Health Alliance", "riverside.example", "CP"),
]

AREAS = {
    "Kutupalong": list(range(1, 9)),
    "Balukhali": list(range(9, 17)),
    "Ukhia south": list(range(17, 21)),
    "Teknaf": list(range(21, 33)),
}


def area_of(camp: int) -> str:
    return next(a for a, camps in AREAS.items() if camp in camps)


# site_id, camp, running organisation, children enrolled at the start (approx.)
SITES = [
    ("NS-01", 2, "CP05", 221),
    ("NS-02", 5, "CP05", 195),
    ("NS-03", 8, "CP01", 156),
    ("NS-04", 11, "CP01", 208),
    ("NS-05", 14, "CP05", 169),
    ("NS-06", 18, "CP07", 182),
    ("NS-07", 22, "CP03", 195),
    ("NS-08", 24, "CP07", 169),
    ("NS-09", 26, "CP03", 221),
    ("NS-10", 27, "CP07", 156),
]

# A UNICEF-supported care centre per area (fictional names)
CARE_CENTRES = {
    "Kutupalong": "Kutupalong Child Care Centre",
    "Balukhali": "Balukhali Child Care Centre",
    "Ukhia south": "Ukhia South Child Care Centre",
    "Teknaf": "Teknaf Child Care Centre",
}

# Dashboard accounts (all fictional): email, name, role, scope
USERS = [
    ("admin@wfp.example", "Farhana Islam", "wfp_admin", None),
    ("nutrition@wfp.example", "Rashed Karim", "wfp_programme", None),
    ("teknaf.nutrition@wfp.example", "Tahmina Chowdhury", "wfp_area", "Teknaf"),
    ("focal@brightwater.example", "Jahid Hasan", "cp", "CP01"),
    ("focal@bayshore.example", "Kamal Uddin", "cp", "CP03"),
    ("focal@mothercare.example", "Rokeya Begum", "cp", "CP05"),
    ("focal@riverside.example", "Shirin Akhter", "cp", "CP07"),
]
DEOS_PER_SITE = 2

MALE_NAMES = ["Mohammad", "Abdul", "Nur", "Rashid", "Jamal", "Karim", "Salim", "Hamid", "Yusuf", "Anwar",
              "Rafiq", "Ismail", "Hasan", "Kabir", "Faruk", "Shafiq", "Alam", "Habib", "Jafar", "Mizan"]
FEMALE_NAMES = ["Fatema", "Rahima", "Ayesha", "Nur Begum", "Khadija", "Hasina", "Rokeya", "Jamila", "Amina",
                "Sufia", "Monowara", "Rashida", "Shamima", "Taslima", "Hafsa", "Rabeya", "Salma", "Asma",
                "Momtaz", "Jannat"]
FAMILY_NAMES = ["Ullah", "Hossain", "Alam", "Begum", "Khatun", "Islam", "Ahmed", "Rahman", "Mia", "Akter"]
