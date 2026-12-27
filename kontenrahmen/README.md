# Kontenrahmen (local charts of accounts)

Charts of accounts placed here are loaded by PayDay together with the bundled ones
in `packages/data/charts/`. Everything in this folder except this README is
**git-ignored**: these files can contain account names owned by third parties
(e.g. DATEV for SKR03/SKR04) and are not published in the repository.

## Install SKR04

```bash
docker compose -f compose.dev.yml run --rm dev pnpm data:skr04
```

This downloads the official DATEV SKR04 list (PDF), extracts all accounts (about
1,600) and builds `kontenrahmen/skr04-<year>/`, plus the system roles and Bilanz/GuV
positions from `packages/data/scripts/skr04/` (these are part of the repository).
The year comes from the PDF; charts of other years stay installed.

The 400 accounts a GmbH commonly uses are active. The others are inactive: switch them
on in the company's Kontenplan when you need them.

### A newer year (e.g. 2027)

The download above gives the year DATEV currently offers there (2026 in December 2026).
DATEV publishes the next year first in its Hilfe-Center, where the PDF can only be
downloaded in the browser:

1. Open <https://www.datev.de/hilfe/0907818> (Kontenrahmen 2027) and download
   "DATEV-Kontenrahmen SKR04, Art.-Nr. 11175".
2. Save it in this folder, e.g. as `skr04-2027.pdf`, and run

```bash
docker compose -f compose.dev.yml run --rm dev pnpm data:skr04 kontenrahmen/skr04-2027.pdf
```

A company keeps the chart it was created with. A new list does not change it.

Without it, PayDay and the tests use only the invented test chart; tests that
need SKR04 are skipped.

## Your own chart

Any folder in the chart format (PLAN 3.1: `manifest.yaml`, `accounts.csv`,
`roles.yaml`, optional `report-map.yaml`) works, e.g. your Steuerberater's chart.
