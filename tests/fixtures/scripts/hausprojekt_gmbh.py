#!/usr/bin/env python3
"""Writes the fixture company Hausprojekt GmbH (2023-2026, SKR04) and its expected results.

    python3 tests/fixtures/scripts/hausprojekt_gmbh.py

Everything is invented and fixed (no random numbers): running it again gives the same files. The
expected balances are added up from the written CSV rows, without PayDay. Money is in cents.
"""
import calendar
import csv
from collections import defaultdict
from datetime import date
from fractions import Fraction
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "tenants/demo/companies/hausprojekt-gmbh"
EXP = ROOT / "expected/hausprojekt-gmbh"
YEARS = range(2023, 2027)

BANK, CAPITAL, CREDIT, RECEIVABLE = "1800", "2900", "3171", "1200"
LAND, BUILDING, DEPRECIATION = "0236", "0301", "6221"
CREDIT_INTEREST, LOAN_INTEREST = "7325", "7321"


def half_up(x: Fraction) -> int:
    return int(x + Fraction(1, 2))


def euro(c: int) -> str:
    return f"{c // 100:,}".replace(",", ".") + f",{c % 100:02d}"


# key, name, flat, rent, Nebenkosten (euros per month), day of payment, rent increase from January 2025
TENANTS = [
    ("albrecht", "Nora Albrecht", 480, 160, 1, 15), ("bayram", "Deniz Bayram", 520, 170, 2, 15),
    ("castro", "Lucia Castro", 610, 195, 3, 20), ("dietz", "Paul Dietz", 395, 130, 1, 10),
    ("engel", "Rosa Engel", 720, 230, 4, 20), ("fofana", "Amadou Fofana", 540, 175, 3, 15),
    ("greve", "Hanne Greve", 450, 150, 2, 10), ("haddad", "Samir Haddad", 655, 210, 5, 20),
    ("ivanova", "Mila Ivanova", 580, 185, 1, 15), ("jansen", "Okka Jansen", 420, 140, 4, 10),
    ("koller", "Till Koller", 690, 220, 2, 20),
]
# payments that differ: (tenant, year, month) → [(day of payment, euros or None for the rest)]; [] is never paid
UNUSUAL = {
    ("haddad", 2024, 12): [("2025-01-08", None)],  # open at the end of 2024
    ("jansen", 2025, 11): [("2025-11-04", 300), ("2025-12-10", None)],  # in two parts
    ("dietz", 2026, 12): [("2026-12-15", 200)],  # part of it is open at the end of 2026
    ("greve", 2026, 12): [],  # open at the end of 2026
}
# living space in m²: the key for the yearly Nebenkosten settlement
AREA = {"albrecht": 52, "bayram": 58, "castro": 68, "dietz": 44, "engel": 80, "fofana": 60, "greve": 50, "haddad": 73, "ivanova": 64, "jansen": 47, "koller": 76}
NK_INCREASE = {2023: 0, 2024: 20, 2025: 20, 2026: 25}  # euros per month on top, after the heating prices rose

# key, name, interest in percent, deposits, withdrawals, interest paid out in January
LENDERS = [
    ("dk01", "Anke Brandt", "1.00", [("2023-01-02", 30000)], [], False),
    ("dk02", "Bernd Cordes", "0.50", [("2023-01-02", 10000)], [], False),
    ("dk03", "Carla Domin", "1.50", [("2023-01-02", 25000)], [], True),
    ("dk04", "David Ehlers", "0.00", [("2023-01-02", 5000)], [], False),
    ("dk05", "Elif Findik", "1.00", [("2023-01-02", 15000), ("2024-07-01", 5000)], [], False),
    ("dk06", "Frauke Gerdes", "2.00", [("2023-01-02", 50000)], [], True),
    ("dk07", "Gregor Heine", "1.00", [("2023-01-02", 20000)], [("2025-06-30", 8000)], False),
    ("dk08", "Hatice Inan", "1.25", [("2023-01-02", 12500)], [], False),
    ("dk09", "Ingo Jahnke", "1.00", [("2023-01-02", 40000)], [], False),
    ("dk10", "Jule Kramer", "0.75", [("2023-01-02", 8000)], [], False),
    ("dk11", "Karim Lahlou", "1.50", [("2023-01-02", 35000)], [], True),
    ("dk12", "Lena Mohr", "1.00", [("2023-01-02", 22000)], [], False),
    ("dk13", "Matthis Nolte", "1.00", [("2023-01-02", 60000)], [], False),
    ("dk14", "Nele Otten", "0.50", [("2023-03-15", 6000)], [("2026-09-30", None)], False),  # paid back in full
    ("dk15", "Osman Polat", "1.00", [("2023-04-01", 18000)], [], False),
    ("dk16", "Pia Quast", "1.25", [("2023-06-15", 10000)], [], True),
    ("dk17", "Ralf Sander", "1.00", [("2023-09-01", 27500)], [], False),
    ("dk18", "Selma Thies", "1.50", [("2024-02-01", 15000)], [], False),
    ("dk19", "Uwe Voss", "1.00", [("2024-10-15", 9000)], [], False),
    ("dk20", "Wiebke Zander", "2.00", [("2025-05-01", 20000)], [], True),
]

SUPPLIERS = [
    ("strom", "Stadtwerke Strom"), ("waerme", "Fernwärme Nord"), ("wasser", "Wasserwerk"), ("abfall", "Abfallwirtschaft"),
    ("stadt", "Stadtkasse"), ("versicherung", "Hausversicherung VVaG"), ("reinigung", "Treppenhausreinigung Blitz"),
    ("telekom", "Telefon und Internet"), ("steuerberatung", "Steuerberatung Lang"), ("dach", "Dachdeckerei Wolter"),
    ("sanitaer", "Sanitär Petersen"), ("maler", "Malerbetrieb Kuhn"), ("elektro", "Elektro Simon"),
]

rent_acc = {t[0]: str(4001 + i) for i, t in enumerate(TENANTS)}
nk_acc = {t[0]: str(4021 + i) for i, t in enumerate(TENANTS)}
loan_acc = {l[0]: str(3571 + i) for i, l in enumerate(LENDERS)}
COST = {"strom": "6326", "waerme": "6321", "wasser": "6327", "abfall": "6328", "grundsteuer": "6341", "strasse": "6342", "repair": "6336"}

accounts = [
    (LAND, "Grundstück Hausprojekt", "asset"), (BUILDING, "Wohnhaus Hausprojekt", "asset"), (CREDIT, "Bankkredit Hauskauf", "liability"),
    *[(loan_acc[k], f"Direktdarlehen {i + 1:02d} {n}", "liability") for i, (k, n, *_) in enumerate(LENDERS)],
    *[(rent_acc[k], f"Miete Wohnung {i + 1:02d} {n}", "revenue") for i, (k, n, *_) in enumerate(TENANTS)],
    *[(nk_acc[k], f"Nebenkosten Wohnung {i + 1:02d} {n}", "revenue") for i, (k, n, *_) in enumerate(TENANTS)],
    (COST["waerme"], "Fernwärme", "expense"), (COST["strom"], "Allgemeinstrom", "expense"), (COST["wasser"], "Wasser und Abwasser", "expense"),
    (COST["abfall"], "Müllabfuhr", "expense"), (COST["repair"], "Instandhaltung Wohnhaus", "expense"), (COST["grundsteuer"], "Grundsteuer", "expense"),
    (COST["strasse"], "Straßenreinigung", "expense"), (LOAN_INTEREST, "Zinsen Direktdarlehen", "expense"),
]

# date, order within the day, text, [(debit, credit, cents)], partner
bookings: list[tuple[date, int, str, list[tuple[str, str, int]], str]] = []


def book(d: date, text: str, lines: list[tuple[str, str, int]], partner: str = "", order: int = 5) -> None:
    lines = [l for l in lines if l[2]]
    assert all(c > 0 for *_, c in lines)
    if lines:
        bookings.append((d, order, text, lines, partner))


def pay(d: date, text: str, account: str, cents: int, partner: str) -> None:
    """A supplier paid from the bank; a negative amount is a refund."""
    book(d, text, [(account, BANK, cents) if cents > 0 else (BANK, account, -cents)], partner)


def founding() -> None:
    d = date(2023, 1, 2)
    book(d, "Einzahlung Stammkapital", [(BANK, CAPITAL, 25_000_00)], order=0)
    book(d, "Auszahlung Bankkredit Hauskauf", [(BANK, CREDIT, 850_000_00)], "bank", order=2)
    # price 1.100.000 and costs 82.000 (Grunderwerbsteuer, notary, register), land 25 %, building 75 %
    book(d, "Kaufpreis Haus", [(LAND, BANK, 275_000_00), (BUILDING, BANK, 825_000_00)], "verkaeufer", order=3)
    book(d, "Grunderwerbsteuer, Notar und Grundbuch", [(LAND, BANK, 20_500_00), (BUILDING, BANK, 61_500_00)], "notar", order=4)


def rents() -> None:
    for y in YEARS:
        for m in range(1, 13):
            for key, name, rent, nk, day, increase in TENANTS:
                r, n = rent + (increase if y >= 2025 else 0), nk + NK_INCREASE[y]
                # the rent is due on the 1st; the house is bought on 2 January 2023, the first rents come after that
                first = date(y, m, 3 if (y, m) == (2023, 1) else 1)
                book(first, f"Miete {m:02d}/{y} {name}", [(RECEIVABLE, rent_acc[key], r * 100)], key, order=0)
                book(first, f"Nebenkosten {m:02d}/{y} {name}", [(RECEIVABLE, nk_acc[key], n * 100)], key, order=0)
                usual = date(y, m, 28 if (key, m) == ("dietz", 5) else max(day, first.day))  # one late payment a year
                rest = r + n
                for d, euros in UNUSUAL.get((key, y, m), [(usual.isoformat(), None)]):
                    part = rest if euros is None else euros
                    rest -= part
                    text = f"{'Mieteingang' if part == r + n else 'Teilzahlung Miete' if rest else 'Restzahlung Miete'} {m:02d}/{y} {name}"
                    book(date.fromisoformat(d), text, [(BANK, RECEIVABLE, part * 100)], key)


def bank_credit() -> None:
    """Annuity loan: 3.2 % interest, 2 % first repayment, a fixed instalment at the end of each month."""
    rest, rate = 850_000_00, Fraction(32, 1000)
    instalment = half_up(Fraction(rest) * (rate + Fraction(2, 100)) / 12)
    for y in YEARS:
        for m in range(1, 13):
            interest = half_up(rest * rate / 12)
            principal = instalment - interest
            rest -= principal
            d = date(y, m, calendar.monthrange(y, m)[1])
            book(d, f"Kreditrate {m:02d}/{y}: Tilgung und Zins", [(CREDIT, BANK, principal), (CREDIT_INTEREST, BANK, interest)], "bank", order=6)


def days_to_year_end(d: date) -> int:
    """30/360: every month has 30 days, the year ends on 30 December."""
    return (12 - d.month) * 30 + 30 - min(d.day, 30)


def direct_loans() -> None:
    for key, name, percent, deposits, withdrawals, paid_out in LENDERS:
        acc, rate, balance = loan_acc[key], Fraction(percent) / 100, 0
        moves = [(date.fromisoformat(d), e * 100) for d, e in deposits] + [(date.fromisoformat(d), e and -e * 100) for d, e in withdrawals]
        for y in YEARS:
            interest = balance * rate  # on what was there on 1 January, then corrected by each move
            if paid_out and y > 2023 and owed:
                d = date(y, 1, 15)
                book(d, f"Auszahlung Zinsen {y - 1} Direktdarlehen {name}", [(acc, BANK, owed)], key)
                balance -= owed
                interest -= owed * rate  # paid within the days of grace: bears no interest
            for d, cents in sorted(moves):
                if d.year != y:
                    continue
                if cents is None:  # everything, with the interest up to that day
                    interest -= balance * rate * Fraction(days_to_year_end(d), 360)
                    last = half_up(interest)
                    book(d, f"Zinsen {y} Direktdarlehen {name} bis zur Rückzahlung", [(LOAN_INTEREST, acc, last)], key, order=6)
                    book(d, f"Rückzahlung Direktdarlehen {name}", [(acc, BANK, balance + last)], key, order=7)
                    balance, interest = 0, Fraction(0)
                    continue
                interest += cents * rate * Fraction(days_to_year_end(d), 360)
                balance += cents
                if cents > 0:
                    book(d, f"Einzahlung Direktdarlehen {name}", [(BANK, acc, cents)], key, order=1)
                else:
                    book(d, f"Teilrückzahlung Direktdarlehen {name}", [(acc, BANK, -cents)], key)
            owed = half_up(interest)
            book(date(y, 12, 31), f"Zinsen {y} Direktdarlehen {name}", [(LOAN_INTEREST, acc, owed)], key, order=8)
            balance += owed


def suppliers() -> None:
    # monthly payments on account in euros, and what the yearly bill in February adds (or gives back)
    strom = {2023: 118, 2024: 126, 2025: 122, 2026: 124}
    waerme = {2023: 940, 2024: 1120, 2025: 1060, 2026: 1090}
    bill = {2024: (6_412, 186_320), 2025: (-3_875, -41_260), 2026: (2_290, 23_745)}  # cents: Strom, Fernwärme
    for y in YEARS:
        for m in range(1, 13):
            pay(date(y, m, 15), f"Abschlag Strom {m:02d}/{y}", COST["strom"], strom[y] * 100, "strom")
            pay(date(y, m, 15), f"Abschlag Fernwärme {m:02d}/{y}", COST["waerme"], waerme[y] * 100, "waerme")
            pay(date(y, m, 25), f"Treppenhausreinigung {m:02d}/{y}", "6330", 168_00 + (y - 2023) * 6_00, "reinigung")
            pay(date(y, m, 20), f"Telefon und Internet {m:02d}/{y}", "6805", 39_95, "telekom")
            if m % 2 == 0:
                pay(date(y, m, 10), f"Abschlag Wasser und Abwasser {m - 1:02d}-{m:02d}/{y}", COST["wasser"], 486_00 + (y - 2023) * 12_00, "wasser")
            if m % 3 == 0:
                pay(date(y, m, 28), f"Müllabfuhr {m // 3}. Quartal {y}", COST["abfall"], 412_50 + (y - 2023) * 9_30, "abfall")
                pay(date(y, m, 30), f"Kontoführung {m // 3}. Quartal {y}", "6855", 28_50, "bank")
            if m in (2, 5, 8, 11):
                q = (m + 1) // 3
                pay(date(y, m, 15), f"Grundsteuer {q}. Quartal {y}", COST["grundsteuer"], 684_20 if y < 2025 else 731_60, "stadt")
                pay(date(y, m, 15), f"Straßenreinigung {q}. Quartal {y}", COST["strasse"], 96_40, "stadt")
        if y in bill:
            pay(date(y, 2, 20), f"Jahresabrechnung Strom {y - 1}", COST["strom"], bill[y][0], "strom")
            pay(date(y, 2, 22), f"Jahresabrechnung Fernwärme {y - 1}", COST["waerme"], bill[y][1], "waerme")
            pay(date(y, 6, 12), f"Jahresabschluss {y - 1}", "6827", 1_850_00 + (y - 2024) * 75_00, "steuerberatung")
        pay(date(y, 1, 10), f"Gebäudeversicherung {y}", "6400", 3_240_00 + (y - 2023) * 185_00, "versicherung")
    for d, text, cents, who in [
        ("2023-05-22", "Dachsanierung 1. Abschlag", 18_500_00, "dach"), ("2023-07-14", "Dachsanierung Schlussrechnung", 16_240_00, "dach"),
        ("2023-10-09", "Erneuerung Steigleitungen", 9_860_40, "sanitaer"), ("2024-04-18", "Treppenhaus streichen", 5_430_00, "maler"),
        ("2024-11-05", "Reparatur Heizkreispumpe", 1_274_35, "sanitaer"), ("2025-03-12", "Prüfung Elektroanlage", 1_890_00, "elektro"),
        ("2025-09-03", "Fenster Wohnung 05 ausgebessert", 2_615_80, "maler"), ("2026-02-11", "Rohrbruch Wohnung 03", 2_147_65, "sanitaer"),
        ("2026-08-19", "Dachrinne erneuert", 3_320_00, "dach"),
    ]:
        pay(date.fromisoformat(d), text, COST["repair"], cents, who)


# costs the tenants bear; not telephone, bank, annual accounts and repairs
SHARED = [COST[k] for k in ("waerme", "strom", "wasser", "abfall", "grundsteuer", "strasse")] + ["6330", "6400"]


def nebenkosten() -> None:
    """31 December: each tenant's share of the year's costs (by living space) against what was asked for in advance."""
    for y in YEARS:
        movements = [(a, b, c, who) for d, _, _, lines, who in bookings if d.year == y for a, b, c in lines]
        costs = sum(c * ((a in SHARED) - (b in SHARED)) for a, b, c, _ in movements)
        exact = {k: Fraction(costs * m2, sum(AREA.values())) for k, m2 in AREA.items()}
        share = {k: int(x) for k, x in exact.items()}
        # the cents lost by rounding down go to the largest remainders
        for k in sorted(exact, key=lambda k: share[k] - exact[k])[: costs - sum(share.values())]:
            share[k] += 1
        for key, name, *_ in TENANTS:
            advance = sum(c for _, b, c, _ in movements if b == nk_acc[key])
            due = share[key] - advance
            kind = "Nachzahlung" if due > 0 else "Guthaben"
            claim = (RECEIVABLE, nk_acc[key], due) if due > 0 else (nk_acc[key], RECEIVABLE, -due)
            book(date(y, 12, 31), f"Nebenkostenabrechnung {y} {name}: {kind}", [claim], key, order=10)
            if y + 1 in YEARS:
                paid = (BANK, RECEIVABLE, due) if due > 0 else (RECEIVABLE, BANK, -due)
                book(date(y + 1, 3, 20), f"{kind} Nebenkosten {y} {name}", [paid], key)
        print(y, "Nebenkosten", costs / 100, "settled", sum(share.values()) / 100)


def depreciation() -> None:
    cost = 825_000_00 + 61_500_00
    for y in YEARS:
        book(date(y, 12, 31), f"Abschreibung Wohnhaus {y} (2 %)", [(DEPRECIATION, BUILDING, half_up(Fraction(cost * 2, 100)))], order=9)


def write(path: Path, header: str, rows) -> None:
    path.write_text("\n".join([header, *(";".join(map(str, r)) for r in rows)]) + "\n", encoding="utf-8")


def read_rows(years) -> list[tuple[str, str, int]]:
    out = []
    for y in years:
        with (OUT / f"bookings-{y}.csv").open(encoding="utf-8") as f:
            for r in csv.DictReader(f, delimiter=";"):
                assert r["date"].startswith(str(y))
                out.append((r["debit"], r["credit"], int(r["gross"].replace(".", "").replace(",", ""))))
    return out


def susa(years) -> list[tuple]:
    debit, credit = defaultdict(int), defaultdict(int)
    for d, c, cents in read_rows(years):
        debit[d] += cents
        credit[c] += cents
    rows = [(a, "", 0, debit[a], credit[a], debit[a] - credit[a]) for a in sorted(set(debit) | set(credit))]
    total = [sum(r[i] for r in rows) for i in (3, 4, 5)]
    assert total[0] == total[1] and total[2] == 0
    return [*rows, ("total", "", 0, *total)]


def receivables() -> list[tuple]:
    """What each tenant owes at the end of each year. Debitor numbers follow the order of the first posting."""
    owed: dict[str, dict[int, int]] = {}
    for y in YEARS:
        with (OUT / f"bookings-{y}.csv").open(encoding="utf-8") as f:
            for r in csv.DictReader(f, delimiter=";"):
                cents = int(r["gross"].replace(".", "").replace(",", ""))
                sign = (r["debit"] == RECEIVABLE) - (r["credit"] == RECEIVABLE)
                if sign:
                    of = owed.setdefault(r["partner"], dict.fromkeys(YEARS, 0))
                    for later in range(y, YEARS.stop):
                        of[later] += sign * cents
    names = {t[0]: t[1] for t in TENANTS}
    rows = [(10000 + i, names[k], *v.values()) for i, (k, v) in enumerate(owed.items())]
    return [*rows, ("total", "", *(sum(r[i] for r in rows) for i in range(2, 2 + len(YEARS))))]


def main() -> None:
    for part in (founding, rents, bank_credit, direct_loans, suppliers, nebenkosten, depreciation):
        part()
    bookings.sort(key=lambda b: (b[0], b[1]))
    cash, low = 0, None
    for d, _, _, lines, _ in bookings:
        cash += sum(c if a == BANK else -c if b == BANK else 0 for a, b, c in lines)
        low = min((cash, d), low or (cash, d))
    assert low[0] >= 0, f"bank account overdrawn: {low}"

    write(OUT / "accounts.csv", "number;name;type", accounts)
    write(OUT / "partners.csv", "key;name;roles;iban", [
        *[(k, n, "tenant", "") for k, n, *_ in TENANTS], *[(k, n, "lender", "") for k, n, *_ in LENDERS], *[(k, n, "supplier", "") for k, n in SUPPLIERS],
        ("bank", "Hausbank", "other", ""), ("verkaeufer", "Erbengemeinschaft Lindner", "other", ""), ("notar", "Notariat Seidel", "supplier", ""),
    ])
    for y in YEARS:
        rows = []
        for nr, (d, _, text, lines, partner) in enumerate((b for b in bookings if b[0].year == y), 1):
            rows += [(nr, d, text, a, b, euro(c), "", partner) for a, b, c in lines]
        write(OUT / f"bookings-{y}.csv", "nr;date;text;debit;credit;gross;tax_code;partner", rows)
        write(EXP / f"susa-{y}.csv", "account;name;opening;debit;credit;closing", susa([y]))
        print(y, "bookings", rows[-1][0], "result", -sum(r[5] for r in susa([y])[:-1] if r[0][0] in "4567") / 100)
    write(EXP / "susa-2023-2026.csv", "account;name;opening;debit;credit;closing", susa(YEARS))
    loans = [CREDIT, *loan_acc.values()]
    at_end = {y: {r[0]: -r[5] for r in susa(range(2023, y + 1))} for y in YEARS}
    write(EXP / "loans.csv", "account;" + ";".join(map(str, YEARS)), [(a, *(at_end[y].get(a, 0) for y in YEARS)) for a in loans])
    write(EXP / "receivables.csv", "number;partner;" + ";".join(map(str, YEARS)), receivables())
    print("lowest bank balance", low[0] / 100, low[1], "at the end", cash / 100)


main()
