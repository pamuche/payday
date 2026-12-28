# Vermögen GmbH, 2023–2026: expected SuSa and Personenkonten

For the bookings in `tests/fixtures/tenants/demo/companies/vermoegen-gmbh/bookings-<year>.csv`, in cents
(debit positive), each year on its own:

- `susa-<year>.csv`: trial balance of the fiscal year (2023 starts on 1 March).
- `personenkonten-<year>.csv`: Saldenliste of the Debitoren (Sammelkonto Forderungen) and Kreditoren
  (Sammelkonto Lieferantenschulden). Each `total` equals that Sammelkonto in the SuSa (Abstimmung).
- `documents-2024-q1-*.csv`: index of the document export for the first quarter of 2024, once by booking date and
  once by document date. The insurance bill is dated March but booked in May; the receipt has no booking.

The opening column is 0 because there is no year-end closing yet (M4). So that both one year and
"Alle Jahre" show the right open items, every invoice of 2023–2025 is settled within its year. Open at the
end of 2026:

| Personenkonto | Open | Why |
|---|---|---|
| Debitor Mila Petrov | 940,00 | rest of the November rent (620,00 − 300,00) and the December rent (620,00) |
| Kreditor Hausverwaltung Krause | 450,00 | invoice of the 4th quarter |
| Kreditor Heizung Huber | 238,00 | maintenance invoice of 18 December |

The values were calculated outside PayDay, by a separate script that only adds up the CSV rows.

**Status: awaiting review.** Until the owner has checked them they are a cross-check, not a confirmed result.

Never change these values to make a test pass; report the difference instead.
