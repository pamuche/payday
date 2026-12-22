# Kontenrahmen (local charts of accounts)

Charts of accounts placed here are loaded by PayDay together with the bundled ones
in `packages/data/charts/`. Everything in this folder except this README is
**git-ignored**: these files can contain account names owned by third parties
(e.g. DATEV for SKR03/SKR04) and are not published in the repository.

## Install SKR04

```bash
docker compose -f compose.dev.yml run --rm dev pnpm data:skr04
```

This downloads the official DATEV SKR04 list (PDF), extracts the accounts and
builds `kontenrahmen/skr04-2026/`: the curated GmbH selection of 400 accounts with
names from the PDF, plus the system roles and Bilanz/GuV positions from
`packages/data/scripts/skr04/` (these are part of the repository).

Without it, PayDay and the tests use only the invented test chart; tests that
need SKR04 are skipped.

## Your own chart

Any folder in the chart format (PLAN 3.1: `manifest.yaml`, `accounts.csv`,
`roles.yaml`, optional `report-map.yaml`) works, e.g. your Steuerberater's chart.
