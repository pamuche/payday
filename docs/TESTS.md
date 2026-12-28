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

**[dates.test.ts](../packages/core/test/dates.test.ts)** — calendar dates without time zones

| Test | Protects |
|---|---|
| valid dates, leap years | 29 Feb only in leap years (1900 no, 2000 yes); impossible dates refused |
| add days / months | month and year ends, end-of-month clamping (31 Jan + 1 month = 28/29 Feb) |
| days between (property) | adding and counting days always agree, over 300 years |

**[fiscal.test.ts](../packages/core/test/fiscal.test.ts)** — fiscal calendar and VAT periods (PLAN 3.6)

| Test | Protects |
|---|---|
| calendar year, 1 July – 30 June | each date falls in the right fiscal year, with labels "2026" and "2025/26" |
| short first year | Rumpfwirtschaftsjahr, then regular years without gaps; dates before the company existed are refused |
| invalid settings | 29 Feb start, bad month, short year not ending before a regular year, longer than 12 months |
| VAT periods | monthly, quarterly and yearly periods follow the calendar, not the fiscal year |

**[config.test.ts](../packages/core/test/config.test.ts)** — `CompanyConfig` from `company.yaml`

| Test | Protects |
|---|---|
| fixture companies | all `tests/fixtures/tenants/*/companies/*/company.yaml` files are valid |
| defaults | GoBD strict, German, calendar fiscal year, Anlagen and Verträge on |
| VAT over time | VAT off → Soll monthly → Ist quarterly: the right setting applies on each date |
| tax code file | `de-ust` by default; a company can switch to another file from a date; unknown files and a file while VAT is off are refused |
| invalid VAT | missing method, bad filing period, change not at a period start, settings while disabled, Sondervorauszahlung rules, entries out of order, VAT missing entirely |
| modules | Nebenkosten needs Mietverwaltung, enabled at least as early (by `valid_from`); unknown modules refused; a module switched on later is off before its date |
| other settings | unknown legal form/chart/size class/setting, bad GoBD mode, locale, fiscal year start |
| banks | duplicate ids, IBAN check digits, ledger account must exist in the chart, unknown connector |

**[config-change.test.ts](../packages/core/test/config-change.test.ts)** — changing a company's settings (A11)

| Test | Protects |
|---|---|
| diff | only changed settings are listed, with old and new value |
| locks | the chart is always locked; after posting, the fiscal year and VAT settings in force up to the last posting date are locked |
| refused changes | chart exchange; GoBD mode switch outside what `GobdPolicy` allows; fiscal year or a used VAT setting after posting |
| allowed changes | a new VAT setting after the last posting date; anything before the first posting |
| VAT as one setting or a list | both shapes compare equal; adding a second VAT setting lists only the new one in the preview |

**[accounts.test.ts](../tests/ledger/accounts.test.ts)** — changes to the company's chart (B2, A11)

| Test | Protects |
|---|---|
| new account | number must be free and have the chart's length; name, known tax code and report position required; automatic only with a tax code |
| number ranges | an account whose number the chart's ranges cover (SKR04) can be activated and changed without a position of its own |
| account in use | only the name can change: type, tax code, report position, number and active stay |
| unused / role account | an unused account can change freely; an account with a system role can't be deactivated |

**[tax-rates.test.ts](../tests/ledger/tax-rates.test.ts)** — rate periods of a tax code, "neuer Satz ab …" (PLAN 3.6, A11)

| Test | Protects |
|---|---|
| new rate | a period after the last posting date is allowed; before any posting everything can change |
| locked rates | rates in force on posted dates can't change or be removed, and no new period may start on or before the last posting |
| format | periods in date order; valid dates; rate as percent with a dot, 0–100 |

**[party.test.ts](../tests/ledger/party.test.ts)** — contacts as Personenkonten (C18)

| Test | Protects |
|---|---|
| next number | the first free number of the range, one above the highest used; none when the range is full |
| change in use | a contact with bookings can be renamed (bookings store only its id), but its numbers can't change |
| lazy Personenkonten | only contacts on a Sammelkonto (by role) need a number: Verbindlichkeiten → Kreditor, Forderungen → Debitor, both for both; bank lines and lines without contact need none; a chart without the roles needs none |

**[config-schema.test.ts](../packages/core/test/config-schema.test.ts)** — the settings schema (PLAN 3.13) matches the config parser

| Test | Protects |
|---|---|
| same keys | the schema and the parser know exactly the same settings, at every level (fiscal year, VAT, VAT features, modules, banks, sync, categories) |
| unknown keys | a misspelled or unknown setting is refused at every level, e.g. `vat.filing_periode` or a `pin` in a bank entry |
| enum values | every choice the settings screen offers is accepted by the file import, anything else is refused; each choice list needs a test case |
| defaults | the defaults shown in the screen are the parser's defaults |
| required settings | missing required settings are refused |
| labels | every setting has a German and an English label; VAT is marked as dated; settings are admin-only |

### Legal data files — `packages/data/test/`

These tests load the real files in `packages/data` (charts, tax codes, layouts, legal forms, size classes). If a data file is edited and breaks, they fail. SKR04 lives in the git-ignored `kontenrahmen/` folder (`pnpm data:skr04`); without it, the SKR04 tests are skipped, so **CI does not run them**.

**[csv.test.ts](../packages/data/test/csv.test.ts)** — the semicolon CSV reader/writer

| Test | Protects |
|---|---|
| quoted fields, BOM, CRLF, blank lines | files exported from Excel/LibreOffice/DATEV read correctly |
| line numbers | error messages point to the right line, also after multi-line fields |
| unterminated quote, text after quote, empty file | broken files are refused with file and line |
| round trip (property) | anything written can be read back unchanged |

**[tax.test.ts](../packages/data/test/tax.test.ts)** — `tax/de-ust.yaml`

| Test | Protects |
|---|---|
| rate by date | 19/7 %, the temporary 16/5 % (1.7.–31.12.2020), nothing before the first period |
| roles per kind | reverse charge and EU acquisition book both input and output tax; exempt codes book none |
| broken files | unknown kind, missing role, rates on exempt codes, unquoted rates, bad dates, unsorted periods, YAML syntax errors |

**[chart.test.ts](../packages/data/test/chart.test.ts)** — chart of accounts import/export (PLAN 3.1)

| Test | Protects |
|---|---|
| charts load | the invented test frame (and every installed SKR04 year: the whole DATEV list, 400 accounts active) are valid |
| report positions | every SKR04 account lands in a Bilanz/GuV position and an EÜR line; sample accounts checked by hand |
| SKR04 tax codes | automatic accounts get the right tax code; those de-ust has no code for (Dreiecksgeschäft, Umsatzsteuerlager, 16 %) get none |
| SKR04 2027 | new and reserved accounts match DATEV's change list 2026/2027 (only if `skr04-2027` is installed) |
| `skr04-scripts.test.ts` | the PDF parser reads numbers, names, functions and footnotes from word positions (invented page, needs `python3`) |
| roles | every system role points to an active account; the test frame has the same roles as SKR04 |
| export → import | the chart comes back identical; exporting twice gives the same files |
| invalid files (one test per kind) | missing file, bad date, unknown or wrong layout, unknown column, duplicate/wrong/non-digit numbers, unknown type or tax code, auto without tax code, bad flags, wrong field count, unknown or missing position, roles to missing/inactive accounts, unquoted role numbers, missing tax roles, overlapping ranges: each is refused with file and line |
| euer-map | the EÜR assignment (euer-map.yaml) is read and exported; overlapping ranges, unknown EÜR lines and a chart without `layouts.euer` are refused |
| EÜR layout sides | every EÜR position is on the einnahmen or ausgaben side |
| personal account ranges | Debitor and Kreditor ranges (Personenkonten, C18) are read and exported; wrong lengths or overlapping ranges are refused; the section is optional |
| all issues at once | the import lists every problem, not just the first |

**[bundle.test.ts](../packages/data/test/bundle.test.ts)** — the data folder as a whole

| Test | Protects |
|---|---|
| GmbH profile, size classes, layouts | Kleinst layouts, the 450 T€ / 900 T€ / 10 limits, the § 275 (5) GuV positions |
| several tax code files | a second file loads next to `de-ust`; duplicate ids are refused; a chart is checked against the file its manifest names; unknown files are refused |
| cross-file checks | a legal form needing a role the chart lacks, unknown closing steps and shrinking size limits are refused; chart issues name the chart folder |

**[banks.test.ts](../packages/data/test/banks.test.ts)** — bank profiles `banks/*.yaml` (D0): GLS, DKB and ING load with a CSV layout and its source; duplicate ids are refused; all mistakes in a layout are named

### Bank files — `packages/bank/test/`

**[parse.test.ts](../packages/bank/test/parse.test.ts)** — CAMT, MT940 and CSV (D6), against hand-written results in `tests/fixtures/expected/bank/`

| Test | What it protects |
|---|---|
| each format | the fixture statements give the expected dates, amounts, names, IBANs, purposes and balances; GLS January is the same as CAMT, MT940 and CSV |
| period, pending, references | the period comes from the file; pending DKB transactions are counted and left out; "NOTPROVIDED" is no reference; a CSV layout not yet compared with a real export gives a hint |
| CAMT | zip of several files, CAMT.052, namespace prefixes, entries not booked yet, returned payments, collective bookings stay one transaction |
| MT940 | signs D/C/RD/RC, booking date over the turn of the year, Windows-1252, BLZ/account → IBAN |
| refused files | empty, unknown, damaged or cut off, foreign currency, fractions of a cent, impossible dates, DOCTYPE, mixed zip: each with its own reason |

**[config.test.ts](../packages/bank/test/config.test.ts)** — import configurations (D6): the file reads and writes unchanged; a CSV no bundled layout knows is read with one (separator, date format, two amount columns, Soll/Haben mark, joined purpose); separator, header line and formats of an unknown file are found; a configuration that doesn't fit is refused

**[dedupe.test.ts](../packages/bank/test/dedupe.test.ts)** — duplicates (D7) and balance check (D7a)

| Test | What it protects |
|---|---|
| duplicates | same file twice → 0 new; overlap → only the new part; identical twins stay two; the same month in another format gives nothing twice, unclear ones are flagged; reused references don't hide a second payment |
| property | any list imported in two overlapping parts keeps every transaction exactly once |
| balance | missing transaction, gap with its dates, overlap, wrong opening balance, older files, several statements on one day |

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

**[ledger.test.ts](../packages/db/test/ledger.test.ts)** — the posting service, once on SQLite and once on Postgres (shared setup in [harness.ts](../packages/db/test/harness.ts)); uses the invented test chart

| Test | What it protects |
|---|---|
| posting | the core's tax split is stored line by line; the entry gets its fiscal year |
| gapless numbers | 1, 2, 3 … per fiscal year, restarting in a new year; a refused entry writes nothing and uses no number |
| drafts | no number until posted; posting keeps the draft's id |
| contacts | linked to booking lines; invalid contacts refused |
| change log and audit log | every posting is recorded with number and fiscal year |
| Storno | linked mirror entry; a second Storno is refused |
| GoBD strict, service | changes and deletes of posted entries are refused |
| GoBD strict, database | raw `UPDATE`/`DELETE`/`INSERT` on posted entries and their lines are refused by triggers, even bypassing the code |
| hash chain | verifies after many postings |
| GoBD relaxed | a posted entry can be changed (number stays, double entry checked again); a delete leaves a gap, the number is never reused, the audit log keeps it; an entry can't move into another fiscal year |
| closed years | posting and relaxed changes refused (service and database); a closed year can't be reopened |
| period lock | postings, Storno and changes on or before the lock date are refused |
| tenant isolation | another tenant can't read, verify or post in the company; a user limited to one company can't use another |
| booking categories (C14) | definitions are checked with the whole config (a bad one changes nothing); category values on a posted strict-mode entry change without touching the entry, its hash or the chain, and the audit log records old → new; a value outside the list or a category not active on the date is refused; drafts keep their categories when posted, discarding a draft removes them; another tenant can neither read nor set them |
| batch editing (C15) | strict: the preview changes nothing and shows the numbers that applying then uses; applying gives Storno + corrected entry per booking, categories carried over, chain intact; undo corrects again by the same rules and restores lines, text and categories; a second undo is refused; a category-only batch never touches the record; one booking that can't be changed (reversed) or an unknown account stops the whole batch and nothing changes; relaxed: changed in place with the same number, undo restores it; drafts change in place; another tenant can't use batches |
| concurrency | 50 entries posted at the same moment get the numbers 1–50 without gaps, and the chain verifies (on Postgres: row lock; on SQLite: queued transactions) |
| tampering | an amount changed directly in the database with the triggers switched off is found by the chain check at the right entry |
| company settings (A11) | preview shows the changes and writes nothing; saving raises the version and logs the change; an unchanged save writes nothing; a stale version is refused; invalid settings and a chart change are refused; after posting, the fiscal year and the used VAT setting are locked while a later VAT setting is allowed; other tenants get nothing |

### Server — `packages/server/test/`

**[app.test.ts](../packages/server/test/app.test.ts)**

| Test | What it protects |
|---|---|
| `/health`, `/api/version` | return 200 without a tenant |
| `/health` without a database | answers 503 when the database can't be reached or doesn't answer in time, and 200 again once it does; the error goes to the log only; a hanging check isn't started twice |
| `/api` without tenant | 400 when the tenant is missing or invalid |
| each tenant sees only its own companies | isolation through the API |
| logs never contain secrets | PIN, password, TAN, token, authorization header and cookies never reach the log; normal values stay |
| redactSecrets | secrets are hidden at any depth; harmless keys like `shipping` are kept |
| logo API (logo.test.ts) | PNG, JPEG and WebP are recognised by their content; SVG, other files, broken base64 and files over 512 KB are refused and nothing is stored; upload, list (`hasLogo`), read and remove work and are audited; another tenant gets 404 on read, set and remove (SQLite and Postgres) |
| local tenant | `ensureLocalTenant` creates the one local tenant once and returns the same id on every start; `/api/session` gives it without a tenant header, and answers 401 in multi-tenant mode |

**[ledger-api.test.ts](../packages/server/test/ledger-api.test.ts)** — bookkeeping API for the booking UI (M2), once on SQLite and once on Postgres; uses the invented test chart

| Test | What it protects |
|---|---|
| catalog | the setup wizard gets legal forms (with names), size classes, charts and tax code files |
| invalid configuration | a company with a broken config is refused with the config issues, nothing is created |
| account search | search by number prefix and by name |
| Personenkonto (C18) | the Kontoblatt route accepts a Debitor/Kreditor number and returns that contact's Sammelkonto lines; `personal-balances` per contact adds up to the Sammelkonto |
| money accounts | the simple dialog gets bank and cash accounts with names, found by role |
| preview | the booking dialog sees the VAT split from the core; nothing is written; an unbalanced draft is reported |
| drafts | save, update, list and discard; amounts round-trip as cents |
| posting, Storno, search, SuSa, Kontoblatt | numbers 1, 2, 3 without gaps; an unbalanced entry is refused (422); a second Storno is refused; text/date/account/amount search; SuSa opening/debit/credit/closing and Σ = 0; Kontoblatt running balance; a period across two fiscal years is refused |
| tenant isolation | another tenant gets 404 on every company route and cannot post |
| booking categories (C14) | definitions are saved (invalid ones give 422 with the config path); values sent with a posting are checked before anything is posted; values can be changed on posted entries; the journal, SuSa and Kontoblatt filter by `cat.<id>=<value>`; another tenant gets 404; non-text values give 400 |
| edit in place (C20) | relaxed: journal and Kontoblatt mark bookings `editable`, `GET /entries/:id` gives the booking as a draft (gross, as on the Beleg) with Storno links, `PUT /entries/:id` changes it with the same number and the tax split again; strict: no `editable`, PUT refused; a reversed booking and its Storno can't be changed; an unbalanced change is refused; another tenant gets 404 |
| batch partner (C18) | a partner set on the Verbindlichkeiten lines of two posted bookings in strict mode gives Storno + new entry each, only those lines carry it, the contact gets its Kreditor number; removing it works; a contact of another company stops the batch and nothing changes; a malformed change gives 400 |
| batch editing (C15) | preview saves nothing; apply posts Storno + corrected entry with the numbers shown; undo preview saves nothing, undo works once; a refused batch changes nothing; another tenant gets 404; empty selections, unknown changes and bad dates give 400 |
| bad input | wrong ids, decimal amounts, wrong dates and missing parameters give 400, never 500 |
| contacts (C18) | a new contact has no Personenkonto number and numbers sent are ignored; a booking paid at once assigns none; the first posting on Verbindlichkeiten assigns Kreditor 70000, on Forderungen Debitor 10000 (next free per range); input can't change a number; the journal filters by `party`; Kontoblatt lines carry the entry's partners; Kreditor 70000 / Debitor 10000 numbers assigned; IBAN normalised; invalid contact 422; a contact of another company can't be put on a booking; the list counts a contact's bookings, not their lines; renaming lists the changes and every booking shows the new name; numbers fixed once in use; a contact in use can't be deleted but can be deactivated; an unused one is deleted; other tenants 404 |
| fiscal years | the header list runs from the first booking (or today) to the next year, newest first, with closed flag; missing date is a 400; other tenants 404 |
| tax codes (A11) | rate periods per code with the last posting date; a new rate before it is a 422; one after it is previewed (only the new period listed), saved, and used by a booking in that period; unknown file 422, bad body 400, other tenants 404 |
| chart of accounts (B2, A11) | table with in-use flag, roles and report positions; preview writes nothing; add, duplicate and wrong length; an account in use can only be renamed; a role account stays active; unknown account refused; accounts.csv export in the chart file format; other tenants get 404 |
| company settings (A11) | raw config with version and locks; preview changes nothing; the company.yaml export can be imported again (name changes, version + 1); a chart change is a 422; bad YAML and a missing version are 400; a stale version is 422; other tenants get 404 |
| appearance per company (A11a) | saved for one company only, nothing else in its config changes; in the list of companies and in company.yaml; the same values write nothing; unknown values are a 422; another tenant gets 404 |
| correction from the drawer | a whole booking replaced through `/batches` gives Storno + new in strict mode; an unbalanced correction is refused (422); `replace` is for one booking only (400) |

Run: `docker compose -f compose.dev.yml run --rm dev pnpm vitest run packages/server`

**[bank-api.test.ts](../packages/server/test/bank-api.test.ts)** — bank file import (D6, D7, D7a, D7b), once on SQLite and once on Postgres

| Test | What it protects |
|---|---|
| preview and import | the preview writes nothing; the account is found by IBAN |
| duplicates | same file twice, overlap, CSV after CAMT; a decision for a possible duplicate is remembered and can be taken back; the history lists duplicates that were not imported |
| undo | removes exactly the import's transactions, once; refused when one is booked by hand; a decided duplicate counts again when its original is removed |
| at the same moment | three imports of one file at once store it once |
| refused | wrong or unknown account, unreadable files, bad input: nothing is stored |
| import configurations | set up from a sample, saved, changed with a preview, saved as a file and loaded in another company, deleted; a changed one doesn't import known transactions again unnoticed |
| bank account in use | id and IBAN can't change and it can't be removed once transactions are imported |
| tenant isolation | another tenant gets 404 on every route |

**[folders-api.test.ts](../packages/server/test/folders-api.test.ts)** — linked files (F2a, F2c) and watched folders (F5, D6), on SQLite and Postgres

| Test | What it protects |
|---|---|
| browsing | only below the shared folder: no way up, no symbolic links, no hidden or unfinished files |
| linked files | linked without a copy; changed, lost, moved and restored files are noticed; a share that isn't mounted doesn't mark everything as lost |
| GoBD | relaxed: a booking may have a linked file only; strict: the file is copied into the archive with its first booking, also after a switch from relaxed |
| deleting | a deleted link leaves the file alone, and its watched folder doesn't bring it back |
| watched folders | linked, copied or imported as bank statements, each file once; moved files are followed; unfinished files wait; unreadable files are named; the folder is never written to |
| access | pause and stop; another tenant can't see or change a folder |
| timer | folders are checked without anybody asking |

Run: `make test-file F=packages/server/test/folders-api.test.ts`

**[config-bundle-api.test.ts](../packages/server/test/config-bundle-api.test.ts)** — export and import of the whole configuration (A9, 3.7), on SQLite and Postgres

| Test | What it protects |
|---|---|
| round trip | export → new company in an empty tenant → export gives identical files, for a company that uses every part of the bundle and for every fixture company (SKR04 where installed); the watched folder arrives paused |
| no secrets | contacts and ids are not in the files; a PIN put into `company.yaml` is refused |
| damaged files | no zip, cut off, newer format, changed, missing or unknown files, broken content, unknown chart or bank account: refused with the reason, nothing is written |
| names | a taken name gets a number; a taken name asked for is refused |
| update | the preview lists every change and writes nothing; saving does the same; nothing is deleted; a change in between is noticed |
| posted bookings | locked VAT settings and rates are refused; roles in use stay |
| other tenants | can neither export nor update; saving needs a preview |
| golden values | the bundle of Monat GmbH plus its bookings gives `tests/fixtures/expected/monat-gmbh/susa-2026-01.csv` |

Run: `make test-file F=packages/server/test/config-bundle-api.test.ts`

**[documents-api.test.ts](../packages/server/test/documents-api.test.ts)** — document archive (F1, F2, F2d) and export by period (F2e), on SQLite and Postgres

| Test | What it protects |
|---|---|
| storing | a file is stored once under its SHA-256 and comes back unchanged; date and amount come from its name; the type comes from the content, so a web page is only ever a download; empty and too large files are refused |
| tenant isolation | another tenant or company can't list, read, add or delete |
| folders | a tree without loops and without two equal names in one place; documents move only into folders of their company; removing a folder keeps what lies in it |
| name and contacts | own name beside the file name, further contacts without duplicates; a connected contact can't be deleted |
| fields | version check; wrong dates and amounts are a 400; a contact named by a document can't be deleted |
| links | proposals by amount and date, only bookings without a document; link and unlink; discarding a draft frees its document; Storno + new hands it on |
| GoBD strict | a document that ever belonged to a posted booking can't be deleted, neither over the API nor in the database; relaxed: after unlinking it can |
| lost or damaged files | are noticed on reading; uploading the same file again repairs them |
| export of a quarter | files and index of Vermögen GmbH equal `tests/fixtures/expected/vermoegen-gmbh/documents-2024-q1-*.csv` (M3 exit criterion); missing and damaged files are named in the index |

The sample files are written by `tests/fixtures/scripts/vermoegen_documents.py`.

**[bank-inbox-api.test.ts](../packages/server/test/bank-inbox-api.test.ts)** — the import books on "Unzugeordnet" (E6), with an anonymised GLS statement, on SQLite and Postgres

| Test | What it protects |
|---|---|
| relaxed: posted at once | 62 transactions are posted; bank account and "Unzugeordnet" changed by exactly closing − opening balance; numbers are gapless, oldest first; the preview writes nothing; the same file again books nothing |
| strict: drafts | 62 drafts; assigned in one batch and posted together, the balances and the hash chain are right |
| posting drafts together | a refused draft is named and nothing is posted |
| locked period | what can't be posted waits as a draft |
| undo | removes the import with its bookings; refused once one was changed or posted in strict mode; the journal doesn't list deleted bookings |
| open again | a discarded draft, a Storno or a deletion opens the transaction; three requests at the same moment book it once; Storno + new entry keeps it linked |
| booked by hand | a matching booking or draft is not booked twice: linked, taken back, or booked all the same; no match for reversed bookings, other amounts or far dates |
| own transfers | both sides on "Unzugeordnet" cancel out; once one side is assigned, the other is not booked again |
| older companies, own charts | the missing role is added with the first import; without the role nothing is booked and a warning says so |
| possible duplicate | is booked once it is confirmed as new |
| tenant isolation | another tenant gets 404 on every route |

### Web interface — `packages/ui/test/`

**[documents.test.ts](../packages/ui/test/documents.test.ts)** — search and filter of the document list, documents per booking

**[document-tree.test.ts](../packages/ui/test/document-tree.test.ts)** — document tree (F2g): order, counts, search results, no document gets lost, a folder never moves into itself; panes: move, resize, hide, restore. Run: `make test-file F=packages/ui/test/document-tree.test.ts`

**[bank-list.test.ts](../packages/ui/test/bank-list.test.ts)** — filters and search of the bank transaction list; file content as base64; the sentence on what an import books

**[import-config.test.ts](../packages/ui/test/import-config.test.ts)** — form of the import configuration editor: file → form → file changes nothing; missing fields are named; a sample file fills the form without losing chosen columns; id from the name


**[fixtures-load.test.ts](../packages/server/test/fixtures-load.test.ts)** — `make fixtures` / `pnpm fixtures:load`, once on SQLite and once on Postgres

| Test | What it protects |
|---|---|
| load once | Monat GmbH is created with its 30 bookings through the API; a second run leaves it unchanged (no duplicate company) |
| Vermögen GmbH | the no-VAT fixture (relaxed GoBD mode, short first year from 1 March 2023) loads 399 bookings over 2023–2026; numbers restart at 1 in every fiscal year; no tax lines |
| missing chart | a company on SKR04 is skipped with a reason when SKR04 isn't installed, and loaded when it is |
| partners in fixtures | Monat GmbH loads 13 partners; partners booked on Forderungen/Verbindlichkeiten get Debitor/Kreditor numbers in posting order, partners paid at once none; Vermögen GmbH loads 12 partners |
| Debitoren and Kreditoren | for Monat GmbH (January 2026) and every year of Vermögen GmbH, the balance per Personenkonto and the SuSa equal `tests/fixtures/expected/<company>/personenkonten-*.csv` and `susa-*.csv` (calculated outside PayDay, awaiting the owner's review); every Sammelkonto line has a contact, and the Personenkonten add up to the Sammelkonto |
| SKR04 copies | where SKR04 2027 is installed: "Monat GmbH SKR04" and "Vermögen GmbH SKR04" (the same bookings, accounts renumbered by `account-map.csv`) load and give the renumbered expected SuSa and Personenkonten of `tests/fixtures/expected/*-skr04/`; skipped in CI |
| load again as a copy | with `--new` (`make fixtures … NEW=1`) a company that is already there is loaded as "… (2)", then "… (3)"; without it, it is left unchanged |

**[fixtures-reset.test.ts](../packages/server/test/fixtures-reset.test.ts)** — `make fixtures-reset` (Postgres only)

| Test | What it protects |
|---|---|
| only the dev database | the production database, other hosts or names, and SQLite are refused |
| confirmation | only the typed word "delete" is a yes; an empty answer, "yes" or no terminal is a no |
| delete and load again | posted bookings, contacts, folders and archived files are gone, other files stay; the tenant keeps its id, so a running app goes on working; the fixture loads again from booking 1; the protection of posted bookings is still in place |

**[fixture-hausprojekt.test.ts](../packages/server/test/fixture-hausprojekt.test.ts)** — Hausprojekt GmbH (2023–2026, SKR04, GoBD relaxed), on SQLite and Postgres

| Test | What it protects |
|---|---|
| loader | `accounts.csv` adds own accounts; rows with the same nr become one split booking |
| four years | the SuSa of every year and of all years, and what is owed on the bank loan and the 20 Direktdarlehen and what is open on the rent and Nebenkosten account of each tenant at the end of each year, equal `tests/fixtures/expected/hausprojekt-gmbh/`; every month 11 claims for rent and 11 for Nebenkosten on 22 tenant accounts, which are even once paid; after the settlement on 31 December the Nebenkosten revenue equals the shared costs of the year. Runs only where SKR04 is installed; skipped in CI |

The bookings and expected files are written by `tests/fixtures/scripts/hausprojekt_gmbh.py`.

**[month-fixture.test.ts](../packages/server/test/month-fixture.test.ts)** — M2 exit criterion, once on SQLite and once on Postgres

| Test | What it protects |
|---|---|
| January fixture | the 30 bookings of Monat GmbH (`tests/fixtures/tenants/demo/companies/monat-gmbh/bookings-2026-01.csv`) are posted through the API with numbers 1–30, and the January SuSa equals `tests/fixtures/expected/monat-gmbh/susa-2026-01.csv` (calculated outside PayDay, awaiting the owner's review) |

**[issues.test.ts](../packages/ui/test/issues.test.ts)** — core error messages in the app language

| Test | What it protects |
|---|---|
| finds the codes | every `code` the core reports (ledger, settings, accounts, tax rates) is collected from the core sources |
| de / en | every code has a German and an English text (`issue.<code>`), so no English core message shows in the German app |

**[dates.test.ts](../packages/ui/test/dates.test.ts)** — date text in the app language

| Test | What it protects |
|---|---|
| reads German and ISO | 15.01.2026, 1.2.26 and 2026-03-09 become ISO dates |
| refuses wrong dates | 31.02., month 13, partial or empty text give no date |
| shows by language | TT.MM.JJJJ in German, ISO in English |
| round trip | every day of a leap year survives format → parse |

**[i18n.test.ts](../packages/ui/test/i18n.test.ts)** — translations

| Test | What it protects |
|---|---|
| German and English exist | both language files are present |
| same keys | every text exists in every language |
| same placeholders | e.g. `{{version}}` appears in every translation |
| nothing empty | no empty translation |

**[theme.test.ts](../packages/ui/test/theme.test.ts)** — colour palettes ([palettes.ts](../packages/ui/src/theme/palettes.ts))

| Test | What it protects |
|---|---|
| ids and default | palette ids are unique; an unknown id falls back to the default "Warm" |
| every token | each palette defines every theme token in light and dark as `#RRGGBB` |
| readable (WCAG) | text, muted text, links, buttons, menu, error and success colours reach 4.5:1 (second accent 3:1) on their backgrounds, for every palette and mode |
| contrast() | the contrast formula gives the known WCAG values |
| account colours | core colour names and theme marks are the same set; text and muted text are readable on every colour tint in every palette, light and dark |

**[settings.test.tsx](../packages/ui/test/settings.test.tsx)** — settings screen (jsdom)

| Test | What it protects |
|---|---|
| palettes | the palettes on screen are exactly the ones the configuration accepts |
| without a company | every palette is offered, Warm in system mode first; a choice changes the colours and is kept in the browser |
| per company | each company shows its own appearance and language; one without its own shows the browser's; two quick changes are both kept and stay with their company |
| refused change | the stored appearance comes back and the error is shown |
| old browser settings | an unknown stored palette falls back to the default; the old dark switch is honoured |
| sections | the section comes from the address; without a company only companies and appearance exist |

**[modulesBanks.test.ts](../packages/ui/test/modulesBanks.test.ts)** — modules and bank accounts in the company settings (A11)

| Test | What it protects |
|---|---|
| modules | modules missing from the file use their default; values survive the round trip; a module whose dependency is off is reported |
| banks | editing doesn't change the stored list; a new bank account gets a free id; empty optional texts are left out of company.yaml |

**[schemaForm.test.ts](../packages/ui/test/schemaForm.test.ts)** — settings schema → form values (PLAN 3.13)

| Test | What it protects |
|---|---|
| start values | defaults come from the schema; the short first year (an optional group) starts switched off |
| hidden fields | fields with `when` are hidden and left out of the config (e.g. VAT method when VAT is off) |
| setPath | nested values are set without changing the previous state |
| issues per step | config issues are assigned to the step that owns the setting |
| fromRaw | a stored company.yaml gives form values that turn back into the same settings (company settings screen, A11) |

**[setup.test.tsx](../packages/ui/test/setup.test.tsx)** — setup wizard (A1, jsdom, mocked server)

| Test | What it protects |
|---|---|
| missing fields | "Next" is refused while required settings are missing; the problem is shown at the field |
| full walk | all steps → the review shows the choices → the server gets a config that `parseCompanyConfig` accepts (VAT valid-from prefilled with the fiscal year start) → the new company is selected |

**[batchForm.test.ts](../packages/ui/test/batchForm.test.ts)** — the batch panel's form (C15)

| Test | What it protects |
|---|---|
| untouched form | changes nothing |
| sent change | only switched-on fields and complete account pairs; removing a category sends an empty value |

**[categoryForm.test.ts](../packages/ui/test/categoryForm.test.ts)** — the category editor in the settings (C14)

| Test | What it protects |
|---|---|
| ids from names | umlauts become ae/oe/ue/ss, other characters -, duplicates get -2 |
| conversion | existing ids are kept (stored values stay linked); one value per line; empty fields are left out |

**[columns.test.ts](../packages/ui/test/columns.test.ts)** — adjustable list columns (C16)

| Test | What it protects |
|---|---|
| default | the default columns show in definition order |
| show and hide | the last visible column can never be hidden |
| reorder | by drop target and by keyboard steps over the visible columns |
| widths | clamped to 48–800 px |
| sort | ascending → descending → off; empty values stay last |
| stored layout | removed columns are dropped, new columns are added, bad widths are ignored |
| views | named views are saved, applied and deleted; broken storage falls back to the default |

**[period.test.ts](../packages/ui/test/period.test.ts)** — report periods

| Test | What it protects |
|---|---|
| calendar year | whole year, 4 quarters, 12 months with the right last days (February) |
| fiscal year from July | quarters and months count from the fiscal year start |
| short fiscal year | the first month starts on the start day; the last quarter is shorter |
| balance side | positive balances show as S (Soll), negative as H (Haben) |

**[journal-rows.test.ts](../packages/ui/test/journal-rows.test.ts)** — journal row model

| Test | What it protects |
|---|---|
| entry values | number "2026/1", main debit/credit accounts, total, tax codes and tax amount |
| Storno marks | the original is "reversed" with a link to its Storno, the Storno is "reversal"; neither can be reversed again |
| number sort | booking numbers sort as numbers (9 before 10) |
| Geschäftspartner | a row lists its partners once; the column sorts by partner name; entries without partner have no sort value (C18) |

**[expert.test.ts](../packages/ui/test/expert.test.ts)** — expert grid logic (C2)

| Test | What it protects |
|---|---|
| split booking | two expense rows against one bank row balance; the lines sent to core are exact cents |
| row problems | missing account, missing amount and amounts on both sides are reported per row; empty rows are ignored |
| difference and Ausgleichen | difference = Soll − Haben; Ausgleichen puts it into an empty row on the other side |
| VAT | without VAT no row gets a tax code; with VAT an automatic account keeps its own code |
| partner per row | a row's Geschäftspartner goes onto that line only (C18) |

**[booking-format.test.ts](../packages/ui/test/booking-format.test.ts)** — booking dialog helpers

| Test | What it protects |
|---|---|
| amounts | German and English input (with € and spaces) become exact cents; invalid input is rejected, never guessed |
| rates | tax rates show as percent; the rate valid on the booking date is used (rate history) |
| draft lines | lines go to the server as cent strings |
| account search | by number prefix or part of the name |

### Bookkeeping engine — `tests/ledger/`

These tests use the real charts and tax code files from `packages/data`, so they live outside `packages/core`. Every test runs **once per installed chart**: the invented test chart always, SKR04 when installed (`pnpm data:skr04`). Accounts are found by role, never by number. Expected amounts are calculated by hand.

**[posting.test.ts](../tests/ledger/posting.test.ts)** — checking entries and VAT

| Test | Protects |
|---|---|
| balanced entry | a correct entry is accepted and assigned to its fiscal year |
| every entry balances (property) | random split lines with random tax codes always give debit = credit |
| refused entries | unbalanced, one line, zero or negative amounts, unknown or inactive account, invalid date, closed fiscal year, locked period, date before the short first year; all issues are reported at once |
| fiscal year July–June | an entry in February lands in fiscal year 2025/26 |
| VAT, hand-calculated | 119,00 gross → 100,00 + 19,00; 107,00 → 100,00 + 7,00; 9,99 → 8,39 + 1,60; net mode; 16 % on 1.8.2020; § 13b reverse charge net 1.000,00 → 190,00 input and output; EU acquisition; gross amount refused for reverse charge; exempt codes recorded without tax lines |
| automatic tax accounts | an auto account splits the tax; an explicit "no tax" switches it off |
| unknown code, no rate | refused |
| VAT disabled | amounts booked gross, no tax lines, explicit tax codes refused; VAT switched on mid-year applies only from its date |
| line references | contact, contract, object and cost category stay on the line |

**[gobd.test.ts](../tests/ledger/gobd.test.ts)** — Storno, GoBD rules, hash chain

| Test | Protects |
|---|---|
| Storno | mirrors every line including tax lines, links to the original, brings every account back to zero; can't reverse twice; refused into a locked period |
| GoBD strict | posted entries can't be changed or deleted |
| GoBD relaxed | entries posted in relaxed mode can be changed, except in closed years and locked periods; entries posted in strict mode stay immutable after switching; edits are still checked for double entry |
| numbering and chain | gaps allowed only in relaxed mode; only strict entries carry a hash; switching to relaxed is refused while the current year is closed |
| hash chain | an untouched chain verifies; a changed amount, text, date or number is found at the right entry; a deleted entry or a re-hashed forgery breaks the link; the chain starts when the company switches to strict |

**[modules.test.ts](../tests/ledger/modules.test.ts)** — module interface and contacts

| Test | Protects |
|---|---|
| registry | duplicate ids, unknown dependencies, cycles and bad versions are refused; the catalog drives the company config check |
| offered features | only enabled modules offer rule actions and closing steps; missing chart roles are reported |
| posting through the core | a disabled module can't post; an enabled one posts like any entry, marked with its id; not before its valid-from date; same double-entry checks |
| contacts | several roles per contact; empty name, no or duplicate roles, unknown role, bad IBAN or VAT id refused |

**[documents.test.ts](../tests/ledger/documents.test.ts)** — documents in the core: date and amount from a file name, proposed bookings, export by booking, document or posting date, safe and unique file names (property test), index.csv (formulas stay text), what may be deleted

**[bank-booking.test.ts](../tests/ledger/bank-booking.test.ts)** — from a bank transaction to its booking (E6): booking text, Soll and Haben of the Gegenkonto; imports are posted in relaxed and saved as drafts in strict mode; probable double bookings: none is missed (property test), a booking explains only one transaction

**[simple.test.ts](../tests/ledger/simple.test.ts)** — simple booking dialog (C1) in the core

| Test | What it protects |
|---|---|
| expense with VSt19 | 119 € gross → 100 expense + 19 VSt / 119 bank |
| income | the money account is debited; "no tax" gives two lines |
| automatic account | without a tax code the account's automatic code applies |
| property | every simple booking balances after tax expansion and the money account always gets the gross amount |
| money accounts | configured banks first, then bank and cash by role; no inactive accounts, no duplicates |
| Geschäftspartner | the partner is set on both lines and kept on the main lines after tax expansion; no partner → no `partyId` (C18) |

**[batch.test.ts](../tests/ledger/batch.test.ts)** — batch editing in the core (C15)

| Test | What it protects |
|---|---|
| round trip (property) | a posted entry turned back into a draft posts to exactly the same lines again: every tax code, gross and net, any amount (400 random entries) |
| rounding edge cases | amounts where gross and net round differently (e.g. 0,03 € at 19 %) keep their exact split |
| regressions | a §13b line whose tax rounds to 0 stays net; an ordinary taxed line comes back gross (as on the Beleg, for editing) |
| changes | date, text, account replacement and tax code; a category-only change is not a record change |
| partner | the Geschäftspartner is set on the lines of one account or on every line, and removed again; it counts as a record change |
| category changes | only values that differ are changed |
| decision | from GobdPolicy: strict or a chained entry → Storno + new entry; relaxed → in place; a locked period → Storno + new; drafts in place; categories only; unchanged |
| whole booking replaced | the drawer correction replaces date, text and lines; other changes apply on top |

Run: `docker compose -f compose.dev.yml run --rm dev pnpm vitest run tests/ledger/batch.test.ts`

**[categories.test.ts](../tests/ledger/categories.test.ts)** — booking categories in the core (C14)

| Test | What it protects |
|---|---|
| definitions | lists of allowed values, free text and active dates are read from the config |
| limits | at most 5 categories; simple, unique ids; values unique and not empty; `active_to` not before `active_from`; unknown keys refused |
| values on a booking | only allowed values; only categories active on the booking date; unknown categories refused |
| empty value | removes a category and is always allowed, also for an inactive one |
| active categories | the categories offered on a date |

Run: `docker compose -f compose.dev.yml run --rm dev pnpm vitest run tests/ledger/categories.test.ts`

**[reports.test.ts](../tests/ledger/reports.test.ts)** — SuSa, Kontoblatt and journal search (M2)

| Test | Protects |
|---|---|
| SuSa columns | lines before the period go to the opening balance, period lines to debit/credit; closing = opening + debit − credit; rows sorted by account |
| Kontoblatt | each line in date/number order with a running balance starting from the opening balance; Gegenkonten listed |
| Storno | after a reversal every SuSa balance equals the balance before the wrong entry |
| property | for random bookings and periods: Σ debit = Σ credit, Σ opening = Σ closing = 0, and each Kontoblatt ends at the SuSa balance |
| journal search | text (entry and line texts, case-insensitive), booking number, date range, account and amount range; all criteria must match |
| free search | one search text matches date (ISO and German), account number and name, amounts in German and English form, line texts and category values; every word must match |
| one search field | every word must appear somewhere (case ignored), empty text matches everything; dates also as DD.MM.YYYY |
| Personenkonten | a Kreditor's Kontoblatt holds only its lines on the Sammelkonto, with running balance; the Saldenliste per contact (plus "without partner") adds up to the Sammelkonto's SuSa balance (Abstimmung, also for random bookings) |

Run: `docker compose -f compose.dev.yml run --rm dev pnpm vitest run tests/ledger/reports.test.ts`

### Lint guards — `tests/lint/`

**[guards.test.ts](../tests/lint/guards.test.ts)** — checks that the code rules really work

| Test | What it protects |
|---|---|
| core rejects bad code | decimal money, `Math.round`, `parseFloat`, `Date.now`, `new Date`, file/network access and database drivers in `packages/core` fail lint ([bad example](../tests/lint-fixtures/core/bad.ts)) |
| core accepts the Money API | the correct way passes ([good example](../tests/lint-fixtures/core/good.ts)) |
| module boundaries | modules may not use the database driver or another package's internals ([bad example](../tests/lint-fixtures/module/bad.ts)) |
| UI theme tokens only | raw colours and Tailwind colour classes in `packages/ui/src` fail lint ([bad example](../tests/lint-fixtures/ui/bad.tsx)); token classes pass ([good example](../tests/lint-fixtures/ui/good.tsx)) |
| no account numbers in code | `packages/core/src` and `modules/` contain no quoted 3–5 digit numbers; special accounts are found by role |

### Browser tests — `tests/e2e/`

**[documents.spec.ts](../tests/e2e/documents.spec.ts)** — Dokumente screen (F1, F2, F2d, F2e, F2g): add files, details, link the proposed booking, search and filter, export a zip with its index, delete; attach a file in the booking drawer, find bookings without a document in the journal, document count in journal and Kontoblatt; folders by mouse and in the details, name and addresses, keyboard in the tree; panes moved, resized, hidden and kept. Run: `make e2e-test F=documents`

**[folders.spec.ts](../tests/e2e/folders.spec.ts)** — linked files and watched folders (F2a, F5, D6): link files, settle a moved and a changed one; a watched folder brings documents in, names what it can't take, is paused and removed; a folder on the Bank screen imports statements. Run: `make e2e-test F=folders`

**[bank.spec.ts](../tests/e2e/bank.spec.ts)** — bank screen (D6, D7): set up a bank account, preview and import a statement, the same file again, an overlap, search, undo; a possible duplicate from a CSV is decided; a file for an unknown account is explained; an unknown CSV is set up, imported, its configuration saved as a file, changed, and loaded in another company; strict: an anonymised GLS statement becomes drafts that get their Gegenkonto and are posted together; relaxed: it is posted at once, a payment booked by hand is linked, not booked twice, and the import is undone. Run: `make e2e-test F=bank`

**[smoke.spec.ts](../tests/e2e/smoke.spec.ts)** — runs against the app started with Docker

| Test | What it protects |
|---|---|
| app loads | the page shows "PayDay" and the server version from the API |
| language switch | German ↔ English in the settings changes the texts and is remembered after reload |
| menu | the menu links open the screens and mark the current one |
| appearance per company | palette and dark mode are remembered after a reload, differ in another company, come back when switching, and are in company.yaml |

**[setup.spec.ts](../tests/e2e/setup.spec.ts)** — setup wizard against the real server: a new company is created with the test chart and is shown as the company in use in the menu (shared steps in [helpers.ts](../tests/e2e/helpers.ts))

| Test | What it protects |
|---|---|
| new company | the wizard creates a company with the test chart and selects it |
| VAT step | one heading only (no second "Umsatzsteuer" frame); the checkbox "Umsatzsteuerpflichtig" explains Kleinunternehmer and tax-exempt sales; Versteuerung and Voranmeldungszeitraum appear only when switched on, prefilled with Soll and monthly; "Gültig ab" is prefilled |

**[reports.spec.ts](../tests/e2e/reports.spec.ts)** — SuSa and Kontoblatt; also the plan's end-to-end case (PLAN 7.2: set up a company, book, see it in the SuSa)

| Test | What it protects |
|---|---|
| setup → SuSa → Kontoblatt | two bookings (one with VSt19) show in the SuSa with S/H balances; Σ Soll = Σ Haben and the balances add up to 0; for February the January booking is in the EB-Wert; a click opens the account's Kontoblatt for the same period (readable URL); running balance per line; another account via the picker |
| empty period, quarter | an empty company shows "no entries"; in Q2 a March booking appears only as opening balance; "only accounts with a balance" keeps it |

**[booking-rows.spec.ts](../tests/e2e/booking-rows.spec.ts)** — booking lists: rows, drawer, editing in the row, display settings (C20)

| Test | What it protects |
|---|---|
| strict | checkboxes and row icons appear only on mouse-over (and stay once something is selected); no edit icon; the drawer shows the booking with details and Storno and closes with Escape |
| relaxed | in one-line mode a click unfolds and folds the booking's accounts (the drawer opens from the row icon); date, text, amount and counter-account edited in the journal row keep the number; Escape cancels; the drawer opens the booking in the expert grid and saves it; the Kontoblatt edits its amount in the row (Enter saves) |
| display settings | multi-line shows one line per account sorted into the columns (Soll or Haben account, amount under Betrag with + and −, negative amounts red; the main row keeps number, date, text, total); the Kontoblatt keeps the Gegenkonto in the first line and shows every account of the booking below with a coloured mark on its own account, the journal marks the account it is filtered by; one "Betrag" column replaces Soll and Haben with signed, red-when-negative balances; back to columns shows Soll/Haben and S/H again |
| strict: correct, account links | "Korrigieren" in the drawer opens the grid; saving posts a Storno and the corrected entry (message with both numbers); a middle click on an account name opens its Kontoblatt in a background tab, a click in this tab; account names in the main rows of journal and Kontoblatt link too, without unfolding the booking |
| relaxed: account lines | with the accounts unfolded, the row edit puts inputs on every account line (account, amount, line text) instead of the booking row; the account dropdown floats on top (not cut off by the table); the change is saved in place; an unbalanced change is refused and Escape restores the booking |
| selection | ticking one booking keeps the other checkboxes hover-only; the batch bar above the table appears from two ticked bookings, opens the batch editor and clears the selection |

Run: `make e2e-test F=booking-rows`

**[batch.spec.ts](../tests/e2e/batch.spec.ts)** — batch editing in the journal (C15)

| Test | What it protects |
|---|---|
| replace account + undo | two selected posted bookings get the Barkasse instead of the Girokonto; the preview shows "Storno + Neubuchung" with the numbers and changes nothing; applying adds Storno and corrected entry for each, the unselected booking stays; undo from the history restores the Girokonto by the same rules |
| refused batch | a selection with a reversed booking is shown as not possible, can't be applied, and nothing changes |
| set partner | a Geschäftspartner set on the Girokonto lines of two posted bookings: the preview shows "Storno + Neubuchung" and the partner, applying fills the Geschäftspartner column, and the partner filter finds only the two corrected entries |
| batch in the Kontoblatt | lines selected in a Kontoblatt go to the same batch editor; moving two bookings from 590 to 530 leaves originals and Stornos on 590 and the new entries on 530 |

**[company-settings.spec.ts](../tests/e2e/company-settings.spec.ts)** — company settings screen (A11)

| Test | What it protects |
|---|---|
| modules and banks | Nebenkosten without Mietverwaltung is hinted and refused; a bank account with wrong IBAN check digits is refused, with a valid (public example) IBAN it is saved and still there after a reload |
| preview, save, locks, VAT, file | a click on the company opens its settings; a rename is previewed and saved and appears in the menu; after a posting the fiscal year and the used VAT setting are read-only; a new VAT setting from a later date is saved; the company.yaml is shown, and an imported changed copy is previewed before it is saved |
| one form over all sections | entries stay when the section changes, also while the appearance is saved, and are saved together; a click on another company in "Firmen" switches to it and opens its settings; the company picker switches and stays in the section; neither works while entries are unsaved, "Verwerfen" drops them; the old address `/company-settings` still works |

**[month.spec.ts](../tests/e2e/month.spec.ts)** — M2 exit criterion in the browser

| Test | What it protects |
|---|---|
| January fixture | the same 30 bookings entered one by one in expert mode (tax code chosen or shown as automatic) get numbers 2026/1–30, and the SuSa screen shows the expected debit, credit and balance per account and the total |

**[chart.spec.ts](../tests/e2e/chart.spec.ts)** — chart of accounts screen (B2, A11)

| Test | What it protects |
|---|---|
| add, book, rename, role | a wrong number length is reported; a new account is previewed, saved and usable in the booking dialog; once booked it shows "bebucht" and only the name can be changed; a role account can't be deactivated |

**[tax-codes.spec.ts](../tests/e2e/tax-codes.spec.ts)** — tax codes screen (A11)

| Test | What it protects |
|---|---|
| locked rates, new rate | after a posting the old periods are read-only; a new rate starting before the posting is refused; from 2027-01-01 it is saved, shown in the timeline and used by the booking dialog (121 € → 21 € Vorsteuer) |

**[fiscal-year.spec.ts](../tests/e2e/fiscal-year.spec.ts)** — fiscal year pill in the top bar

| Test | What it protects |
|---|---|
| pill and dropdown | the pill shows the year in use; the dropdown lists the years; choosing 2027 empties journal and SuSa, Escape closes the list, the choice survives a reload, and choosing 2026 brings the booking back |
| 'Alle Jahre' | the GJ list offers 'Alle Jahre': the journal shows every booking, the SuSa sums over all years and can still pick one year; the choice survives a reload |

**[susa-tree.spec.ts](../tests/e2e/susa-tree.spec.ts)** — SuSa tree, accounts from the SuSa, account colours (J1, B2b)

| Test | What it protects |
|---|---|
| tree, add, colour | the tree shows every account of the chart in its group (also without bookings); groups sum and collapse; the setting is remembered; "Konten" (with bookings / with a balance / all of the chart / inactive too, marked "inaktiv") and "Gliederung" (list / Kontenklassen / Bilanz-GuV / EÜR) are separate icon dropdowns in the header, kept per tab; "+" adds an account; EÜR lines come from the chart file; a duplicated SuSa tab keeps its own grouping; an account added from the SuSa appears with its colour; colouring an account in the chart tints its chart and SuSa rows; in the journal only its own account line (unfolded), not the booking row; the Kontoblatt shows the account as its title with the header in its colour |

**[tree.test.ts](../packages/ui/test/tree.test.ts)** — SuSa tree model

| Test | What it protects |
|---|---|
| groups | accounts go to the group with the longest prefix; groups nest and carry the sums; accounts without a group go to "Sonstige" with zeros |
| no groups | a chart without groups is grouped by first digit; inactive unused accounts are hidden unless asked for |
| by report layout | Bilanz/GuV: headings from the layout files, positions in layout order with sub-positions nested, accounts sorted inside, sums; accounts without a position go last. EÜR: the same by EÜR line, with the account filter applied |

**[account-actions.spec.ts](../tests/e2e/account-actions.spec.ts)** — account actions on Kontoblatt and SuSa (J1, J2)

| Test | What it protects |
|---|---|
| book from the Kontoblatt | "+" right after the account name in the header opens the expert grid with the Kontoblatt's account in the first row; posting shows the booking in the Kontoblatt at once and keeps the account for the next booking; the bold sum line shows the period's Soll; ⇄ (Konto wechseln) and ✎ (Konto bearbeiten) next to the name appear only on mouse-over; ✎ renames the account |
| edit from the SuSa | ✎ on a SuSa row opens the account form with the stored values; name and colour are saved and shown in the row |

**[search-period.spec.ts](../tests/e2e/search-period.spec.ts)** — period picker in the journal, one search field in Kontoblatt and SuSa (C16b)

| Test | What it protects |
|---|---|
| journal period, Kontoblatt and SuSa search | the journal's period picker narrows to a quarter and works with the search field; the Kontoblatt search finds lines by text and amount; its "Filter" (next to search and period) narrows by amount, shows the count and resets; the SuSa search finds accounts by name and number, in the list and the tree |

**[tabs.spec.ts](../tests/e2e/tabs.spec.ts)** — work-area tabs and the standard / personal menu (C19)

| Test | What it protects |
|---|---|
| Kontoblätter in tabs | "↗" on a SuSa row opens the Kontoblatt in a new tab next to the active one; each tab keeps its URL and its journal filter; rename by double-click, move with Alt+←; tabs, names, order, active tab and filters survive a reload; closing activates the neighbour; the last tab can't be closed |
| personal menu | add a screen and the current view, reorder, use, remove; the menu choice survives a reload; switching back shows the full standard menu |

**[inline.test.ts](../packages/ui/test/inline.test.ts)** — editing a booking in its table row (C20)

| Test | What it protects |
|---|---|
| fields | two-line bookings offer amount and both accounts; split bookings only date and text |
| gross | a line kept as net shows the gross amount; unchanged amounts leave the lines exactly as they were |
| changes | a new amount becomes the gross on both lines (the core splits the tax again); accounts and date change |
| bad amounts | unreadable or zero amounts are refused |
| account lines | every draft line can change account, amount and line text; untouched lines keep their exact cents; an unreadable amount is refused; a line changed below is not undone by the booking row |

Run: `make test-file F=packages/ui/test/inline.test.ts`

**[overview.test.ts](../packages/ui/test/overview.test.ts)** — figures of the overview page (L3, L5)

| Test | What it protects |
|---|---|
| result of a period | Umsatz counts revenue accounts, Kosten expense accounts (a refund lowers them), tax and money accounts don't count; Ergebnis = Umsatz − Kosten |
| months | one bucket per month of the fiscal year, also for a short first year and a year starting in July |
| month arithmetic | next month across the year end; last day of February in a leap year |

Run: `make test-file F=packages/ui/test/overview.test.ts`

**[tabs.test.ts](../packages/ui/test/tabs.test.ts)** — tab and personal-menu model (C19)

| Test | What it protects |
|---|---|
| open, close, follow, rename, move, state, limit | new tabs open after the active one (or in the background); closing picks the right neighbour and keeps the last tab; navigation moves only the active tab; per-tab state; at most 20 tabs |
| restore | stored tabs and menu are read back; malformed data, unknown active tabs and links outside the app ("https://…", "//host") are dropped |
| titles | a Kontoblatt tab is named after its account |
| duplicate | a copy of a tab keeps view, name and settings, and changes independently |
| personal menu | no duplicates or empty names; order, rename, remove |

**[dashboard.spec.ts](../tests/e2e/dashboard.spec.ts)** — overview page (L2, L3, L5 first version)

| Test | What it protects |
|---|---|
| balances, result, drafts, latest | after a sale of 238,00 and costs of 38,00 the overview shows Umsatz, Kosten and Ergebnis 200,00 for the year and the month, liquidity 200,00 with the Girokonto, one waiting draft and both bookings in "Letzte Buchungen" |

**[language.spec.ts](../tests/e2e/language.spec.ts)** — date fields in the app language (M2.5)

| Test | What it protects |
|---|---|
| German and English date field | German shows TT.MM.JJJJ (3.2.26 becomes 03.02.2026), ISO is accepted, an impossible date is marked invalid, a booking posts with the date; English shows ISO |

German core error texts in the screens are checked in chart.spec.ts ("3 Stellen", "muss aktiv bleiben") and tax-codes.spec.ts (locked rates, date shown as 01.03.2026).

**[ui-checklist.spec.ts](../tests/e2e/ui-checklist.spec.ts)** — the UI checklist of [UI.md](UI.md) on every screen (M2.5)

| Test | What it protects |
|---|---|
| every screen, light and dark, 800 px | each screen has a heading; no translation keys, "undefined" or "NaN" on screen; the page never scrolls sideways (wide tables scroll in their own box); Tab reaches a control; the same again in dark mode |

**[partners.spec.ts](../tests/e2e/partners.spec.ts)** — Geschäftspartner screen (C18)

| Test | What it protects |
|---|---|
| numbers, filter, rename, delete | an empty list says what to do; a supplier gets Kreditor 70000, a customer Debitor 10000; filter Kreditoren and search by number; an empty name is refused; renaming is previewed and saved; an unused contact is deleted after a second click |
| booking with a partner | the simple dialog finds a partner by name and posts it; the journal details show "70000 name"; after renaming the partner the booking shows the new name; the field is empty for the next booking |
| partner column and filter | journal and Kontoblatt show a "Geschäftspartner" column with "number name" and a Kreditor badge; the journal's partner filter shows only that partner's bookings and clearing it shows all again |
| on account | "Auf Rechnung" shows the Verbindlichkeiten account, refuses to post without a partner, and posts against it with one |
| Personenkonto | the partner list shows the Kreditor's Saldo for the fiscal year; its number links to the Kontoblatt 70000, which lists the invoice with the counter-account and ends at the same Saldo |

**[no-vat.spec.ts](../tests/e2e/no-vat.spec.ts)** — a company without VAT sees no tax anywhere (C17)

| Test | What it protects |
|---|---|
| no tax field, column or screen | booking dialog (simple and expert) and account search show no tax code; journal, Kontoblatt and chart have no tax columns; batch editing has no tax option; the chart form has no tax field; the tax codes link is gone and the page explains why |

**[categories.spec.ts](../tests/e2e/categories.spec.ts)** — booking categories (C14)

| Test | What it protects |
|---|---|
| whole flow | categories defined in the settings (list and free text) appear in the booking dialog; the journal has a column per category and filters by value; a posted booking's category is changed in its details without Storno and without changing number or status; the SuSa filters by category |
| limits | a sixth category can't be added; a removed category's column disappears from the journal |

**[journal.spec.ts](../tests/e2e/journal.spec.ts)** — journal screen

| Test | What it protects |
|---|---|
| drafts and search | a draft saved in the booking dialog is listed, posted from the journal (no. 2026/2) and leaves the draft list; the text and minimum-amount filters narrow the list |
| Storno | the details show the lines; Storno posts a new numbered entry with a prefilled text; the original shows "storniert", the reversal "Storno", and neither offers Storno again |
| columns (C16) | hide, show and move columns, sort by amount both ways, save a named view; the layout survives a reload; reset restores the default and the view brings the saved layout back |
| one search field | the search box finds by amount and account name; detailed filters are hidden until "Filter" is opened, show their count and can be reset |

**[expert.spec.ts](../tests/e2e/expert.spec.ts)** — booking dialog, expert mode (C2)

| Test | What it protects |
|---|---|
| split booking | Wareneinkauf (automatic VSt19) + Zinsen against the Girokonto: sums, "ausgeglichen", preview with the Vorsteuer line, posted as no. 2026/1 |
| both sides | an amount in Soll and Haben of the same row is reported and blocks posting |
| mode and no VAT | the chosen mode is remembered after a reload; a company without VAT has no tax column (C17) |

**[booking.spec.ts](../tests/e2e/booking.spec.ts)** — simple booking dialog

| Test | What it protects |
|---|---|
| 119 € with VSt19 | counter-account found by search, the preview shows 100 / 19 / 119, posting gives no. 2026/1 and clears the form |
| invalid amount | "12,3,4" is reported and cannot be posted |
| company without VAT (C17) | no tax field is shown; the preview and the posted entry have only the two main lines |

**[config-bundle.spec.ts](../tests/e2e/config-bundle.spec.ts)** — whole configuration as a zip file (A9): export; a new company from it, with a taken name refused; import into another company with preview → save; a damaged file is refused

**[companies.spec.ts](../tests/e2e/companies.spec.ts)** — Settings › Firmen (A3b, A3c), with the logos in [tests/fixtures/logos/](../tests/fixtures/logos/)

| Test | What it protects |
|---|---|
| logo | a PNG is uploaded, shown in the list and in the menu, and removed again |
| SVG refused | an SVG logo is refused with a message; nothing is stored |
| company switch | the logo of the company in use sits top left next to "PayDay", with the name below; a click on it lists the other ticked companies and choosing one switches; an unticked company is not offered; the company in use cannot be unticked; "Verwenden" in the settings also switches; all remembered after reload |

Browser tests run against their own server with a fresh SQLite database (`e2e-server`, `e2e-ui` in compose.dev.yml), so they never change the dev data. The database is fresh each time the `e2e-server` container starts; to empty it between local runs: `docker compose -f compose.dev.yml --profile e2e up -d --force-recreate e2e-server`.
| dark mode | switched in Settings › Darstellung (no button in the top bar any more) and remembered after reload |

## Planned tests

The full list of tests per feature is in [PLAN.md section 7](PLAN.md) (test strategy, required test cases, fixtures). Each milestone adds its tests here when it's done.
