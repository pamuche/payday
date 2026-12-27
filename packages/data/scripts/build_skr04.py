"""Build the SKR04 chart folder from the parsed DATEV SKR04 list.

Usage: python3 -I build_skr04.py skr04-parsed.json <out_dir>
(skr04-parsed.json comes from parse_datev_pdf.py; normally run via install_skr04.sh)

Writes accounts.csv and copies manifest, roles and report map from scripts/skr04/.
The output contains DATEV account names and goes to the git-ignored kontenrahmen/ folder.

The selection is a curated set of accounts a GmbH commonly uses. Account names
come from the DATEV PDF; names the PDF layout splits badly are fixed in NAME_FIXES.
"""
import csv
import os
import shutil
import json
import re
import sys

SELECTION = """
    0135 0140 0143 0150 0200 0215 0240 0280 0400 0420 0440 0500 0520 0540 0560 0620 0640 0650
    0670 0675 0680 0700 0800 0820 0880 0900 0960 1000 1040 1080 1100 1140 1180 1186 1200 1210
    1240 1246 1260 1300 1310 1340 1350 1360 1370 1400 1401 1402 1404 1406 1407 1408 1420 1427 1433
    1434 1435 1450 1460 1500 1510 1600 1610 1700 1800 1810 1820 1890 1900 1940 2900 2910 2920
    2930 2950 2960 2970 2978 3000 3020 3035 3040 3070 3074 3075 3079 3085 3090 3092 3095 3096
    3099 3100 3150 3160 3170 3250 3260 3272 3300 3310 3400 3500 3510 3560 3610 3630 3700 3720
    3725 3730 3740 3760 3770 3790 3800 3801 3802 3804 3806 3807 3809 3820 3830 3832 3835 3837
    3840 3841 3845 3851 3854 3860 3900 4000 4100 4110 4120 4125 4200 4300 4320 4336 4337 4338
    4339 4400 4510 4600 4610 4620 4630 4640 4645 4646 4660 4670 4680 4686 4700 4701 4710 4720
    4730 4731 4736 4741 4750 4760 4800 4810 4815 4820 4830 4835 4840 4841 4843 4845 4849 4855
    4860 4905 4910 4925 4930 4932 4940 4941 4945 4946 4947 4948 4949 4960 4970 4989 5000 5100
    5130 5162 5190 5200 5300 5400 5420 5425 5559 5700 5710 5730 5731 5750 5760 5770 5800 5820
    5840 5880 5900 5906 5908 5909 5920 5923 5925 5960 6000 6010 6020 6024 6027 6030 6035 6036
    6040 6045 6060 6069 6070 6072 6076 6080 6090 6100 6110 6120 6130 6140 6147 6150 6160 6170
    6171 6200 6201 6205 6209 6210 6211 6220 6221 6222 6230 6260 6262 6264 6270 6280 6281 6300
    6303 6305 6310 6315 6316 6320 6325 6330 6335 6340 6345 6350 6390 6400 6405 6420 6430 6436
    6437 6440 6450 6460 6470 6475 6485 6490 6495 6500 6520 6530 6540 6550 6560 6570 6580 6595
    6600 6605 6610 6620 6625 6630 6640 6641 6642 6643 6644 6645 6650 6660 6663 6664 6668 6670
    6673 6674 6700 6710 6740 6760 6770 6780 6800 6805 6810 6815 6820 6821 6825 6827 6830 6835
    6837 6840 6845 6850 6855 6859 6860 6865 6880 6885 6889 6895 6905 6910 6920 6930 6931 6936
    6960 7000 7100 7105 7110 7120 7140 7142 7143 7300 7303 7305 7306 7310 7320 7325 7330 7360
    7362 7600 7603 7604 7607 7608 7609 7610 7630 7641 7643 7650 7675 7678 7680 7685 7690 9000
    9008 9009 9090
""".split()

NAME_FIXES = {
    "0700": "Geleistete Anzahlungen und Anlagen im Bau",
    "0800": "Anteile an verbundenen Unternehmen",
    "1210": "Forderungen aus Lieferungen und Leistungen ohne Kontokorrent",
    "1420": "Forderungen aus Umsatzsteuer-Vorauszahlungen",
    "1600": "Kasse",
    "1700": "Bank (Postbank)",
    "1800": "Bank",
    "1810": "Bank 1",
    "1820": "Bank 2",
    "1890": "Finanzmittelanlagen im Rahmen der kurzfristigen Finanzdisposition (nicht im Finanzmittelfonds enthalten)",
    "2970": "Gewinnvortrag vor Verwendung",
    "3085": "Rückstellungen für Abraum- und Abfallbeseitigung",
    "3160": "Verbindlichkeiten gegenüber Kreditinstituten – Restlaufzeit 1 bis 5 Jahre",
    "3170": "Verbindlichkeiten gegenüber Kreditinstituten – Restlaufzeit größer 5 Jahre",
    "3310": "Verbindlichkeiten aus Lieferungen und Leistungen ohne Kontokorrent",
    "3730": "Verbindlichkeiten aus Lohn- und Kirchensteuer",
    "3740": "Verbindlichkeiten im Rahmen der sozialen Sicherheit",
    "4000": "Umsatzerlöse",
    "4320": "Erlöse aus im anderen EU-Land steuerpflichtigen Lieferungen, im Inland nicht steuerbar",
    "4925": "Erträge aus abgeschriebenen Forderungen",
    "5000": "Aufwendungen für Roh-, Hilfs- und Betriebsstoffe und für bezogene Waren",
    "5960": "Leistungen nach § 13b UStG mit Vorsteuerabzug",
    "6090": "Fahrtkostenerstattung Wohnung/Arbeitsstätte",
    "6171": "Soziale Abgaben für Minijobber",
    "6200": "Abschreibungen auf immaterielle Vermögensgegenstände",
    "6201": "Abschreibungen auf selbst geschaffene immaterielle Vermögensgegenstände",
    "7141": "Zinserträge aus der Abzinsung von auf Rentenverpflichtungen beruhenden Verbindlichkeiten",
}


def clean(name):
    name = name.replace("(Zur freien Verfügung)", "").strip()
    words = name.split()
    for size in range(len(words) // 2, 0, -1):  # "Bank 1 Bank 1" → "Bank 1"
        if words[-size:] == words[-2 * size:-size]:
            words = words[:-size]
            break
    return " ".join(words)


def account_type(n):
    v = int(n)
    if v < 2000:
        return "asset"
    if v < 3000:
        return "equity"
    if v < 4000:
        return "liability"
    if v < 5000 or 7000 <= v < 7300:
        return "revenue"
    if v < 9000:
        return "expense"
    return "closing"


def tax_code(n, name, flags):
    if not ({"AM", "AV"} & set(flags)):
        return ""
    if "Vorsteuer und" in name and "Umsatzsteuer" in name:
        rate = "19" if "19 %" in name else "7" if "7 %" in name else None
        if rate is None or "ohne Vorsteuer" in name:
            return ""
        if "innergemeinschaftlich" in name.lower():
            return "IGE" + rate
        return "RC13b" + rate
    if n == "4125":
        return "IGL"
    if n == "4120":
        return "EXP"
    if n in ("4100", "4110", "4701", "4841"):
        return "STF"
    if n == "4336":
        return "EUSL"
    if n == "4337":
        return "RC13bOUT"
    if n in ("4338", "4339"):
        return "NSTB"
    m = re.search(r"\b(19|7) % (USt|Vorsteuer)", name)
    if m:
        return ("USt" if m.group(2) == "USt" else "VSt") + m.group(1)
    return ""


TEMPLATE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "skr04")


def main(src, out_dir):
    os.makedirs(out_dir, exist_ok=True)
    for name in sorted(os.listdir(TEMPLATE_DIR)):
        shutil.copyfile(os.path.join(TEMPLATE_DIR, name), os.path.join(out_dir, name))
    parsed = {a["number"]: a for a in json.load(open(src, encoding="utf-8"))}
    rows = []
    for n in SELECTION:
        a = parsed[n]
        name = NAME_FIXES.get(n) or clean(a["name"])
        if name.endswith("-") or "  " in name:
            raise SystemExit(f"suspicious name for {n}: {name!r} – add a NAME_FIXES entry")
        code = tax_code(n, name, a["flags"])
        rows.append({
            "number": n,
            "name": name,
            "type": account_type(n),
            "tax_code": code,
            "auto": "true" if code else "",
            "group": "",
            "active": "true",
        })
    with open(f"{out_dir}/accounts.csv", "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]), delimiter=";", lineterminator="\n")
        w.writeheader()
        w.writerows(rows)
    print(len(rows), "accounts written")
    add_subgroups(out_dir, rows)


def add_subgroups(out_dir, rows):
    """Append the Untergruppen (3-digit prefixes) to the local manifest's groups.

    Their names come from the installed DATEV account list, so they stay in the git-ignored
    kontenrahmen/ folder: the name of the group's head account (e.g. 1400 for 140), else of
    its first account. Only prefixes with two or more accounts get a level of their own.
    """
    by = {}
    for r in rows:
        by.setdefault(r["number"][:3], []).append(r)
    path = f"{out_dir}/manifest.yaml"
    text = open(path, encoding="utf-8").read()
    if "# Untergruppen" in text:
        text = text[: text.index("# Untergruppen")]
    lines = ["# Untergruppen (3 digits), generated by build_skr04.py from the installed account list."]
    for prefix in sorted(by):
        accounts = by[prefix]
        if len(accounts) < 2:
            continue
        head = next((a for a in accounts if a["number"] == prefix + "0"), accounts[0])
        name = head["name"].replace('"', "'")
        lines.append(f'  - {{ prefix: "{prefix}", name: {{ de: "{name}" }} }}')
    with open(path, "w", encoding="utf-8") as f:
        f.write(text.rstrip("\n") + "\n" + "\n".join(lines) + "\n")
    print(len(lines) - 1, "Untergruppen written")


if __name__ == "__main__":
    if sys.argv[1] == "--subgroups":
        # Re-generate the Untergruppen of an installed chart: build_skr04.py --subgroups <dir>
        d = sys.argv[2]
        with open(f"{d}/accounts.csv", encoding="utf-8") as f:
            add_subgroups(d, list(csv.DictReader(f, delimiter=";")))
    else:
        main(sys.argv[1], sys.argv[2])
