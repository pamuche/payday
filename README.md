# PayDay

Open-source bookkeeping (doppelte Buchführung) for a German GmbH, with the comfort of a
personal finance app: bank imports, rules, documents and overview widgets.
Runs in the browser (web version) and later as a desktop app on Linux, Windows and macOS.

> Status: early development (milestone M0). Not ready for real books yet.

- Plan and feature list: [docs/PLAN.md](docs/PLAN.md)
- How we work (with Claude Code): [docs/WORKFLOW.md](docs/WORKFLOW.md)
- Rules for coding agents: [CLAUDE.md](CLAUDE.md)
- Which tests exist and how to run them: [docs/TESTS.md](docs/TESTS.md)

## Start the app locally

You only need **Docker**, **git** and **make**. Everything else runs in containers.
`make` lists all commands; each one is a short `docker compose -f compose.dev.yml …` call (see the [Makefile](Makefile)).

```bash
make up          # the app: UI http://localhost:5173, API :3000
make fixtures    # load the fixture companies (tests/fixtures) into the dev database
make check       # typecheck + lint + tests, before every commit
make e2e         # browser tests on their own fresh database
```

The same without make:

```bash
docker compose -f compose.dev.yml up
```

Then open <http://localhost:5173>. The API runs at <http://localhost:3000>.
Code changes reload automatically. Stop with `Ctrl+C`.

Optional services (Nextcloud on :8080, Mailpit on :8025):

```bash
docker compose -f compose.dev.yml --profile full up
```

## Install the SKR04 chart of accounts

The SKR04 account names belong to DATEV, so they are not in the repository. Install them once into the git-ignored `kontenrahmen/` folder:

```bash
docker compose -f compose.dev.yml run --rm dev pnpm data:skr04
```

Or `make skr04`. Without it, only the invented test chart is available and the SKR04 tests are skipped. See [kontenrahmen/README.md](kontenrahmen/README.md).

## Run the checks

```bash
# shorthand used below
alias pd='docker compose -f compose.dev.yml run --rm dev'

pd pnpm test        # unit, property and database tests (SQLite + Postgres)
pd pnpm lint        # incl. the money and import guards
pd pnpm typecheck
docker compose -f compose.dev.yml --profile e2e run --rm e2e   # browser tests (own server + fresh SQLite, dev data untouched)
```

After changing dependencies: `pd pnpm install` (or `make install`).

## Fixture companies in the local app

```bash
make fixtures                   # all fixture companies of tests/fixtures/tenants/demo
make fixtures NAME=monat-gmbh   # one company (several: NAME="monat-gmbh sandbox-gmbh")
make fixtures NAME=vermoegen-gmbh NEW=1   # load it again as "Vermögen GmbH (2)", e.g. after the fixture changed
make fixtures-reset             # delete ALL data of the dev database, then load all fixture companies again
```

Fixture companies: `monat-gmbh` (one January with VAT, test chart), `vermoegen-gmbh` (2023–2026 without VAT, relaxed GoBD mode, short first year; tenants as Debitoren, suppliers as Kreditoren, with open items at the end of 2026), `sandbox-gmbh`, and on SKR04 `muster-gmbh`, `hausprojekt-gmbh` (a house 2023–2026: 11 tenants with an account each for rent and Nebenkosten that holds the monthly claims and payments, a yearly Nebenkosten settlement, bank loan with Zins and Tilgung, 20 Direktdarlehen with yearly interest, utilities), `monat-gmbh-skr04` and `vermoegen-gmbh-skr04` (the same bookings as Monat and Vermögen GmbH on SKR04 2027).

Each company is created from its `company.yaml`, and its `bookings-*.csv` are posted through the normal API (gapless numbers, hash chain, all checks). A company that already exists is left unchanged (unless `NEW=1`); one whose chart isn't installed (SKR04) is skipped with a note. The command only writes to the dev database of `compose.dev.yml`.

`make fixtures-reset` also deletes what you entered or uploaded yourself, including the archived documents. It lists the companies and asks before it deletes; there is no undo. Your own files in `PAYDAY_FILES` stay. It works while the app is running; reload the page afterwards.

## Web version (production-like)

```bash
cp .env.example .env      # set real passwords first
docker compose up -d --build
```

Opens at <https://localhost> (Caddy, local certificate). Documents (Belege) are files in the volume `documents`, not in the database: back up both. To link files or watch a folder, set `PAYDAY_FILES` in `.env` to a folder on this machine (default `./files`, mounted read-only); linked files are not in the volume, so back up that folder too. Hardening, logins and backups follow in M6.

## Project layout

```
packages/core    pure bookkeeping logic (Money, ids, later ledger) – no I/O
packages/db      SQL migrations (Postgres + SQLite), tenant-scoped repositories
packages/server  Fastify API
packages/ui      React web interface (German/English)
modules/         switchable feature modules (later)
tests/           end-to-end tests, lint guards, fixtures
```

## Licence

[AGPL-3.0](LICENSE)

## Troubleshooting

**"Failed to resolve import …" or "Cannot find module" after switching branches**
The dev containers kept running while files changed underneath them. Stop them before switching branches, and if it already happened, reinstall cleanly:

```bash
docker compose -f compose.dev.yml down
rm -rf node_modules packages/*/node_modules
docker compose -f compose.dev.yml up      # reinstalls automatically
```
