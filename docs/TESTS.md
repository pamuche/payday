# Test documentation

Which tests exist, what they protect and how to run them. Update this file whenever a test file is added or its purpose changes (rule in [CLAUDE.md](../CLAUDE.md)).

Status: end of M0 — **110 automated tests + 3 browser tests**, all passing.

## How to run

All commands run in Docker (see [README](../README.md)).

| What | Command |
|---|---|
| All unit, property and database tests | `docker compose -f compose.dev.yml run --rm dev pnpm test` |
| One file or folder | `… dev pnpm vitest run packages/core` |
| List every test by name | `… dev pnpm test:list` |
| Lint (incl. money and import guards) | `… dev pnpm lint` |
| Typecheck | `… dev pnpm typecheck` |
| Browser tests (app must be running) | `docker compose -f compose.dev.yml --profile e2e run --rm e2e` |

**Postgres tests:** the database tests run on SQLite always and additionally on Postgres when `DATABASE_URL` is set. That's automatic in the `dev` container and in CI. Each run creates a fresh temporary database and drops it afterwards.

**On GitHub (CI):** every push and pull request runs lint, typecheck, all tests on Postgres, the browser tests and a smoke test of the production image ([.github/workflows/ci.yml](../.github/workflows/ci.yml)).

## Test types

| Type | Tool | Meaning |
|---|---|---|
| Unit | Vitest | fixed examples with known results |
| Reference table | Vitest | expected values **calculated by hand**, never by PayDay itself |
| Property | fast-check | rules that must hold for any input; checked with thousands of random cases |
| Database | Vitest + SQLite/Postgres | the same tests on both databases |
| Lint guard | ESLint API | files that break a rule must fail lint, correct ones must pass |
| Browser (E2E) | Playwright | clicks through the running app in Chromium |

## Test files

### Bookkeeping core — `packages/core/test/`

**[money.test.ts](../packages/core/test/money.test.ts)** — the Money type (amounts in whole cents)

| Group | What it protects |
|---|---|
| divRound | each rounding mode (kaufmännisch, half-even, up, down) incl. negative numbers; division by zero is refused |
| Money parse/format | German (`1.234,56`) and English (`1,234.56`) input and output; invalid input such as `1,234` or `0,001` is refused; format → parse gives the same amount (property, 10,000 cases) |
| Money arithmetic | add/subtract exact and reversible (property, 10,000 cases); `0,10 + 0,20 = 0,30` exactly; sum, negate, compare |
| Rate | `19 %` → 19/100, `16.5 %` → 33/200; invalid rates refused |
| VAT reference table | hand-calculated gross → net + VAT for 19 % and 7 % (e.g. 9,99 € → 8,39 + 1,60) and VAT on net amounts; net + VAT always equals gross and is within half a cent of the exact value (property, 10,000 cases) |
| allocate | splitting an amount (e.g. 100,00 € in thirds → 33,34 / 33,33 / 33,33) never loses or adds a cent (property, 10,000 cases); invalid weights refused |

Also checked at compile time: passing a decimal number instead of whole cents does not compile.

**[ids.test.ts](../packages/core/test/ids.test.ts)** — UUIDv7 ids (needed for the later sync, PLAN 3.12)

| Test | What it protects |
|---|---|
| version and variant | every id is a valid UUIDv7 (property) |
| sorted by time | later ids sort after earlier ones (property) |
| known value | exact output for a fixed input |
| two devices | 100,000 ids from two devices in the same millisecond never collide |
| bad input | too few random bytes or invalid time are refused |

### Database — `packages/db/test/`

**[repo.test.ts](../packages/db/test/repo.test.ts)** — runs once on SQLite and once on Postgres

| Test | What it protects |
|---|---|
| migrations are idempotent | running migrations twice changes nothing |
| companies get UUIDv7 ids | ids, version 1 and the device are stored |
| tenant B never sees tenant A | companies, audit log and change log are isolated per tenant |
| tenant B cannot rename tenant A's company | no cross-tenant changes |
| user limited to company 1 | does not see or change company 2 of the same tenant |
| optimistic locking | every change raises the version; a change based on an old version is refused |
| change log | every insert/update is recorded in order (for the later sync) |
| audit log | changes are recorded with their data |
| append-only | update/delete on audit log and change log is refused |

Postgres only, testing row-level security directly in SQL (without the app's own filters):

| Test | What it protects |
|---|---|
| no tenant context | nothing visible in any table |
| raw `SELECT *` | only the own tenant's rows in every table |
| insert for another tenant | refused by the database |
| delete audit entries | refused by permissions even without the trigger |

Plus **schema is identical on SQLite and Postgres**: same tables and columns.

### Server — `packages/server/test/`

**[app.test.ts](../packages/server/test/app.test.ts)**

| Test | What it protects |
|---|---|
| `/health`, `/api/version` | return 200 without a tenant |
| `/api` without tenant | 400 when the tenant is missing or invalid |
| each tenant sees only its own companies | isolation through the API |
| logs never contain secrets | PIN, password, TAN, token, authorization header and cookies never reach the log; normal values stay |
| redactSecrets | secrets are hidden at any depth; harmless keys like `shipping` are kept |

### Web interface — `packages/ui/test/`

**[i18n.test.ts](../packages/ui/test/i18n.test.ts)** — translations

| Test | What it protects |
|---|---|
| German and English exist | both language files are present |
| same keys | every text exists in every language |
| same placeholders | e.g. `{{version}}` appears in every translation |
| nothing empty | no empty translation |

### Lint guards — `tests/lint/`

**[guards.test.ts](../tests/lint/guards.test.ts)** — checks that the code rules really work

| Test | What it protects |
|---|---|
| core rejects bad code | decimal money, `Math.round`, `parseFloat`, `Date.now`, `new Date`, file/network access and database drivers in `packages/core` fail lint ([bad example](../tests/lint-fixtures/core/bad.ts)) |
| core accepts the Money API | the correct way passes ([good example](../tests/lint-fixtures/core/good.ts)) |
| module boundaries | modules may not use the database driver or another package's internals ([bad example](../tests/lint-fixtures/module/bad.ts)) |

### Browser tests — `tests/e2e/`

**[smoke.spec.ts](../tests/e2e/smoke.spec.ts)** — runs against the app started with Docker

| Test | What it protects |
|---|---|
| app loads | the page shows "PayDay" and the server version from the API |
| language switch | German ↔ English changes the texts and is remembered after reload |
| dark mode | can be switched and is remembered after reload |

## Planned tests

The full list of tests per feature is in [PLAN.md section 7](PLAN.md) (test strategy, required test cases, fixtures). Each milestone adds its tests here when it's done.
