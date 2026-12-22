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

You only need **Docker** and **git**. Everything else runs in containers.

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

Without it, only the invented test chart is available and the SKR04 tests are skipped. See [kontenrahmen/README.md](kontenrahmen/README.md).

## Run the checks

```bash
# shorthand used below
alias pd='docker compose -f compose.dev.yml run --rm dev'

pd pnpm test        # unit, property and database tests (SQLite + Postgres)
pd pnpm lint        # incl. the money and import guards
pd pnpm typecheck
docker compose -f compose.dev.yml --profile e2e run --rm e2e   # browser tests (own server + fresh SQLite, dev data untouched)
```

After changing dependencies: `pd pnpm install`.

## Web version (production-like)

```bash
cp .env.example .env      # set real passwords first
docker compose up -d --build
```

Opens at <https://localhost> (Caddy, local certificate). Hardening, logins and backups follow in M6.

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
