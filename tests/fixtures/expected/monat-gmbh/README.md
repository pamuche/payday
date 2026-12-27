# Monat GmbH, January 2026: expected SuSa

- `susa-2026-01.csv`: expected trial balance in cents (debit positive) for the 30 bookings in
  `tests/fixtures/tenants/demo/companies/monat-gmbh/bookings-2026-01.csv`.
- `susa-2026-01-check.xlsx`: the same calculation as spreadsheet formulas (tax per booking with
  `ROUND(gross × rate / (100 + rate); 2)`, SuSa with `SUMIFS`), to check by hand.
- `personenkonten-2026-01.csv`: Saldenliste of the Debitoren and Kreditoren for the same bookings; each
  `total` equals the Sammelkonto (110, 200) in the SuSa.

The values were calculated outside PayDay (integer cents, VAT from gross rounded half up), not
produced by PayDay.

**Status: awaiting review.** The owner checks the totals against their own or their
Steuerberater's figures; until then they are a cross-check, not a confirmed result.

Never change these values to make a test pass; report the difference instead.
