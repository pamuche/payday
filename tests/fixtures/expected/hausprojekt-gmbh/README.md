# Hausprojekt GmbH, 2023–2026: expected SuSa and loan balances

For the bookings in `tests/fixtures/tenants/demo/companies/hausprojekt-gmbh/bookings-<year>.csv`, in cents:

- `susa-<year>.csv`: trial balance of each year on its own (debit positive), `susa-2023-2026.csv` over all years.
  The opening column is 0 and a single year shows only that year's movements, because there is no year-end closing yet.
- `loans.csv`: what is owed at the end of each year, for the bank loan (3171) and the 20 Direktdarlehen (3571–3590).
- `receivables.csv`: what each tenant owes at the end of each year (Debitor accounts, together the Forderungen on 1200).

Everything is invented. The files come from `tests/fixtures/scripts/hausprojekt_gmbh.py`, which writes the bookings and
then adds up the written CSV rows, without PayDay. Account names of the chart are left out (DATEV names stay out of the
repository). How the amounts are made:

| What | How |
|---|---|
| Rent | 11 tenants; on the 1st of each month two Forderungen (1200) per tenant: the rent (4001–4011) and the Nebenkosten in advance (4021–4031); rent increase in January 2025, higher Nebenkosten in 2024 and 2026 |
| Nebenkosten settlement | on 31 December per tenant: share of the year's Fernwärme, Strom, water, waste, cleaning, Grundsteuer, street cleaning and insurance by living space (672 m²), minus what was asked for in advance. A rest to pay is a Forderung, a credit reduces it; both are paid on 20 March. So the 11 Nebenkosten accounts together equal these costs in every year |
| Rent payments | one sum for rent and Nebenkosten, bank against Forderungen, on the tenant's usual day (1st to 5th); one tenant pays late every May; one December 2024 rent is paid in January 2025; one rent in 2025 comes in two parts; at the end of 2026 one rent is open and one is partly paid |
| Bank loan | 850.000,00 at 3.2 %; monthly instalment 3.683,33 (3.2 % + 2 % first repayment); interest per month = rest × 3.2 % ÷ 12, rounded to the cent |
| Direktdarlehen | 0 to 2 %, interest per year by 30/360, added to the loan on 31 December; 5 lenders get it paid out on 15 January; one adds money (2024), one takes part of it back (2025), one is paid back in full (2026) |
| House | 1.182.000,00 including purchase costs, 25 % land; building 886.500,00, 2 % depreciation per year = 17.730,00 |
| Suppliers | monthly Strom, Fernwärme, cleaning, telephone; water every two months; waste, bank and Grundsteuer per quarter; yearly bills for Strom and Fernwärme (back payment or refund), insurance, annual accounts; repairs |

Simplified: the Nebenkosten asked for in advance are booked as revenue, not as advances received; the settlement takes the
costs booked in the year (the yearly Strom and Fernwärme bills count in the year they arrive, although heating costs have to be
settled for the period of use); all costs are shared by living space, none by consumption; no income taxes; the withholding tax on the lenders' interest is left out.

**Status: awaiting review.** Until the owner has checked them they are a cross-check, not a confirmed result.

Never change these values to make a test pass; report the difference instead.
