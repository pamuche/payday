# PayDay: Architecture and MVP roadmap

Goal: bookkeeping software for a German GmbH that is as comfortable as "Mein Geld" (bank sync, rules, overview widgets) but does proper **doppelte Buchführung** (HGB, GoBD, SKR03/SKR04). It runs on **Linux, macOS, Windows and in the browser** from one codebase.

Status: draft v0.1 (2026-12-21)

---

## 1. Guiding principles

1. **The ledger is append-only.** Posted bookings are never changed or deleted. A correction is a Storno (reversal) plus a new booking (GoBD: Unveränderbarkeit).
2. **Money is stored as integer cents** (`bigint`), never as float. Rounding is explicit and tested.
3. **The accounting core is a pure library** with no I/O and no UI. It is 100% unit-tested and is the only code that may create journal entries.
4. **Local-first.** The desktop app runs fully offline with a local database. Web and multi-device use the same server code.
5. **Comfort comes from automation.** Bank import → rule → booking proposal → one click to confirm.
6. **No hard-coded legal values.** Tax rates, account frames and report layouts come from versioned data files (per fiscal year), not from code.

---

## 2. Architecture

```
┌────────────────────────────────────────────────────────────────┐
│  UI (SvelteKit or React + TypeScript)                           │
│  Dashboard/Widgets · Buchungen · Regeln · Belege · Berichte     │
└───────────────▲────────────────────────────────────────────────┘
                │ typed RPC (tRPC / OpenAPI)
┌───────────────┴────────────────────────────────────────────────┐
│  App server (Node, Fastify)        ← same code for all targets  │
│  ├─ api/          auth, sessions, RPC handlers                  │
│  ├─ services/     import, rules, closing, reports, export      │
│  ├─ bank/         BankConnector interface                       │
│  │   ├─ fints/      → bank-worker (python-fints, localhost)     │
│  │   ├─ aqbanking/  fallback adapter: aqbanking-cli subprocess  │
│  │   └─ files/      CAMT.053/.052, MT940, CSV                   │
│  ├─ reports/      Typst (PDF) · ODS writer · CSV                │
│  └─ jobs/         scheduled sync, backups                       │
├────────────────────────────────────────────────────────────────┤
│  packages/core   (pure TS, no I/O)                              │
│  ledger · accounts (SKR03/04) · tax (USt) · closing · reports  │
│  model · rules engine · e-bilanz mapping (prepared)            │
├────────────────────────────────────────────────────────────────┤
│  Storage: SQLite (desktop) / Postgres (web), SQL migrations     │
│  Documents: DocumentSource adapters (internal store, local/NAS   │
│  path, Nextcloud WebDAV, later Paperless-ngx), SHA-256 tracked  │
└────────────────────────────────────────────────────────────────┘

Desktop:  Tauri 2 shell (from M6) → starts the app server as a sidecar on 127.0.0.1
          (Node single executable application). Secrets go to the OS keychain.
          "Remote mode": the desktop app connects to the office/rented server instead.
Web:      the same server behind a reverse proxy, Postgres, multi-user.
```

**Why this shape:**
- One server for desktop and web. The browser cannot speak FinTS directly (no CORS and no raw HTTPS to banks with credentials), so bank access always needs a server process. On desktop that server is local, so credentials never leave the machine.
- Tauri gives small native installers (.msi, .dmg, .AppImage/.deb) with auto-update.
- TypeScript everywhere except one small Python service, the bank worker (python-fints, see section 4), which runs as its own process/container.

### Monorepo layout

```
payday/
  packages/
    core/          # ledger, accounting rules, closing, report model (pure)
    data/          # SKR03/SKR04 frames, tax rates, report layouts, taxonomy maps (JSON/YAML, versioned per year)
    db/            # SQL migrations (sqlite + pg), tenant-scoped repositories
    bank/          # BankConnector + fints/aqbanking/files adapters
    bank-worker/   # Python: python-fints wrapped in a small FastAPI service
    reports/       # PDF (Typst templates), ODS, CSV renderers
    server/        # Fastify app, services, jobs
    ui/            # web UI (shared by desktop and web)
  apps/
    desktop/       # Tauri shell
    web/           # deployment config (Docker)
  tests/
    fixtures/      # demo tenant, test companies, charts, bank files, expected results (7.3)
    e2e/           # Playwright
  docs/
```

### Key technology choices

| Concern | Choice | Reason |
|---|---|---|
| Language | TypeScript (strict) | one language, good agent support |
| Runtime | Node (LTS or current) + pnpm workspaces | best library compatibility; single executable via Node SEA for the sidecar |
| UI | **React** + Vite + TanStack Router/Query + Tailwind + shadcn/ui + ECharts; TanStack Table for booking grids; react-grid-layout for the dashboard | largest ecosystem for data grids and dashboards; coding agents are strongest with React |
| DB | SQLite (built-in `node:sqlite`) / Postgres; **handwritten SQL migrations per dialect** (RLS, triggers, append-only rules need exact SQL) with a schema-parity test; no ORM or query builder for now (decided in M1: Kysely was considered, but triggers, RLS and row locks need dialect-specific SQL anyway, and the small `Db` interface keeps both targets simple; revisit if the number of queries grows) | same schema for both targets, no native build step |
| Money | `bigint` cents + `Money` value type | no float errors |
| PDF | **Typst** templates (CLI bundled) | print-quality Bilanz/GuV, easy to template |
| ODS/XLSX | SheetJS CE or own ODS writer (zip + XML) | ODS is a simple format |
| Tests | Vitest, fast-check (property tests), Playwright | |
| Secrets | OS keychain (Tauri) / encrypted at rest (web) | PINs are never stored in plain text |

### Data model (core tables)

- `company` (GmbH master data: name, Rechtsform, Steuernummer, USt-IdNr, HRB, Wirtschaftsjahr, Kontenrahmen, Größenklasse §267 HGB)
- `fiscal_year` (start, end, status: open / closing / closed, locked_until date)
- `account` (number, name, type: asset / liability / equity / revenue / expense, tax key default, report position, e-bilanz taxonomy position)
- `journal_entry` (id, seq_no **gapless per fiscal year**, date, booking_date, text, beleg_id, created_by, created_at, `hash`, `prev_hash`, status: draft / posted, reverses_id)
- `journal_line` (entry_id, account_id, debit_cents, credit_cents, tax_code, cost_center)
- `tax_code` (e.g. VSt19, USt19, USt7, reverse charge §13b, innergemeinschaftlich; rate history by date)
- `bank_account` / `bank_transaction` (raw import, dedupe hash, matched entry_id)
- `rule` (conditions, action, priority, hit count)
- `document` (Beleg: source type + location, sha256, size, mime, original filename, document date, added_at, status: ok / changed / missing, archived copy yes/no)
- `document_link` (document ↔ journal entry / bank transaction / asset / open item; one document can belong to several entries and vice versa)
- `asset` (Anlagegut: acquisition date, cost, AfA method, useful life, GWG flag)
- `audit_log` (append-only: who, what, when, before/after for master data)

**GoBD hash chain:** each posted `journal_entry` stores `hash = sha256(prev_hash + canonical(entry))`. A verify job detects any change made outside the application.

---

## 3. Complete feature list

Legend: **MVP** = needed for the first productive year. **V1** = next release. **Later** = prepared or optional. **Prep** = interfaces and data are prepared, but the feature itself is not implemented.

### A. Company and setup
| # | Feature | Phase |
|---|---|---|
| A1 | Setup wizard: GmbH master data, fiscal year, SKR03 or SKR04. VAT step: "Umsatzsteuerpflichtig" with help (Kleinunternehmer, tax-exempt sales), Soll and monthly filing prefilled (monthly is required in the founding year and the year after), details only when VAT is on | MVP |
| A2 | Opening balances (Eröffnungsbilanz) entry or import from a DATEV SuSa | MVP |
| A3 | **Multi-company:** several companies (Mandanten) per tenant, company switcher in the UI, separate books, charts and settings per company | MVP |
| A3b | **Companies in the settings ("Einstellungen › Firmen"):** list of all companies of the tenant with logo and name; add a new one (setup wizard A1), open its configuration (settings screens A11), and **choose which companies the side menu shows** ("Im Menü anzeigen", per user; new companies are shown by default; the company in use is always shown). The side menu shows these companies as **logos; a click on a logo switches the company in use**, and the name of the company in use is shown. No dropdown and no settings links in the menu; booking, journal and reports work on the company in use **Layout (M2.5):** the logo of the company in use sits top left next to "PayDay", with the company name below; a click on the logo opens the list of the other ticked companies. | MVP (M2) |
| A3c | **Logo per company:** upload PNG, JPEG or WebP (max. 512 KB; the file content is checked, not only its name; SVG is not accepted because it can contain scripts), replace or remove it. Shown in the menu next to the company name and in the company list; later also on PDF reports and the report package (M4). Stored with the company and part of the config export (3.7); every change is in the audit log | MVP (M2) |
| A3a | **Multi-tenant:** several tenants (e.g. you, a Steuerberater office, other customers) on one web server, fully isolated (see 3.4) | MVP in the data model and tests; hosted web UI in V1 |
| A4 | Users and roles per company (Owner, Admin, Buchhalter, Read-only). One user can belong to several companies and tenants. Used by several people in the company via the web version | MVP |
| A4a | Consolidated overview across your companies (balances and results side by side, no consolidation bookings) | V1 |
| A5 | Backup/restore (encrypted file), automatic daily backup | MVP |
| A10 | **Import from other finance software** via an `Importer` plugin interface (see 3.8): GnuCash first, then DATEV, Lexware/Buhl (CSV), Ledger/hledger/Beancount, SEPA/CSV generic | V1 (M7) |
| A9 | **Company configuration export/import** (see 3.7): the whole configuration of a company as one file bundle, to copy a setup to a new company or server, keep it in git, or review it. **Done in M3** for everything that can be configured so far | MVP |
| A6 | **Rechtsform as a profile file** (see 3.5): **GmbH** bundled. Other legal forms (e.g. UG with its gesetzliche Rücklage) can be added later as profile files | MVP (GmbH) |
| A7 | **Größenklasse** from a data file of thresholds (§267/§267a HGB). Chosen in setup or computed; at each closing PayDay checks the last two years and warns when the class changes | MVP |
| A8 | **GoBD mode switch** per company (see 3.2) | MVP |
| A11 | **Settings screens for every configuration file** (see 3.13): forms generated from one schema per file, same validation as file import, preview of changes, "ab wann?" for dated settings, view/export/import the file on every screen | MVP (M2), polish M6 |
| A11a | **Appearance per company:** colour palette, light/dark, rows and Soll/Haben in booking lists, and the app language are stored with the company (`appearance` and `locale` in `company.yaml`) and part of the config export. A choice applies at once, without a preview. What a company has not set comes from the browser. **Done in M3** | MVP |

### B. Chart of accounts
| # | Feature | Phase |
|---|---|---|
| B1 | **Kontenrahmen as external files** (see 3.1): import and export of any chart of accounts. Nothing in the code depends on a specific chart | MVP |
| B1s | **SKR04 as the default chart, installed locally** (`kontenrahmen/skr04-<year>/`, git-ignored because the account names belong to DATEV): `pnpm data:skr04` downloads the DATEV list, or reads one you downloaded (`pnpm data:skr04 <pdf>`), and installs all its accounts, with a curated GmbH set (about 400 accounts) active and the rest inactive; roles, report positions and tax codes come from `packages/data/scripts/skr04/` in the repository. The invented test chart in `packages/data/charts/testframe/` is the only chart in the repository; tests needing SKR04 skip without it. The full chart can be added by importing the Steuerberater's DATEV Kontenbeschriftungen. Every account entry records its source; the file is checked against the official DATEV SKR04 list and by the Steuerberater | MVP |
| B1t | SKR03 bundled as a second chart file | V1 |
| B1a | Import validation with a readable error report (duplicate numbers, unknown report positions, missing types) | MVP |
| B1b | Export the company's current chart (including own accounts and mappings) to the same format | MVP |
| B1c | Change of frame for an existing company via a mapping file (old account → new account), only at the start of a fiscal year | V1 |
| B2 | **Own chart per company:** each company has its own copy of its chart (from any chart file), and can add, rename and deactivate accounts without affecting other companies | MVP |
| B2b | **Account colours:** each account can be marked with one of 8 colours (red, orange, yellow, green, teal, blue, violet, grey; none by default), chosen in the account form (chart screen, SuSa "Konto anlegen"); presentation only, so it can always change, also on accounts in use, and is not part of any posting. SuSa and chart rows get a tint and a left stripe; in journal and Kontoblatt only the coloured account's own account line (shown when the booking is unfolded or in multi-line mode), never the whole booking; the colour values belong to the theme (light and dark per colour, readable with every palette: checked by a test) | M2.5 |
| B3 | Account → Bilanz/GuV position mapping (HGB §266/§275 Gesamtkostenverfahren) | MVP |
| B3a | **Accounts that change side with their balance:** bank, VAT clearing (Umsatzsteuer-Vorauszahlung/-Verrechnung) and similar accounts carry a second position (`balance_flip`, or a range entry in report-map.yaml); the report engine places each account by its balance at the reporting date. The SuSa tree shows the position from the number range | M4 |
| B1d | **Full SKR04 master with variants:** (**done:** the complete list is installed, accounts outside the GmbH selection inactive; tags per Rechtsform and method still open) install the complete DATEV SKR04 list (not only the curated GmbH selection), each account tagged with `legal_forms`, `methods` and validity (3.1 columns); a company gets the accounts of its Rechtsform and profit method active, the rest stay available but hidden. Charts stay decoupled from the report trees (Bilanz, GuV, BWA, EÜR are separate mapping files) | V1 |
| B1e | **Longer account numbers:** a company can extend Sachkonten to 5–8 digits (`number_length` in the company's chart, e.g. 1800 → 18000); number ranges in report-map, groups and roles are compared **right-padded** (1800–1899 covers 180000–189999), so own sub-accounts land in the right branch and position automatically. Personenkonten stay one digit longer than Sachkonten | V1 |
| B6 | **BWA mapping** as a data file (account ranges → BWA lines, like report-map.yaml), the base for J5 | MVP (with J5) |
| B7 | **EÜR as a second report tree** over the same accounts: layout `layouts/euer-anlage.yaml` (Betriebseinnahmen / Betriebsausgaben, in our own words after the Anlage EÜR; Zeilen and Kennzahlen of the form still to add after review) and per chart `euer-map.yaml` (number ranges → EÜR lines, like report-map.yaml). All assignments live in the chart and layout files, none in code. **Done in M2.5:** files for the test frame and SKR04, SuSa "Gliederung: EÜR". **Later:** EÜR report with Ist-Versteuerung, Anlage EÜR lines and Kennzahlen | M2.5 (tree), V1 (report) |
| B8 | **Verein (e.V.) bookkeeping:** a Rechtsform profile `verein` with profit method EÜR, the same data model behind it; screens hide what a Verein doesn't need (Bilanz/GuV, Stammkapital, Gewinnverwendung, E-Bilanz). The four Sphären (ideeller Bereich, Vermögensverwaltung, Zweckbetrieb, wirtschaftlicher Geschäftsbetrieb) as a required booking category (C14), so the EÜR can be shown per Sphäre. Spendenbescheinigungen later | V1 |
| B4 | Account → E-Bilanz taxonomy position mapping (data only) | Prep |
| B5 | Automatic accounts (Automatikkonten with fixed tax key) | MVP |

### 3.1 Kontenrahmen file format

A chart of accounts is a **package**: a folder or `.zip` with a manifest, an account list and optional mapping tables. Code never contains account numbers. Every place that needs a special account (bank, VSt, USt, Jahresüberschuss, Gewinnvortrag, AfA …) looks it up by a **role**, which the file assigns.

```
skr04-2026/
  manifest.yaml        # id, name, version, valid_from, number_length, source, licence note,
                       # personal_accounts (Debitor/Kreditor ranges), groups (prefix → name: Kontenklassen for the tree view)
  accounts.csv         # the accounts (CSV so it can be edited in LibreOffice)
  roles.yaml           # system roles → account numbers
  report-map.yaml      # optional: number ranges → Bilanz/GuV positions (instead of per account)
  taxonomy-map.yaml    # optional: account/range → E-Bilanz taxonomy position (prep)
  tax-keys.yaml        # optional: automatic accounts / default tax codes
```

`accounts.csv` (UTF-8, `;` separated, header required):

| Column | Required | Example | Meaning |
|---|---|---|---|
| number | yes | `4400` | account number (string, keeps leading zeros) |
| name | yes | `Erlöse 19 % USt` | name |
| type | yes | `revenue` | asset / liability / equity / revenue / expense / closing |
| report_position | yes* | `GuV.1` | position in the report layout (*or covered by report-map.yaml) |
| tax_code | no | `USt19` | default tax code; with `auto=true` it's an automatic account |
| auto | no | `true` | automatic account (tax key fixed) |
| taxonomy | no | `de-gaap-ci_is.netIncome.regular.operatingTC.grossTradingProfit.totalOutput.netSales` | E-Bilanz position (prep) |
| group | no | `Erlöse` | grouping for the UI and BWA |
| active | no | `true` | hidden when false |
| legal_forms | no | `kapg` | Rechtsform groups the account is meant for (`all`, `kapg` = GmbH/UG, `persg` = OHG/KG, `eu` = Einzelunternehmen); on install only the accounts of the company's Rechtsform are active (B1d) |
| methods | no | `bilanz` | profit method: `bilanz`, `euer` or both (B1d) |
| valid_from / valid_to | no | `2026-01-01` | validity for yearly DATEV changes; outside it the account can't be booked |
| balance_flip | no | `passiva.C` | position used when the balance is on the other side, e.g. an overdrawn bank account under Verbindlichkeiten gegenüber Kreditinstituten (B3a) |

`roles.yaml` (example):
```yaml
bank_default: "1800"
vorsteuer_19: "1406"
umsatzsteuer_19: "3806"
jahresueberschuss: "2860"   # or the frame's equivalent
gewinnvortrag: "2970"
eroeffnungsbilanz: "9000"
afa_sachanlagen: "6220"
```

**Rules:**
- Report layouts (HGB §266/§275 positions like `Bilanz.A.II.1`, `GuV.1`) are separate data files in `packages/data/layouts/`. Charts only point to their positions, so one layout serves any chart.
- On import, the chart is **copied into the company** (as data, with the source file's hash). Later edits to the file don't change existing companies silently. A "compare with file" view shows differences and lets you take over changes.
- Import is all-or-nothing, with a validation report. Required roles must all be assigned, or the import is refused.
- Export writes the same format, so a round trip (export → import) gives an identical chart (this is tested).
- Also offered: **DATEV Kontenbeschriftungen** import (EXTF), so a chart can be taken over from the Steuerberater.

Tests for this (add to 7.2):
- Round trip: import → export → import produces an identical chart (golden comparison).
- Invalid files: duplicate number, unknown type, unknown report position, missing required role, wrong encoding. Each gives a specific error with file and line.
- A small invented "test frame" (not SKR) runs through the full golden suite (booking, closing, Bilanz/GuV). This proves that no SKR number is hard-coded anywhere.
- A lint/test rule finds 4-digit account-number literals in `packages/core` and `packages/server`.

### 3.2 GoBD mode (enable/disable)

Each company has a setting `gobd_mode`: **`strict`** (default) or **`relaxed`**.

| Rule | strict | relaxed |
|---|---|---|
| Double-entry logic: every entry balances (Σ Soll = Σ Haben), valid accounts, correct tax lines | **always** | **always** (never switchable) |
| Posted entries immutable, corrections only by Storno | yes | no: posted entries can be edited and deleted |
| Gapless sequence numbers (Buchungsnummer) | yes | no: deleting an entry leaves a gap in the numbering (the audit log records the deleted number) |
| Hash chain + verify | yes | no hash chain |
| Period lock / year seal | enforced | optional, can be undone |
| Audit log of master data changes | yes | yes (always on) |

Relaxed mode only switches off the GoBD **protection rules** (immutability, hash chain, seals). The **bookkeeping logic itself is never switched off**: an edited entry is validated exactly like a new one, and balances, SuSa, GuV and Bilanz are always correct.

Behaviour:
- **Relaxed is meant for test/sandbox companies, training, and set-up before the first productive booking.** For the real books of a GmbH, GoBD compliance is legally required, so the UI explains this when switching off and asks for a typed confirmation.
- Every switch is written to the audit log (who, when, reason).
- **Switching to strict** starts the hash chain and gapless numbering at that point.
- **Switching to relaxed** is refused for a fiscal year that is already sealed. Entries that were posted in strict mode stay immutable: relaxed only affects entries created while relaxed.
- Reports, exports and the report package of any period that contains entries made in relaxed mode carry a visible note: *"Enthält Buchungen, die nicht GoBD-konform erfasst wurden."*
- The rules are enforced in one place (a `GobdPolicy` in `packages/core`) plus DB triggers that read the company setting, so no other code checks the mode.
- **Booking categories (C14) are not part of the posted record.** They are stored outside the hashed entry, so changing them never touches immutability or the hash chain; every change is in the audit log. Everything that is part of the record (date, text, accounts, amounts, tax) is changed only by the rules above, also in batch editing (C15).

Tests:
- In strict mode, update/delete of posted entries fails (service and DB trigger).
- In relaxed mode, they work, and the audit log has the entry.
- In relaxed mode, an edit that would unbalance an entry is rejected exactly as in strict mode (property test runs in both modes).
- In relaxed mode, deleting an entry leaves a gap; new entries never reuse a deleted number; the audit log lists every deleted number.
- Switching to relaxed in a sealed year is refused; strict-era entries stay immutable after switching.
- Reports of affected periods contain the note; reports of clean periods don't.
- Hash chain verify passes from the point of switching to strict.

### 3.3 Why the company type and size class matter

The Rechtsform and Größenklasse decide what the year closing must contain:

| | Kleinst (§267a) | klein | mittel | groß |
|---|---|---|---|---|
| Thresholds (2 of 3, on two consecutive closings) | Bilanzsumme ≤ 450 T€, Umsatz ≤ 900 T€, ≤ 10 employees | ≤ 7.5 M€, ≤ 15 M€, ≤ 50 | ≤ 25 M€, ≤ 50 M€, ≤ 250 | above |
| Bilanz | very short (letter headings only, §266 Abs. 1 S. 4) | short (letters + Roman numerals) | full §266 | full |
| GuV | simplified (§275 Abs. 5) | may start with Rohergebnis (§276) | full, Rohergebnis allowed | full |
| Anhang (notes) | not required if certain items are shown below the Bilanz | short | yes | yes |
| Lagebericht | no | no | yes | yes |
| Audit (Abschlussprüfung) | no | no | yes | yes |
| Publication | Hinterlegung possible | Bilanz only | Bilanz + GuV (shortened) | full |

(Thresholds as raised in 2024 for fiscal years from 2024. They are stored in `packages/data` with source, not in code, and must be verified.)

For PayDay this means:
- The **Bilanz/GuV layout** (level of detail) is chosen by the Größenklasse. That's why the layouts are data files with several detail levels.
- The **closing wizard** shows only the steps that apply (e.g. the "below the Bilanz" items for Kleinst instead of an Anhang).
- **UG (haftungsbeschränkt):** must book ¼ of the yearly profit (less loss carried forward) into a gesetzliche Rücklage until the Stammkapital reaches 25,000 €. Forgetting this makes the closing wrong, so PayDay books it automatically.
- The **E-Bilanz** (later) also depends on the size class and Rechtsform.

### 3.4 Multi-tenant and multi-company

Hierarchy: **Tenant → Company → Fiscal year → Entries.**

- `tenant` (organisation, billing, settings) → `company` (Mandant) → everything else.
- Every table carries `tenant_id` and `company_id`. Desktop installs have one local tenant.
- **Isolation on Postgres:** Row-Level Security policies on every table, keyed on the session's tenant and the companies the user may access. A bug in a query can't leak another tenant's data. SQLite (desktop) uses the same `company_id` scoping in the repository layer.
- `membership` (user, tenant, company or "all companies", role).
- Per company: own chart (copied from a chart file), Rechtsform profile, GoBD mode, bank accounts, rules, number sequences, document storage folder and backups.
- Shared per tenant (optional): rule templates, chart files, report letterheads.
- Moving a company: export/import of a complete company as one encrypted archive (also used for backups).

Tests:
- Tenant A's user can't read, list, export or search anything of tenant B (API tests on every endpoint + direct SQL tests against RLS).
- A user with access to company 1 only can't see company 2 of the same tenant.
- Sequence numbers, rules and closings are independent per company.
- Company export → import into another tenant gives identical reports.

### 3.5 Rechtsform as configuration

Yes, the legal-form decision moves to external files, like the charts. A **Rechtsform profile** in `packages/data/legal-forms/` (or imported) describes everything that differs between legal forms:

```yaml
# legal-forms/ug.yaml
id: ug
name: "UG (haftungsbeschränkt)"
extends: gmbh                    # inherits everything from the GmbH profile
law: "§5a GmbHG"
equity_roles:                    # roles the chart must provide
  - gezeichnetes_kapital
  - gesetzliche_ruecklage
  - gewinnvortrag
  - verlustvortrag
  - jahresueberschuss
size_classes: hgb-267-2024       # threshold file in data/size-classes/
layouts:                         # Bilanz/GuV layout per size class
  kleinst: hgb-266-kleinst
  klein:   hgb-266-klein
  mittel:  hgb-266-full
  gross:   hgb-266-full
closing_steps:                   # ordered; each "type" is a closing primitive in core
  - type: afa_run
  - type: accruals_review
  - type: tax_provision          # KSt / SolZ / GewSt
  - type: close_pl_accounts
  - type: mandatory_reserve      # UG only (added by this profile)
    params:
      share: 0.25
      base: "jahresueberschuss - verlustvortrag"
      until_role_balance: { role: gezeichnetes_kapital, plus_role: gesetzliche_ruecklage, reaches: 25000.00 }
  - type: carry_forward
disclosures:                     # what the closing package must contain
  kleinst: [bilanz, guv, angaben_unter_bilanz]
  klein:   [bilanz, guv, anhang_kurz]
```

How it works:
- **The code provides a fixed set of tested building blocks** ("closing primitives": `afa_run`, `close_pl_accounts`, `mandatory_reserve`, `carry_forward`, `profit_distribution` …). A profile file only **combines and parameterises** them. Switching a company from GmbH to UG, or changing a threshold, is a configuration change and needs no code change.
- Size-class thresholds and the report layouts are separate files, too, so a change in the law is a new data file with a valid-from date.
- The profile is validated on import (unknown step type, missing role in the company's chart, unknown layout → clear error).
- **Limits:** a legal form whose rules need a new kind of step (e.g. a GmbH & Co. KG with partner capital accounts, or an Einzelunternehmen with EÜR) needs one new primitive in code first, then it's configuration again.
- Changing the Rechtsform of an existing company takes effect at the start of a fiscal year and is written to the audit log.

Tests:
- The GmbH profile runs the full golden closing.
- An invented test profile (built only from existing primitives) closes a year correctly, which proves nothing is hard-coded.
- Invalid profiles give specific errors.

### 3.6 Company configuration file (VAT, fiscal year, banks)

Everything that differs between companies and is not the chart or the Rechtsform lives in one **company configuration** (`company.yaml`). It is edited in the settings UI, and can be exported/imported as a file. Changes that affect the books take effect only from a given date (usually the start of a fiscal year or a VAT period) and are written to the audit log.

```yaml
# company.yaml
name: "Muster GmbH"
legal_form: gmbh                # → legal-forms/gmbh.yaml (3.5)
size_class: kleinst             # or "auto" (computed from the thresholds file)
chart: skr04-2026               # chart file copied into the company (3.1)
gobd_mode: strict               # strict | relaxed (3.2)
locale: de-DE                   # UI default; users can choose their own
report_locale: de-DE            # language of Bilanz/GuV (legally German, see L11)

fiscal_year:
  start: "01-01"                # MM-DD; e.g. "07-01" for 1 July – 30 June
  first_year:                   # optional short first year (Rumpfwirtschaftsjahr)
    start: 2026-03-15
    end:   2026-12-31

vat:
  enabled: true                 # false: no VAT at all (see below)
  method: soll                  # soll (on invoice) | ist (on payment)
  filing_period: monthly        # monthly | quarterly | yearly
  dauerfristverlaengerung: true
  sondervorauszahlung: true     # computed 1/11 of prior-year Zahllast (monthly filers)
  tax_codes: de-ust             # tax code file: codes, rates and rate history (see below)
  features:                     # tax cases offered in booking dialogs
    reverse_charge_13b: true
    eu_supplies: false          # ig. Lieferung / ig. Erwerb, ZM
    oss: false
  valid_from: 2026-01-01

banks:                          # enabled bank connections (D3)
  - id: gls-main
    bank: gls                   # → data/banks/gls.yaml (FinTS URL, BLZ, TAN methods, quirks)
    iban: DE..                  # filled by the setup wizard
    account: "1800"             # ledger account in this company's chart
    connector: fints            # fints | aqbanking | file
    sync: { on_start: true, every_hours: 6 }
```

**Tax codes and rates are configurable files**, like the chart of accounts (3.1):
- A tax code file (`packages/data/tax/<id>.yaml`, e.g. `de-ust`) lists each code (VSt19, USt7, RC13b19, IGE19, IGL, …) with its kind (input, output, reverse charge, EU acquisition, exempt, not taxable), the account roles it books to, and its **rates with validity dates** (e.g. 19 % → 16 % from 1.7.2020 → 19 % from 1.1.2021).
- A company picks its file with `vat.tax_codes` (default `de-ust`), and can switch from a date like any other VAT setting. A chart names the file its `tax_code` column refers to (`tax_codes` in `manifest.yaml`); import checks every code exists in it and that every tax account role is in the chart.
- On setup the file is **copied into the company** (like the chart), so a later update of the shipped file never changes posted bookings silently; a compare view shows the differences and lets the user take them over from a date.
- Users can add their own codes or rates (e.g. a new temporary rate decided by law) by editing the company copy or importing a file. Export writes the same format. A rate change always gets a new validity period; existing periods with posted bookings can't be changed in GoBD strict mode.
- No rate or code is written in code: the tax engine only reads the file.

Tests (M1): rate by date including the 2020 temporary rates; several tax code files side by side; duplicate file ids refused; a chart checked against the file its manifest names; unknown files refused in the chart and in `company.yaml`; per-company file switching from a date.

**VAT disabled** (`vat.enabled: false`, e.g. a company with only VAT-exempt revenue or Kleinunternehmer §19 UStG):
- Booking dialogs hide all tax fields; amounts are booked gross. Input VAT is part of the cost.
- No tax codes are applied, no USt/VSt lines are created, the UStVA menu and the tax widgets are hidden.
- Rules that set tax codes are rejected for this company, with a clear message.
- Switching VAT on or off takes effect from a date; bookings before it stay unchanged.

**Soll vs. Ist:**
- **Soll:** USt is assigned to the period of the invoice (booking date of the revenue).
- **Ist:** USt is assigned to the period in which the payment arrives. This needs open-item tracking for customer invoices (C9 moves into the MVP) so that PayDay can tell when an invoice is paid; partial payments are split proportionally.
- Input VAT (VSt) is deductible on invoice in both methods (except Ist rules for advance payments), handled by the same period-assignment logic.
- The UStVA calculation reads the method and assigns every tax line to its period; changing the method takes effect from a VAT period.

**Fiscal year:** any start month, plus an optional short first or last year (Rumpfwirtschaftsjahr). All period logic (UStVA, closing, reports, widgets) uses the company's fiscal calendar, never the calendar year.

All these options are read by the core through one `CompanyConfig` object. No code outside the core checks `vat.enabled`, `method` or the fiscal calendar directly.

Tests:
- VAT disabled: bookings have no tax lines, UStVA is unavailable, rules with tax codes are refused, reports still balance.
- Soll vs. Ist: the same set of invoices and payments gives different UStVA periods (golden values for both).
- Ist with partial payments and with a payment in a different year.
- Fiscal year 1 July – 30 June: closing, carry forward, reports and the UStVA (calendar-based!) are correct.
- Short first year: closing works, AfA is pro rata.
- Changing VAT method or enabling VAT mid-year: only bookings after the valid-from date are affected.

### 3.7 Company configuration export and import

One command or button ("Konfiguration exportieren") writes the **complete configuration** of a company, without bookings, as a folder or `.zip`:

```
muster-gmbh-config/
  manifest.yaml          # PayDay version, export date, format version, checksums
  company.yaml           # master data, fiscal year, VAT, GoBD mode, locales, banks (3.6)
  legal-form.yaml        # the Rechtsform profile in use (or a reference to a bundled one)
  chart/                 # the company's chart incl. own accounts, roles, mappings (3.1 format)
  tax-codes.yaml
  rules.yaml             # all rules with priorities
  recurring.yaml         # recurring bookings
  templates.yaml         # booking templates
  assets-settings.yaml   # AfA defaults, GWG limits
  documents.yaml         # document sources (paths, Nextcloud URL), archive policy, export naming pattern
  reports.yaml           # letterhead, layouts, export defaults, report package contents
  widgets.yaml           # dashboard layouts
  users.yaml             # optional: members and roles (by e-mail), no passwords
```

**State (M3):** `manifest.yaml`, `company.yaml` (also names the Rechtsform; there is no `legal-form.yaml`), `chart/` (with `colors.yaml` for account colours), `tax-codes/<id>.yaml`, `import-layouts/<id>.yaml` (D6), `documents.yaml` (folder tree and watched folders) and the logo. The other files above come with their features; a new kind of file raises `format_version` in `manifest.yaml`. Code: `packages/db/src/config-bundle.ts`.

- The import runs in one transaction, and the preview is the same run rolled back. It adds and changes but never deletes: accounts and import layouts missing in the bundle stay and are named.
- With posted bookings, roles in use, tax code definitions and the report ranges stay as they are (named in the preview); a change to locked settings or rates is refused.
- Watched folders arrive paused, so two companies never import the same bank file.
- The chart (e.g. SKR04) must be installed on the target server too.
- Checksums find damaged files. After editing a bundle by hand, remove `files` from `manifest.yaml`.
- **Never exported:** contacts, passwords, PINs, app passwords, tokens, FinTS product ID. The import asks for them, or they are entered later.
- **Import** creates a new company from the bundle, or updates an existing one (with a diff preview; changes to chart, VAT or fiscal year follow the valid-from rules of 3.6).
- Validated as a whole before anything is written; a clear error list on failure.
- Same YAML/CSV formats as the fixtures (7.3), so a fixture company is simply a config bundle plus bookings.

Tests:
- Round trip: export → import into an empty tenant → export again gives identical files.
- No secret appears in an export (test searches the files for every stored secret).
- Import of a damaged or incompatible bundle changes nothing.
- Import of the Muster GmbH bundle plus its bookings gives the golden reports.

### 3.8 Import interface for other finance software (M7)

One interface, one adapter per product. Every adapter converts its source into the same neutral **import bundle**, which is the config bundle format of 3.7 plus `bookings.csv`, `opening-balances.csv` and `documents/`. All further steps are shared.

```ts
interface FinanceImporter {
  id: string;                       // "gnucash", "datev", "hledger", …
  detect(input: ImportSource): Promise<boolean>;     // file/folder/DB looks like this product?
  inspect(input: ImportSource): Promise<ImportPreview>; // accounts, years, counts, currencies, warnings
  convert(input: ImportSource, options: ImportOptions): Promise<ImportBundle>;
}
```

Shared import wizard:
1. **Choose the source** (file, folder or database); the importers' `detect` suggests the product.
2. **Preview:** accounts, fiscal years, number of transactions, totals per account, warnings (unsupported features, currencies).
3. **Account mapping:** source accounts → accounts of the target chart (e.g. SKR04), with suggestions by name/number and a saved mapping file for re-use.
4. **Choose what to import:** only opening balances at a date (recommended for a new fiscal year), or full history.
5. **Check:** trial balance of the source = trial balance after import (SuSa per account must match to the cent), else no import.
6. **Import** into a new company or a new fiscal year, recorded in the audit log with the source file's hash. In GoBD strict mode imported history is posted as one marked import batch.

Planned adapters:
| Adapter | Source | Phase |
|---|---|---|
| GnuCash | `.gnucash` XML (gzip) and SQLite format; accounts, transactions, splits, commodities | M7 |
| DATEV | EXTF Buchungsstapel + Kontenbeschriftungen + Debitoren/Kreditoren | M7 |
| Generic CSV journal | date, account, counter-account, amount, text with column mapping | M7 |
| hledger / Ledger / Beancount | plain-text journals (via `hledger print` export or a parser) | Later |
| Lexware, Buhl (WISO/Mein Geld), MoneyMoney, others | their CSV/export formats | Later, on demand |

Adapters are separate packages (`packages/importers/<id>`), so new products can be added without changes to the core, also by contributors.

Tests:
- A GnuCash fixture file (XML and SQLite) with splits, several currencies, a closed year → expected bundle and expected SuSa.
- The trial-balance check refuses an import whose mapping loses or doubles an amount.
- Unmapped source accounts block the import with a list.
- Re-running the same import is detected (by source hash) and refused.

### 3.9 Modules and Direktkredite (DKV2 functionality, later)

[DKV2](https://github.com/Schachigel/DKV2) (GPL-3.0, C++/Qt, SQLite) manages **Direktkredite**: creditors, loan contracts (rate, amount, term, notice period), interest with day-count methods act/act and 30/360, interest models (paid out, accumulating, fixed, interest-free), yearly interest runs, and limit checks for investment groups. In PayDay this becomes a **Direktkredite module** (M8), a sub-ledger like the asset register.

**What the MVP prepares (so the module needs no core changes later):**

| Preparation | Where | Why |
|---|---|---|
| **Module interface:** a module has its own tables/migrations, UI pages, widgets, permissions, config section and fixtures, and writes to the ledger **only** through the core posting API | `packages/core` + `packages/modules/` | DKV2 functions don't mix into the core; the asset register (H) is built as the first module to prove the interface |
| **Generic contacts (`party`)** with roles (customer, supplier, lender …) and bank data, instead of separate debtor/creditor tables | data model | lenders are contacts like everyone else; open items and documents link to them |
| **Sub-ledger link:** every journal line can carry `party_id` and `contract_ref` | `journal_line` | per-lender balances and reconciliation of the module against the ledger accounts |
| **Interest and day-count library** (act/act, 30/360, act/365; simple and compound; pro rata periods) in core, pure and property-tested | `packages/core/finance` | reused by Direktkredite, also by loans the GmbH takes |
| **Closing step hooks:** modules can register closing primitives (3.5), e.g. `interest_accrual` | closing engine | the yearly interest run is a normal step in the closing wizard |
| **Chart roles for loans:** `verbindlichkeiten_direktkredite`, `zinsaufwand`, `zinsverbindlichkeiten` reserved in the role list | chart format (3.1) | the module finds its accounts by role in any chart |
| **Letter/document templates** (Typst) with mail merge over contacts | `packages/reports` | yearly interest statements and contract letters to each lender |
| **Importer interface** (3.8) also covers module data | importers | a DKV2 SQLite database can be imported later |

**M8 Direktkredite module (later):** lenders and contracts; deposits/payouts matched from bank imports by rules; interest models and day-count methods like DKV2; yearly interest run as a closing step; per-lender statements and letters (PDF); notice periods and term-end reminders as widgets; limit checks per investment group; DKV2 database importer (creditors, contracts, bookings) with a reconciliation check.

Notes:
- **Licence:** DKV2 is GPL-3.0 and PayDay AGPL-3.0; GPL-3.0 code may be combined with AGPL-3.0 code, so reusing DKV2's calculation logic is possible (keep the copyright notices). Re-implementing from its documentation with our tests is cleaner.
- Tax and legal questions (e.g. withholding tax on interest paid to private lenders, Vermögensanlagengesetz limits) must be checked with the Steuerberater before M8; the rules go into data files like all legal values.

Tests (prepared in the MVP):
- Day-count functions against published reference examples for act/act and 30/360.
- A dummy test module (fixture) registers a table, a closing step and a widget, and posts through the core API; the test proves no core change was needed.
- Later (M8): DKV2 example database → import → interest of each contract equals DKV2's own result for the same year.

### 3.10 Rental module: Mietverträge and Nebenkosten (later)

Based on the [mietvertragverwaltung](https://github.com/syndikat/mietvertragverwaltung) of the Mietshäuser Syndikat (GPL-3.0, Ruby on Rails): tenants, rooms, square metres, required net cold rent, Nebenkosten, rental contracts, contract PDFs from templates, and a check whether the contracts cover the required net cold rent. PayDay extends this with the bookkeeping side.

**Generic contracts in the core (MVP, C7a–C7b):** one `contract` entity (party, type, amounts over time, interval, term, notice period, documents, linked bookings). Mein Geld style supplier contracts use it in the MVP; the rental module (Mietvertrag) and the Direktkredite module (Kreditvertrag, 3.9) extend it with their own fields.

**What the MVP prepares:**
| Preparation | Why |
|---|---|
| Generic `contract` with amount history (valid-from dates) | rent increases, Staffel/Index rent, interest changes |
| `party` role "tenant" | tenants are contacts like everyone else |
| **Cost objects** (house → unit/room with m², persons, meter IDs) and **cost categories** on booking lines (C7c) | costs are assigned to houses and BetrKV categories from day one |
| Expected payments (Sollstellungen) from contracts, matched against bank imports by rules | rent arrears and missing payments are visible |
| Letter templates with mail merge (3.9) | contracts, rent increase letters, Nebenkostenabrechnung |
| Closing/period hooks for modules (3.5) | yearly Nebenkosten run |

**M9 Rental module (later):**
- Houses, units/rooms (m², persons, features), meters and meter readings
- Tenants and rental contracts (Kaltmiete, Nebenkostenvorauszahlung, Kaution, term, notice), contract PDFs from templates (incl. the Syndikat templates), rent changes with history
- Monthly Sollstellung per contract, matching of rent payments from bank imports, arrears list and reminders
- Kaution management (separate account, interest)
- **Nebenkosten model per contract** (with history, can change at a valid-from date):
  - `vorauszahlung`: monthly prepayment, settled yearly by a Nebenkostenabrechnung (below)
  - `pauschale`: fixed monthly amount for all Nebenkosten, **no yearly settlement**; the tenant is excluded from the Abrechnung. Its costs stay with the landlord; a report compares the Pauschale income with the actual costs per unit, to show whether the Pauschale still covers them
  - `teilpauschale`: Pauschale for some cost categories, prepayment with settlement for the others (e.g. heating by consumption)
  - `inklusiv`: Nebenkosten included in the rent (Inklusiv-/Bruttomiete), shown only as information
- **Nebenkostenabrechnung:** collect the umlagefähige costs per house and category from the books, allocate them by key (m², persons, units, consumption, fixed shares), periods of occupancy pro rata, minus prepayments → statement per tenant (PDF), booking of refunds/back payments, proposal for new prepayments
- Key figures: total m², required vs. contracted net cold rent (like the Syndikat tool), vacancy, cost per m²
- Importer for the mietvertragverwaltung database (via 3.8)

Notes:
- Legal values (BetrKV categories, rules for deadlines, e.g. 12 months for the Nebenkostenabrechnung) go into data files.
- Tenant data is personal data: access by role, GDPR export/deletion after retention periods.

Tests also cover the Nebenkosten models: a Pauschale tenant gets no statement and the costs of their unit are not charged to the others; a Teilpauschale tenant is settled only for the non-Pauschale categories; a change from Vorauszahlung to Pauschale mid-year is settled pro rata.

Tests (prepared in the MVP): contracts with amount history give the right expected payments for any period; payment matching marks missing/late payments; booking lines keep object and category through Storno and export. M9: a fixture house with 4 units, a tenant change mid-year and 10 cost categories gives the hand-calculated Nebenkostenabrechnung per tenant.

### 3.11 Switchable modules

Everything outside the core bookkeeping is a **module** that can be switched on or off **per company** in `company.yaml`:

```yaml
modules:
  anlagen:        { enabled: true }   # asset register (H); on by default
  vertraege:      { enabled: true }   # contracts & regular payments (C7a–b); on by default
  direktkredite:  { enabled: false }  # 3.9 (M8)
  mietverwaltung: { enabled: false }  # houses, units, tenants, rental contracts, Sollstellung, Kaution (3.10, M9)
  nebenkosten:    { enabled: false }  # cost objects/allocation, Pauschale models, Nebenkostenabrechnung (3.10, M9)
    # requires: mietverwaltung
```

**Modules use the core, never their own copies:**
- **Bookings:** a module creates journal entries only through the core posting API (drafts → inbox → post), so double entry, GoBD mode, numbering, period locks and tax codes apply automatically. Modules have no own money tables that could disagree with the ledger; their balances are calculated from the booking lines tagged with `party_id`, `contract_ref` and `object_id`.
- **Rules:** bank imports go through the normal rules engine; modules add rule **actions** (e.g. "match to rent Sollstellung", "Direktkredit deposit for contract X") instead of their own import.
- **Files:** contracts, letters, statements and receipts use the core document system (feature group F): internal archive, file-system links, Nextcloud, later Paperless; generated PDFs are archived like any other document and linked to their bookings.
- **Contacts, contracts, letters, reports, widgets, exports, config export (3.7), permissions** are core services the module extends.

**Switching:**
- **On:** the module's menus, widgets, rule actions and closing steps appear; its migrations run (tables exist always, so switching is fast).
- **Off:** menus, widgets, jobs and closing steps disappear; **data and bookings stay** (bookings are part of the ledger and can't vanish). Switching on again shows everything as before.
- Dependencies are checked: `nebenkosten` needs `mietverwaltung`; switching off `mietverwaltung` asks to switch off `nebenkosten` too.
- A module can't be switched off during an open closing run that uses its steps.
- Switching is audit-logged and part of the config export.

**Module manifest** (each module declares it, the core validates it): id, version, dependencies, tables/migrations, chart roles it needs, rule actions, closing steps, widgets, permissions, config schema, fixtures, translations.

Tests:
- Every module on/off combination (respecting dependencies) gives the same ledger, SuSa, Bilanz and GuV; only UI/jobs differ.
- Off → on restores all module data.
- With a module off, its rule actions and closing steps are not offered, and its bookings still show up in the journal and reports.
- A module that tries to write a table of another module or journal lines directly fails a static check (import boundaries) and a runtime test.

### 3.12 Sync between desktop and server

| Level | How | When |
|---|---|---|
| Remote mode | the desktop app connects to the server; no local books | M6 |
| Offline drafts | offline the desktop creates **drafts only** (bank imports, documents, booking proposals); they are uploaded when online. Master data (accounts, rules, contracts, config) flows server → desktop. **Posting and numbering happen only on the company's primary server** | M12 |
| Full multi-master (both post) | **not planned**: conflicts with gapless numbering, hash chain and seals (GoBD) | never |

**Prepared from M0/M1:**
- All IDs are **UUIDv7** (no auto-increment identities).
- Booking numbers are assigned **only at posting**, by the primary server; drafts have none.
- Every table has `created_at`, `updated_at`, `version`, `origin_device`.
- A **change log (outbox)** table records every insert/update with entity, id, version and time.

Tests (from M0/M1): IDs from two devices never collide; drafts carry no number; every change appears in the change log; version increases on every update.

### 3.13 Settings screens built from schemas

Every configuration file can be edited **in the app or as a file**, with the same result. Each file type has **one schema** (setting, type, allowed values, default, help text in German and English, whether it is dated with `valid_from`, who may change it). From it come:
- the **validation** used by file import, config export/import (3.7) and the settings screens: one set of rules, so screen and file can't disagree;
- the **settings forms** (switches, selects, date fields), generated, so a new setting needs only a schema entry;
- the **help texts** and error messages, translated.

| Configuration | Screen |
|---|---|
| `company.yaml`: VAT, fiscal year, GoBD mode, locale, banks | grouped forms ("Steuern", "Geschäftsjahr", "Banken", …) |
| modules | switches with dependency hints (Nebenkosten needs Mietverwaltung) |
| chart of accounts (3.1) | searchable table: add, rename, deactivate, report position, system role |
| tax code file (3.6) | codes with rate periods as a timeline, "neuer Satz ab …" |
| rules, contracts, dashboard | their own editors (E, C7, L) |

**Layout:** "Firmen" is only for choosing: a click on a company switches to it and opens its settings; everything about one company, also its logo, is in its own sections, with a company picker above them. One screen "Einstellungen" with the sections at the side, one shown at a time: "Firmen" (general) and, for the company in use, Firma, Darstellung, Buchführung, Umsatzsteuer, Bankkonten, Module, Buchungskategorien, Kontenrahmen, Steuerschlüssel, Export und Import. The `company.yaml` sections are one form: entries stay when the section changes and are checked and saved together.

Comfort:
- Dated settings ask **"ab wann?"** and show their history as a timeline.
- Every save shows a **preview of the change**; it is audit-logged.
- Every screen has **"Datei anzeigen / exportieren / importieren"**; an import shows the differences first.
- Settings the books depend on are **locked with an explanation**: rate periods with posted bookings, closed fiscal years, a chart in use (only additions and renames allowed).
- Only owners and admins can change settings; other roles see them read-only.

Phases: schemas and shared validation in **M1**; screens for company settings, modules, chart and tax codes in **M2**; timeline and file compare in **M6**.

Tests: every schema's form and file import accept and refuse the same inputs (property test with generated configs); locked settings can't be changed through the screen or the API; a save without changes writes no audit entry.

### C. Bookkeeping (Buchführung)
| # | Feature | Phase |
|---|---|---|
| C1 | Booking dialog in "Mein Geld" style: date, amount, counter-account by name search, tax code. The system creates Soll/Haben lines | MVP |
| C2 | Expert mode: classic Soll/Haben grid, Splitbuchungen | MVP |
| C3 | Automatic USt/VSt split from tax codes (19%, 7%, 0%, §13b, ig. Erwerb/Lieferung) | MVP |
| C4 | Drafts → post (Festschreibung); posted entries are immutable | MVP |
| C5 | Storno (reversal) with a link to the original | MVP |
| C6 | Gapless sequence numbers per fiscal year | MVP |
| C7 | Recurring bookings (Miete, Leasing, Versicherung …) | MVP |
| C7a | **Verträge (contracts) like in Mein Geld:** every regular payment belongs to a contract with partner, amount, interval, start/end, notice period, next possible cancellation date, documents; detected automatically from bank imports ("this looks like a monthly contract") | MVP |
| C7b | Contract overview + widget: monthly/yearly fixed costs, upcoming payments, notice deadlines with reminders, missing or changed payments ("Miete März fehlt", "Versicherung +8 %") | MVP |
| C7c | **Cost objects and allocation tags** on booking lines: property/unit (`object_id`) and cost category (e.g. BetrKV categories for umlagefähige Nebenkosten). Recorded from the start so a Nebenkostenabrechnung for the first year is possible later | MVP |
| C8 | Booking templates (Buchungsvorlagen) | MVP |
| C9 | **Open items (OPOS) by matching:** an invoice posted on a Sammelkonto creates an open item (`open_item`: contact, document number, due date, amount). A payment is **its own posted entry**, never a "paid" flag on the invoice; it is matched to one or more open items through an allocation table (`payment_allocation`: payment line ↔ open item, amount), so partial payments, one payment for several invoices and Skonto (difference booked by the Skonto rule) work. Open/paid is derived from the allocations. Personenkonto view: open items and balance per Debitor/Kreditor | MVP (needed for Ist-Versteuerung) |
| C10 | Cost centers (Kostenstellen) | V1 |
| C11 | Foreign currency bookings | Later |
| C12 | Hash chain + verify command (GoBD) | MVP |
| C13 | Period lock (lock until date, e.g. after the UStVA is filed) | MVP |
| C14 | **Booking categories (Kategorien):** up to 5 categories per company, defined in the company config (name, allowed values or free text, active from/to), e.g. "Projekt", "Bereich", "Förderung". Every booking carries at most one value per category (per booking, not per line: a split booking has one value; per-line values can follow if needed). They are **annotations, not part of the posted record**: stored outside the hashed entry, editable at any time (also on posted entries in strict mode), every change goes to the change log and audit log (who, when, old → new). Journal, Kontoblatt, SuSa and search filter by them (done in M2); grouping the SuSa by category and category columns in exports follow with the reports and exports (M4). A removed category or value keeps its stored values (hidden; they come back with the definition) | MVP (M2) |
| C15 | **Batch editing (Stapelbearbeitung):** select many bookings in the journal or search result and change any field at once: date, text, account (also the Gegenkonto), tax code, amount split, contact, contract, cost object/category, categories (C14). A preview shows every resulting entry before anything is saved; the whole batch is applied in one transaction or not at all. How a change is applied is decided per entry by `GobdPolicy` only: **drafts** and entries in **relaxed** mode are changed in place (validated like new entries); **posted entries in strict mode** are corrected by an automatic **Storno + new corrected entry** (Umbuchung), both linked to the original and to the batch id; category changes (C14) never need a Storno. One batch can be undone as a whole (by the same rules). Built in M2: date, text, account replacement, tax code per account and categories, with preview, all-or-nothing and undo; M2.5 adds the Geschäftspartner (C18), set on the lines of one account or on all lines, or removed; changing amounts/splits, contract and cost object follows when those fields get their screens (modules later). Available in the journal and the Kontoblatt (select lines, then the batch icon in the header, which shows the number selected). The batch bar ("n Buchungen ausgewählt · Stapel bearbeiten · Auswahl aufheben") sits above the table and appears from two ticked bookings; checkboxes show on mouse-over, only ticked ones stay. | MVP (M2) |
| C16 | **Adjustable booking lists:** every list of bookings (journal, Kontoblatt, search results, inbox) lets the user show and hide columns, reorder them by drag and drop (or keyboard), change widths and sort. Available columns include number, dates, text, Soll/Haben accounts with names, amounts, tax code, tax amount, contact, contract, cost object, Beleg, status, posted by/at, and every booking category (C14). Layouts are saved per user and per list ("Spalten zurücksetzen" restores the default); several named views per list are possible ("Prüfung", "Kurz"). Stored in the browser until logins (M6), then in the user's settings | MVP (M2) |
| C16b | **One search field for lists:** the journal (and later every booking list) has a single search box that searches **every column**: number, date (ISO and TT.MM.JJJJ), booking and line texts, account numbers and names, tax codes, amounts as typed (119,00 · 1.190,00 · 119.00), Geschäftspartner (name and number) and category values; every word must match. The detailed filters (account, date range, amount range, partner, categories) open only on demand behind "Filter", which shows how many are active and can reset them The same search field is on the Kontoblatt (text, number, date, counter-accounts, partner, amounts) and the SuSa (account number, name, amounts; also inside the tree). The journal has the same period picker as SuSa and Kontoblatt (whole year, quarter, month, own range) instead of separate date fields. Header of every list: search field, period, "Filter" (count of set filters, reset). Behind "Filter": journal account/amount/partner/categories; Kontoblatt amount/partner/categories; SuSa categories ("Konten" is its own icon dropdown). All list headers use the same icons: Filter (count, × to reset), Stapel bearbeiten (count), Spalten (column editor with saved views), "+" (journal: new booking; Kontoblatt: book on this account; SuSa: new account). | M2.5 |
| C20 | **Booking lists, the same everywhere (journal, Kontoblatt):** the row icon (and, in multi-line mode, a click) opens a **drawer from the right** with the booking: in relaxed mode (where `GobdPolicy` allows a change; the server marks such bookings `editable`, the screens never check the mode) the expert grid for detailed editing, otherwise lines, categories and Storno. **Editing in the row** (relaxed only) via the ✎ icon: date, text, and for two-line bookings amount (gross) and accounts; Enter saves, Escape cancels; the number stays. Row icons and the batch checkboxes appear on mouse-over (checkboxes stay visible once something is selected). **App-wide display settings** (Einstellungen › Darstellung): one line per booking or multi-line (one line per account, drawn as in the booking details and sorted into the table's columns: account under Soll or Haben (Kontoblatt: Gegenkonto) with its tax code, amount under Betrag (Kontoblatt: Soll/Haben), partner and line text in theirs; while the account lines are shown the booking row keeps only number, date, text and total or balance; the Kontoblatt's own account, and the journal's filtered account, are shown in the accent colour). In one-line mode a click on a booking unfolds its accounts the same way; the drawer opens from the row icon; Soll and Haben as two columns (balances with S/H) or one "Betrag" column with + (Soll) and − (Haben). Negative amounts are red everywhere. The booking grid itself keeps Soll and Haben for entry. In strict mode the drawer offers "Korrigieren": the same grid, saved as Storno + corrected new entry (one-booking batch, undo in the batch history). Account names in the main rows, the account lines and the drawer open their Kontoblatt (middle-click or Ctrl+click: new tab). With the accounts shown (unfolded, multi-line, or a split booking), the row edit puts inputs on every account line: account, amount and line text (tax lines are computed by the core). | M2.5 |
| C17 | **VAT only where the company has VAT:** whether a company is subject to Umsatzsteuer is part of its configuration (3.6, `vat.enabled` with `valid_from`, set in the setup wizard and the settings). On a booking date without VAT, every booking screen hides the tax fields (simple dialog, expert grid, batch editing, list columns, rules) and books without tax; the core refuses any tax code on such a date. UStVA and VAT reports are hidden for such companies and periods A company whose VAT is off on every date sees no tax fields, columns or screens at all (journal, Kontoblatt, chart, batch editing, account search, tax codes); the VAT setting stays in the company settings so VAT can be switched on later. | MVP (M2, completed in M2.5) |
| C18 | **Geschäftspartner and Personenkonten (Debitoren/Kreditoren):** **UI speaks the owner's language** (Kunde, Lieferant, Rechnung, Beleg, offen/bezahlt); **the core stays strict double entry** (Soll/Haben, Sammelkonten, Storno). (1) **A contact is only a master-data record** (`party`: name, roles customer/supplier/…, IBAN, address); creating one assigns no account number, and the user never chooses or edits a Personenkonto number. (2) **Lazy Personenkonten:** the first time a contact is posted on a **Sammelkonto** (chart role `forderungen_ll` → Debitor, `verbindlichkeiten_ll` → Kreditor), the posting assigns the next free number of the chart's range (`personal_accounts` in the chart manifest, e.g. SKR04 Debitoren 10000–69999, Kreditoren 70000–99999) in the same transaction; the number is fixed from then on and audited. (3) **Hauptbuch/Nebenbuch:** Personenkonten are not Sachkonten; they are a sub-ledger of the Sammelkonto: a Personenkonto's balance is the sum of the Sammelkonto lines carrying that contact; the general ledger (SuSa, Bilanz) only sees the Sammelkonto. (4) **Sofort bezahlt vs. auf Rechnung** in the simple booking dialog: "Sofort bezahlt" books directly against bank/cash (receipt, cash sale; the contact is an optional reference, no Personenkonto); "Auf Rechnung" books against the Sammelkonto, needs a contact and creates its Personenkonto. (5) The contact on a line is part of the posted record (hash chain): renaming shows on all bookings (only the id is stored), but changing which contact a posted line has goes through Storno + new entry in strict mode. Screens: contacts list (search, Kunde/Lieferant filter, create, edit, deactivate; delete only when unused; numbers read-only), contact field in the booking dialog (simple: whole booking; expert: per line), column "Geschäftspartner" with Debitor/Kreditor badge in journal, Kontoblatt and search (C16), filter by contact, contact in batch editing (C15); Personenkonto view (Nebenbuch Kontoblatt with balance) with open items (C9). From M3 the bank import fills the contact from the Auftraggeber/Empfänger (by IBAN, then name; rules can set it) **Personenkonto view (built in M2.5):** a Debitor/Kreditor number can be chosen in the Kontoblatt like an account; it shows the contact's lines on the Sammelkonto (Nebenbuch) with running balance, drawer, editing and batch; "+" books on the Sammelkonto with the contact; the partner list shows each Personenkonto's Saldo for the fiscal year and links to it; the Saldenliste per contact adds up to the Sammelkonto (Abstimmung). Open items per invoice follow in C9. | M2.5 |
| C19 | **Tabs and menu management:** open several views as **tabs** at the top of the work area, e.g. three Kontoblätter for different accounts, a journal search and the SuSa side by side; each tab keeps its own state (account, period, filters, scroll), can be renamed, reordered, duplicated ("Tab duplizieren": same view with all settings, e.g. a second SuSa with another Gliederung), closed, and is restored after a reload; middle-click or Ctrl+click on a link opens it in a new tab; the Kontoblatt has "In neuem Tab öffnen" (↗) from the SuSa; tabs are kept per company; F2 renames, Alt+←/→ moves, Delete closes a focused tab. **Menu:** one fixed **standard menu** (all screens, not changeable, always available) and one **personal menu** the user arranges: choose and order entries, add saved views (e.g. "Kontoblatt 1200 Bank", "Journal: offene Lieferanten"); switch between standard and personal in the side menu. Stored in the browser until logins (M6), then per user Not yet: groups in the personal menu, "open in new tab" from the journal. | M2.5 |

### D. Bank (FinTS) and import
| # | Feature | Phase |
|---|---|---|
| D0 | **Bank profiles as data files** (`data/banks/<bank>.yaml`: BLZ, CSV/CAMT preset; FinTS URL and TAN methods added with FinTS). First: **GLS Bank, DKB, ING**. Enabled per company in the config (3.6) | MVP (file import part) |
| D1 | **FinTS 3.0 PIN/TAN** sync of balances and transactions (CAMT or MT940 over FinTS) | V1 (M10) |
| D2 | **Decoupled SCA** (approve in the banking app; pushTAN), plus chipTAN/photoTAN entry dialogs | V1 (M10) |
| D3 | Bank setup wizard: search by BLZ/BIC from the bank directory, auto-detect the FinTS URL, choose the TAN method in plain language | V1 (M10) |
| D4 | Clear error messages in German that say what the user has to do ("Bitte in der App bestätigen", "PIN gesperrt"), not raw FinTS return codes | V1 (M10) |
| D5 | Fallback adapter: AqBanking via `aqbanking-cli` (separate process) for banks where python-fints fails | V1 (M10, if needed) |
| D6 | **File import** (the MVP's only bank path): CAMT.053/.052 (zip), MT940, CSV with column mapping presets (GLS, DKB, ING first; others as data files). Also a watched import folder (done; imports without a preview). **First version in M3:** screen "Bank" with preview → import, one transaction per account movement (collective bookings are not split), EUR only. The ING layout still has to be compared with a real export (`verified: false`, shown as a hint). **Own import configurations:** an unknown CSV is set up on the Bank screen (sample file → separator, formats, columns → live preview → save), kept per company, and saved as or loaded from a YAML file in the format of `packages/data/banks/*.yaml`; the config export (3.7) has to include them. When the reading of a bundled layout changes, give it a new layout id, because duplicate detection compares transactions by layout. | MVP |
| D7 | **Duplicate detection across all imports and sources** (file now, FinTS later): see D7 details below | MVP |
| D7a | **Balance check:** where the file contains opening/closing balances (CAMT, MT940, most CSV), PayDay checks start balance + transactions = end balance and that it continues the last imported balance; a gap or overlap in the date range is shown ("Lücke 03.–07.04.") | MVP |
| D7b | Import history per bank account: which file, period, number of new / duplicate / uncertain transactions; an import can be undone as long as none of its transactions is posted | MVP |
| D8 | Scheduled sync (desktop: on start and every N hours; web: job) | V1 (M10) |
| D9 | PayPal / Stripe CSV import as virtual bank accounts | V1 |
| D10 | SEPA transfers (sending payments) | Later |
| D11 | PSD2 aggregator adapter (e.g. finAPI / GoCardless) as an optional paid connector | Later |

**D7 details: how duplicates are recognised**
1. **Bank IDs first:** if the source has a unique bank reference (CAMT `AcctSvcrRef`/`NtryRef`, End-to-End-ID, some CSVs have a transaction ID), that decides. References are compared together with date and amount, because some banks and senders use one twice; `NtryRef` is not used (only unique inside one file); the End-to-End-ID only between different formats. If everything is equal except the bank reference, and the stored transaction is not in the new file, the user is asked.
2. **Otherwise a fingerprint:** account IBAN + booking date + value date + amount + counter-IBAN + normalised purpose text (spaces, case, line breaks and bank-specific prefixes removed).
3. **Identical twins** (e.g. two equal card payments on one day) are kept apart by an occurrence counter: the 2nd identical transaction in a file is a new transaction only if the existing data has fewer than 2 of them.
4. **Fuzzy check for different formats of the same transaction** (CSV vs. CAMT now, CSV vs. FinTS later, where the texts differ): same account, amount and date ± 2 days with a similar counterparty → not imported automatically but shown as **"mögliches Duplikat"** for a one-click decision.
5. Pending/unbooked card transactions (vorgemerkt) in CSVs are skipped by default, because the bank changes them later.
6. Duplicates are never deleted silently: the import report lists them.

Tests: the same file twice → 0 new; overlapping files (Jan–Mar, then Feb–Apr) → only April is new; two identical payments on one day stay two; the same month as CSV and CAMT → no duplicates, fuzzy cases flagged; a balance gap is reported; undoing an import removes exactly its transactions.

### E. Rules (Regeln) and automation
**Decided 2026-12-28:** rules are not part of the bank import. They come later as **one general feature** that works the same for bank import, FinTS and manual booking (and the other sources in E6a); the milestone is still open. Until then the import books against the account "Unzugeordnet" (E6) and the user assigns the Gegenkonto in the journal; the rules will do that later. A first version tied to the bank import was built and taken out again; it is in the git history (commit 8ffcc20) as a starting point.

| # | Feature | Phase |
|---|---|---|
| E1 | Rule editor: conditions on counterparty name, IBAN, purpose text (contains / regex), amount range, sign, bank account | MVP |
| E2 | Actions: counter-account, tax code, booking text template, cost center, split by percentages, attach tag | MVP |
| E3 | Priorities and "stop after match"; preview: "this rule would hit 37 past transactions" | MVP |
| E4 | "Create rule from this booking" in one click | MVP |
| E5 | Learning suggestions: when the same counterparty was booked the same way 3 times, propose a rule | V1 |
| E6 | Inbox workflow: unmatched → proposed → confirmed. Batch confirm **Done in M3 without rules (screen "Bank"):** the import books every new transaction itself, bank account against **"Unzugeordnet"** (chart role `unzugeordnet`; SKR04 default 3630), without tax. **Decided 2026-12-28:** GoBD relaxed posts at once, strict saves drafts (`GobdPolicy.postsImports`), because a posted entry would need a Storno when its Gegenkonto is assigned; what can't be posted (closed year, locked period) waits as a draft too. The Gegenkonto is assigned in the journal (batch editor), drafts are posted one by one or together. A company set up before the role existed gets it with its next import; a chart without the role imports without booking. **Double bookings:** a transaction with the same bank account and amount as a booking or draft made by hand (10 days) is not booked; it stays under "Offene Umsätze" until it is linked to that booking (no new entry) or booked all the same. A Storno, deletion or discarded draft opens the transaction again, Storno + new keeps it linked. **Undo** removes the import with its bookings while none of them was changed. Splitting loan instalments into Zins and Tilgung from the purpose was built (8ffcc20) and comes back with the rules. "Proposed" comes with the general rules | MVP |
| E6a | **Rules run on every incoming item**, whatever its source: bank file import, watched folder, (later) FinTS sync, e-invoices, documents added to the inbox, recurring bookings. Each proposal shows which rule matched and why | MVP |
| E6b | Re-run rules on the inbox after a rule changes; rule hit statistics; optional auto-post for rules marked "trusted" (still logged, and only for drafts in GoBD strict) | MVP |
| E6c | Rules on documents: match a document (filename, folder, text of e-invoice) to a bank transaction or booking by amount, date window and counterparty → link proposal | MVP |
| E7 | Optional LLM suggestion for unknown transactions (off by default, opt-in, data-privacy note) | Later |

### F. Belege (documents)
| # | Feature | Phase |
|---|---|---|
| F1 | Upload/drag-and-drop any file (PDF, images, XML, office files), attach to one or more bookings | MVP (done) |
| F2 | **Internal archive:** content-addressed (SHA-256), immutable; retention 10 years. Files lie in `PAYDAY_DOCUMENTS_DIR`, outside the database: a backup needs both | MVP (done; retention period with the archive rules) |
| F2a | **Link files anywhere on the file system** (local disk, mounted NAS/SMB share) without copying: PayDay stores path + hash and checks them (status ok / changed / missing, with a "find moved file" search by hash) | MVP (done) |
| F2b | **Nextcloud** via WebDAV (app password): browse and link files, or store new uploads there; same hash check | MVP |
| F2c | Archive policy per company: in GoBD strict mode, a linked file gets an **archived copy** in the internal store at posting time (so a later change or deletion outside PayDay can't break the books); in relaxed mode linking only is allowed | MVP (done) |
| F2d | Document browser: list/filter by date, booking, account, counterparty, status, "without booking", "booking without document" | MVP (done) |
| F2e | **Document export by period:** all documents whose booking date, document date or posting date lies in a chosen range (also filtered by account, bank account, tag, with/without booking) → zip or folder, with structured file names (`2026-03-14_1234_Lieferant_119,00.pdf`) and an index CSV/ODS that lists document ↔ booking. Same function writes to a local folder or a Nextcloud folder | MVP (done as a zip by period and account; other filters and target folders open) |
| F2f | Document export is part of the year report package (J8): the year's documents + index | MVP |
| F2g | **Arranging documents:** a tree of own folders (only in PayDay, files are not moved; removing a folder keeps its content), a name instead of the file name, a main contact plus further addresses. The screen shows tree or list, preview and details side by side; these panes can be moved, resized and hidden (kept in the browser until user settings, M6). Journal, drafts and Kontoblatt show how many documents a booking has. In the UI they are called "Dokumente", not "Belege"; index.csv of the export keeps its columns | MVP (done) |
| F6 | **Paperless-ngx** connector: link documents from Paperless by ID, use its tags/correspondents/dates for matching, push documents from PayDay to Paperless, open in Paperless | V1 (M11) |
| F3 | E-Rechnung reading: ZUGFeRD/XRechnung → booking proposal (amount, tax, supplier) | V1 |
| F4 | OCR of paper receipts → proposal | Later |
| F5 | Watched folder (local or Nextcloud) → documents land in the inbox; e-mail inbox import later | MVP (local folder done, Nextcloud open) / Later (e-mail) |

### G. Taxes
| # | Feature | Phase |
|---|---|---|
| G0 | **VAT configuration** per company (3.6): on/off, Soll/Ist, filing period, Dauerfristverlängerung, special cases | MVP |
| G1 | UStVA calculation by Kennzahlen (monthly/quarterly/yearly, Soll or Ist) + PDF/CSV | MVP |
| G2 | UStVA sending via ERiC/ELSTER | V1 (prepare the interface in the MVP) |
| G3 | Zusammenfassende Meldung (ZM) calculation | V1 |
| G4 | Umsatzsteuer-Jahreserklärung values | V1 |
| G5 | Tax rate history by date (e.g. temporary rate changes) | MVP |

### H. Assets (Anlagenbuchhaltung)
| # | Feature | Phase |
|---|---|---|
| H1 | Asset register; linear AfA, pro rata temporis by month | MVP |
| H2 | GWG (≤ 800 € net) immediate write-off, Sammelposten option | MVP |
| H3 | Automatic year-end AfA bookings | MVP |
| H4 | Asset disposal (sale/scrapping) | V1 |
| H5 | Anlagenspiegel (asset schedule) report | V1 |

### I. Year closing (Jahresabschluss), normal
| # | Feature | Phase |
|---|---|---|
| I1 | **Closing wizard** with a checklist: all transactions booked? bank balances match? UStVA filed? AfA run? | MVP |
| I2 | Prepared closing bookings: AfA, Rechnungsabgrenzung (ARAP/PRAP), Rückstellungen (e.g. Abschlusskosten, Steuerberater, Aufbewahrung), Körperschaftsteuer/Gewerbesteuer provision (amount entered by the user) | MVP |
| I3 | Close the GuV accounts → Jahresüberschuss/-fehlbetrag | MVP |
| I4 | Lock the fiscal year (no more bookings, hash sealed) | MVP |
| I5 | **Saldovortrag**: open the next year with opening balances. Profit goes to Gewinnvortrag / Bilanzgewinn | MVP |
| I6 | Gewinnverwendung (Ausschüttung, Vortrag, Rücklage) bookings | V1 |
| I7 | Re-open a year (only before final lock, with audit log) | MVP |

### J. Reports and exports
| # | Feature | Phase |
|---|---|---|
| J1 | Summen- und Saldenliste (SuSa). Flat list of accounts with bookings, or (checkbox, remembered) **all accounts of the company's chart as a tree**: groups (Kontenklassen …) come from the chart's `groups` in `manifest.yaml` (longest number prefix; without groups by first digit), group rows show the sums and can be collapsed, accounts without bookings show zeros. **"Konto anlegen"** directly from the SuSa (same checks as the chart screen, B2). Rows are tinted with the account colour (B2b). Click opens the Kontoblatt **Two separate filters:** "Konten" (with bookings / with a balance / all accounts of the chart) and "Gliederung" (list / Kontenklassen / Bilanz-GuV / EÜR); both kept per tab. Structures: (1) by account number, Kontenklasse (1st digit) › Kontengruppe (2 digits) › Untergruppe (3 digits) › Konto. SKR04 class and group names are in our own words in the repository; Untergruppen are named from the installed DATEV list (git-ignored). (2) By Bilanz/GuV position (HGB § 266 / § 275): side › position › account, the position being the account's own or from the chart's number ranges. (3) By EÜR line (B7). Headings come from the layout files. Accounts that change side with their balance (overdrawn bank, VAT clearing) are placed by the report engine in M4; the tree shows the position from the ranges. Existing accounts can be edited from their SuSa row (✎). Header in one row: search, period, "Konten" and "Gliederung" as icon dropdowns, "+" for a new account; "Filter" (categories) only when the company has categories. | MVP |
| J2 | Kontoblatt / Journal **Header icons:** "+" Buchen auf diesem Konto (expert grid, account prefilled; the Kontoblatt updates at once), ✎ Konto bearbeiten, Stapel bearbeiten, Spalten. The account is chosen in the Kontoblatt's title (its name, then ⇄ change and ✎ edit shown on mouse-over, and "+" to book on it; no second picker); the header carries the account colour. The table ends in a bold sum line (Soll, Haben or Betrag, closing balance); no separate opening-balance text. | MVP |
| J3 | **GuV** per §275 HGB (Gesamtkostenverfahren), with prior-year comparison | MVP |
| J4 | **Bilanz** per §266 HGB, size class small/micro (§267/267a), with prior year | MVP |
| J5 | BWA (short, monthly) | MVP |
| J6 | **Automatic PDF export** (Typst, company letterhead) for SuSa, GuV, Bilanz, BWA, Journal | MVP |
| J7 | **Automatic ODS export** (plus XLSX/CSV) with the same data | MVP |
| J8 | "Report package": one click creates PDF + ODS of everything for a year/period into a folder or zip | MVP |
| J9 | **DATEV export** (EXTF Buchungsstapel + Stammdaten) for the Steuerberater. Kept DATEV-ready in the data model from the start: BU-Schlüssel mapping per tax code (in `packages/data`), Gegenkonto, **Belegfeld 1** (document / invoice number on the entry), Personenkonten as Debitoren/Kreditoren, SKR03/SKR04 mapping by role | MVP |
| J10 | GoBD data export (GDPdU / "Z3" format: index.xml + CSV) for a tax audit | V1 |
| J11 | Anlagenspiegel | V1 |

### K. E-Bilanz (prepared, not implemented)
| # | Feature | Phase |
|---|---|---|
| K1 | Every account has a taxonomy position (HGB taxonomy, version per year) in `packages/data` | Prep |
| K2 | Core calculates a "taxonomy values" dataset (position → amount) from the closed year | Prep |
| K3 | `EBilanzExporter` interface + GCD (company master data) fields in the company model | Prep |
| K4 | XBRL generation and ERiC sending | Later |

Until K4 exists, the Steuerberater takes over via the DATEV export (J9).

### L. Overview and comfort (Mein Geld style)
| # | Feature | Phase |
|---|---|---|
| L1 | Dashboard with configurable widgets (drag, resize, persist layout) M2.5 has a fixed overview (balances, result, month chart, drafts, latest bookings); dragging and resizing widgets follows. | MVP |
| L2 | Widget: bank balances and liquidity total First version in M2.5: bank and cash balances (from the money accounts) and the total, linked to their Kontoblatt. | MVP |
| L3 | Widget: Umsatz / Kosten / Ergebnis this month and year, vs. last year First version in M2.5: year and month to date, compared with the same stretch of the previous fiscal year. | MVP |
| L4 | Widget: cost categories donut (by GuV position or tag) | MVP |
| L5 | Widget: cash flow chart (12 months), forecast from recurring bookings First version in M2.5: Umsatz and Kosten per month of the fiscal year as bars; the forecast follows with recurring bookings. | MVP |
| L6 | Widget: inbox ("12 Buchungen warten auf Bestätigung") | MVP |
| L7 | Widget: tax calendar (next UStVA due, USt-Zahllast estimate) | MVP |
| L8 | Widget: open items (Debitoren/Kreditoren) | V1 |
| L9 | Global search (Cmd/Ctrl-K) across bookings, accounts, counterparties | MVP |
| L10 | Keyboard-first booking entry, undo for drafts | MVP |
| L11 | **Translations:** all UI text in translation files (react-i18next, ICU format), German first, English second; each user picks a language; numbers and dates by locale; community translations via the open-source repo. Bilanz/GuV for filing stay German (§244 HGB requires German); translated reports are marked "Übersetzung, nur zur Information" | MVP (German + English) |
| L11a | Dark mode | MVP |
| L12 | Budget / plan vs. actual | V1 |

### M. Platform
| # | Feature | Phase |
|---|---|---|
| M1 | Desktop installers in this order: **Linux** (AppImage/deb) in the MVP, then **Windows** (msi), then **macOS** (dmg) | Linux MVP; Windows V1; macOS V1+ |
| M2 | Auto-update | V1 |
| M3 | **Web version** (Docker compose: server + Postgres + reverse proxy) with logins (passkeys/TOTP) for the people in the company | MVP |
| M3a | **Docker dev environment** (see 9a) | MVP (M0) |
| M5 | **Open source on GitHub** (AGPL-3.0), CI with GitHub Actions | MVP (M0) |
| M4 | Desktop ↔ server: **remote mode** (desktop uses the server directly) in M6; **offline drafts** sync in M12 (see 3.12) | M6 / M12 |

---

## 4. Bank integration: FinTS, what is current?

- **FinTS 3.0 with PIN/TAN is still the standard** way for third-party software in Germany to access business bank accounts directly. Since PSD2, banks require SCA. **Decoupled** (approve in the app) is now common and has to be supported well.
- **Product registration:** the Deutsche Kreditwirtschaft requires a free **FinTS Produktregistrierung** (product ID). Apply early, because some banks reject unregistered clients.
- **PSD2 XS2A APIs** (Berlin Group) exist, but every bank group implements them differently and access needs a BaFin licence (AISP) or an aggregator. That's why FinTS is the primary path, with an aggregator as an optional paid connector (D11).
- **Library decision: python-fints first, AqBanking as fallback.**

  | | python-fints | AqBanking | own TypeScript client |
  |---|---|---|---|
  | Maturity | good, widely used, decoupled TAN supported | very mature (used by GnuCash, KMyMoney) | would have to be written; JS libraries are small and less maintained |
  | Integration | clean Python API, structured data, easy to wrap in a small service | C library; from our app only via `aqbanking-cli` and parsing its output, or C bindings | native |
  | Interactive TAN flow (wizard, live status, polling) | easy: we control every step | hard: the CLI expects a terminal; its own dialogs | easy |
  | Platforms | Linux/Windows/macOS (packaged with the sidecar) | Linux easy, Windows possible, macOS painful | all |
  | Licence | LGPL | GPL (fine, PayDay is open source) | ours |

  **Recommendation: python-fints** in a small **bank worker** (`packages/bank-worker`, Python, FastAPI, about 1–2k lines). The TS server calls it over localhost HTTP; the desktop app bundles it with PyInstaller, Docker runs it as its own container. This keeps the user-friendly wizard possible, which AqBanking makes hard. AqBanking stays the fallback (D5) for a bank python-fints can't handle. Writing our own FinTS client is not worth it.
  - **First step in M10 is a spike:** connect GLS, DKB and ING with python-fints using your real accounts (balance + 90 days of transactions + one decoupled TAN approval). Record the dialogs (without secrets) as test fixtures. If a bank fails, try AqBanking for that bank before going on.
  - Expected TAN methods (verify in the spike): GLS Bank via Atruvia/VR-Banking FinTS with SecureGo plus; DKB with approval in the DKB app; ING with approval in the ING app. All three are decoupled (approve on the phone).
  - **FinTS product ID:** register your own (free); it is stored in the local configuration, never in the public repo.
  1. **Always available:** CAMT/MT940/CSV file import, with presets for GLS, DKB and ING.
- **The usability improvements over AqBanking/Hibiscus:**
  - A wizard with 3 steps: choose bank (search) → login → choose TAN method (with a picture/description).
  - Clear progress and status ("Warte auf Freigabe in der App … 0:42"), cancel button, automatic polling for decoupled SCA.
  - Cache the BPD/UPD (bank and user parameters). Ask for the TAN only when the bank requires it (90-day rule).
  - Every FinTS return code is mapped to a German message with a suggested action.

---

## 5. Year-closing flow (detailed)

1. **Precheck:** no drafts or unconfirmed inbox items in the year. Every bank account's book balance equals its bank balance on 31.12. Every UStVA is filed or locked. The hash chain verifies.
2. **AfA run:** generates the depreciation bookings for all assets (draft → review → post).
3. **Abgrenzungen and Rückstellungen:** guided forms that create the bookings (e.g. "Rückstellung Jahresabschlusskosten 2.500 €").
4. **Tax provision:** the user enters KSt/SolZ/GewSt amounts (from the Steuerberater or an estimate). PayDay books them to the provision accounts.
5. **Preview:** GuV, Bilanz and SuSa as PDF. Check: Bilanz Aktiva = Passiva.
6. **Close:** book GuV accounts → Jahresergebnis. Seal the year (status `closed`, final hash stored in the closing record).
7. **Carry forward:** create the next year with opening balances (EB-Werte). Jahresergebnis → Gewinn-/Verlustvortrag (or Gewinnverwendung in V1).
8. **Report package (J8):** PDF + ODS + DATEV export are produced automatically into `Exports/<Jahr>/`.

---

## 6. MVP roadmap

Estimates assume one developer working with Claude Code. "Weeks" means focused part-time-to-full-time work, and are estimates.

| Milestone | Content | Exit criteria | Est. |
|---|---|---|---|
| **M0 Foundation** | GitHub repo (AGPL-3.0), monorepo, CI, Docker dev environment, Money type, DB schema with tenant/company + RLS, sync-ready IDs/change log (3.12), migrations, i18n setup; all tools run inside Docker (9a) | CI green; `docker compose -f compose.dev.yml up` starts everything; empty app opens in the browser | 1–2 wk |
| **M1 Ledger core** | accounts, chart file import/export + SKR04 file, company config (VAT, fiscal year, modules), config schemas (3.13), contacts, module interface, journal entries, posting, Storno, sequence numbers, hash chain, tax codes, period lock | property tests: every posted entry balances; tampering is detected | 2–3 wk |
| **M2 Booking UI** | theme tokens (one theme file, chosen direction "Warm + Dicht"), setup wizard, settings screens (3.13), booking dialog (simple + expert), journal, Kontoblatt, SuSa, search, booking categories (C14), batch editing (C15), adjustable list columns (C16), companies in the settings with menu selection and logo (A3b, A3c) | a full month of manual bookings is possible | 2 wk |
| **M2.5 UI/UX** | before the M3 screens: contacts, Personenkonten and the "Geschäftspartner" column (C18); tabs and a standard + personal menu (C19); SuSa tree of all accounts with "Konto anlegen" (J1), account colours (B2b), one search field for lists (C16b); partners in the fixture companies; a consistent screen pattern used by all later screens (page header, panels, tables, forms, preview → save, error and empty states, keyboard use) (written down in docs/UI.md; shared components in packages/ui/src/components, e.g. SaveFlow for preview → save; checked on every screen by ui-checklist.spec.ts); all texts in the app language (core error messages translated: the core sends `code` + `params` with its English text, the screens show `issue.<code>` in German or English; date fields in the app's format: TT.MM.JJJJ in German, ISO accepted, value stays ISO) — done; side menu with many companies (limit and overflow, company deletion when empty); setup wizard tidied (VAT step); overview page with first useful content; further items from the owner's list, agreed before building | every screen passes one UI checklist (language, errors, empty states, dark mode, keyboard, narrow window); a booking with a Geschäftspartner is entered, shown in the journal column and filtered by it | 1–1.5 wk |
| **M3 Import + documents** | CAMT/MT940/CSV import (GLS/DKB/ING presets), watched folder, dedupe, new transactions booked on "Unzugeordnet" (rules come later as a general feature, see E); documents: internal archive, file-system links, Nextcloud, matching, export by period; config export/import | the anonymised GLS statement is imported and booked completely (on "Unzugeordnet"), the bank account matches the statement; document export of a quarter matches the expected index | 3 wk |
| **M4 Reports + exports** | GuV, Bilanz, BWA, UStVA calc; Typst PDF; ODS; DATEV EXTF; report package | golden tests pass; DATEV import is accepted by the Steuerberater | 2–3 wk |
| **M5 Assets + year closing** | Anlagen module, Verträge module (C7a–c), AfA, closing wizard, Saldovortrag, E-Bilanz mapping prep | the golden sample company closes 2 consecutive years correctly | 2–3 wk |
| **M6 Dashboard + web + polish** | widgets L1–L7, keyboard flows, dark mode, English translation, backups, web logins and roles, production Docker setup, Tauri desktop shell + Linux installer, desktop remote mode | several people use the web version daily; Linux AppImage/deb works locally and in remote mode | 3–4 wk |

**After the MVP (fixture-tested), real data starts:**

| Milestone | Content | Exit criteria | Est. |
|---|---|---|---|
| **M7 Import from other software** | importer interface + wizard, GnuCash, DATEV, generic CSV journal (3.8) | fixture files of each source import with a matching trial balance | 2–3 wk |
| **M8 Direktkredite module** | DKV2 functionality as a module (3.9), DKV2 importer | interest results equal DKV2's for the fixture database; module balances reconcile with the ledger | 3–4 wk |
| **M9 Rental module** | Mietverträge, Sollstellung, Kaution, Nebenkostenabrechnung, importer (3.10) | the fixture house's Nebenkostenabrechnung equals the hand-calculated values | 4–5 wk |
| **M10 FinTS** | spike with GLS/DKB/ING (9c), python-fints bank worker, decoupled TAN, setup wizard, scheduled sync, encrypted secrets, AqBanking fallback if needed | sync works against GLS, DKB and ING + the fints-mock; FinTS and file import of the same period agree | 3–4 wk |
| **M11 Paperless-ngx** | connector (F6) | documents from a Paperless test instance (in Docker) link and match | 1 wk |
| **M12 Offline drafts sync** | desktop records drafts/imports/documents offline, uploads them; master data synced down; posting only on the primary server (3.12) | a day of offline work on the desktop arrives complete on the server, no duplicates, no number conflicts | 3 wk |

**MVP total (M0–M6, without FinTS): about 14–17 weeks.** The MVP is complete when **every function works with the test fixtures** (7.3); real bank access comes after that. It's realistic to run the first real fiscal year in parallel with the Steuerberater (both books are compared monthly), then switch.

**V1 (after the MVP), in this order:** import from other software (M7), Direktkredite (M8), rental module (M9), FinTS (M10), Paperless-ngx (M11), offline sync (M12), then ELSTER/ERiC UStVA sending, ZM, E-Rechnung import, Anlagenspiegel, Gewinnverwendung, GoBD Z3 export, Windows installer, auto-update.

**Later:** E-Bilanz XBRL + ERiC, OCR, LLM suggestions, sync, SEPA payments, aggregator connector.

---

## 7. Test strategy

Testing is the main protection against legal and money errors. Every milestone is "done" only when its tests exist and pass.

### 7.1 Test layers
| Layer | Tool | Scope |
|---|---|---|
| Unit | Vitest | everything in `packages/core`, rules engine, parsers |
| Property-based | fast-check | ledger invariants with random bookings |
| Golden / snapshot | Vitest + fixtures in `tests/fixtures/` | full sample companies → expected SuSa, GuV, Bilanz, UStVA, DATEV CSV |
| Parser fixtures | real (anonymised) CAMT/MT940/CSV files per bank | import correctness and dedupe |
| FinTS | recorded-dialog mocks (message fixtures) + optional live tests behind an env flag | protocol, TAN flows, error mapping |
| Integration | server + SQLite in a temp dir; the same suite on Postgres (Testcontainers) | services, migrations |
| E2E | Playwright (web build) | setup wizard → import → rule → close the year → export |
| Export validation | PDF text extraction (pdf-parse), ODS re-read (SheetJS), DATEV format validator | the exports contain the right numbers |

### 7.2 Required test cases (per area)

**Ledger (M1)**
- Every posted entry has Σ debit = Σ credit (property test with 10,000 random entries).
- Σ of all account balances = 0 at any point in time.
- A posted entry cannot be updated or deleted (DB trigger + service test).
- Storno creates an exact mirror entry; the balance returns to the previous value.
- Sequence numbers are gapless per fiscal year, also with concurrent posts.
- Hash chain: changing any byte in the DB makes `verify` fail and report the first broken entry.
- Booking into a locked period or a closed year is rejected.
- Money: rounding of 19% VSt on 0.01 … 1,000,000.00 € (gross → net/tax) has the same results as the reference table; no float anywhere (lint rule).

**Tax (M1/M4)**
- Each tax code produces the right lines (e.g. 119 € gross, VSt19 → 100 expense + 19 VSt / 119 bank).
- §13b reverse charge: USt and VSt both booked, Zahllast effect 0.
- UStVA Kennzahlen (81, 86, 66, 46/47, 83 …) for a sample month match a hand-calculated reference.
- Rate history: a booking on a date in a temporary-rate period uses the rate that was valid then.

**Import (M3)**
- Each supported format parses the fixture into the expected transactions (amount, date, counterparty, purpose, IBAN).
- Importing the same file twice gives 0 new transactions.
- Overlapping FinTS + CSV imports do not duplicate.

**Rules (later, general feature; see E)**
- The fixture bank files of Muster GmbH reach ≥ 80 % automatic proposals with its rules.yaml.
- The same rule gives the same proposal for a bank import, a FinTS sync and a manual booking.
- Rule priority: the higher priority wins; "stop" works; regex and amount ranges work.
- The rule preview count equals the number actually applied.
- Splits by percent add up exactly to the amount (rounding remainder goes to the last line).

**FinTS (M10, after the MVP)**
- Dialog init, sync, end with recorded bank responses for: no TAN needed, pushTAN decoupled (polling until approved), chipTAN, wrong PIN, PIN locked, timeout, cancellation.
- Every known return code maps to a German message.
- The PIN is never written to logs or the DB (test greps logs and the DB file).

**Reports (M4)**
- Golden company "Muster GmbH 2025": SuSa, GuV, Bilanz, BWA equal the stored expected values to the cent.
- Bilanz: Aktiva = Passiva for every golden year.
- GuV Jahresüberschuss = change of equity in the Bilanz (with no capital movements).
- Every account with a balance is mapped to exactly one report position (no "unmapped" accounts; test fails and lists them).
- PDF and ODS exports contain the same totals as the report model.
- DATEV EXTF: header fields, encoding (Windows-1252), field order, number formatting checked against the format spec.

**Assets + closing (M5)**
- AfA linear, monthly pro rata, for acquisitions in each month; last-year residual value.
- GWG ≤ 800 € net is fully written off in the acquisition year.
- Closing: after closing, every GuV account has a balance of 0; next year's opening balances = closing balances of the Bilanz accounts; the profit lands in Gewinnvortrag.
- Closing is refused while the prechecks fail; each failed precheck is reported.
- Two consecutive years (2025 → 2026) of the golden company close correctly.
- E-Bilanz prep: every account in SKR04 used by the golden company has a taxonomy position; the taxonomy dataset sums equal the Bilanz/GuV totals.

**Categories + batch editing (M2)**
- Category values on a posted strict-mode entry can be changed; the entry's hash and the chain stay unchanged and `verify` passes; the change log and audit log record old → new.
- A category value outside the allowed list, or for a category not active on the booking date, is refused.
- Batch change of the account on N posted strict entries creates exactly N Storno + N new entries; the SuSa afterwards equals booking the corrected entries directly; numbering stays gapless; the hash chain verifies.
- The same batch on drafts or in relaxed mode changes the entries in place, with no Storno.
- A batch where one entry fails validation (e.g. unbalanced, locked period) changes nothing at all and reports every failing entry.
- The preview count and content equal what is actually applied; undoing a batch restores the previous SuSa.

**UI / E2E (M2, M2.5, M6)**
- New company setup → first booking → SuSa shows it.
- Contacts (C18): create a supplier → book an invoice with it → the journal column shows it with the Kreditor badge → filter by it → in strict mode changing the contact of the posted entry goes through Storno + new entry; a contact in use can't be deleted; other tenants and companies don't see it.
- Import CSV → create a rule from a transaction → the next import is auto-proposed → batch confirm.
- Close the year → report package exists with PDF + ODS + DATEV files.
- Dashboard: widget values equal the report values for the same period.

### 7.3 Fixture set and demo tenant

All fixtures live in `tests/fixtures/` and are plain files (YAML/CSV/bank files), so they double as examples for users. One command loads them: `payday fixtures load demo` creates the **demo tenant**, which is also shown in the app ("Demo-Mandant laden") to try out every feature.

```
tests/fixtures/
  tenants/
    demo/                       # tenant "Demo Steuerbüro"
      tenant.yaml               # users with different roles
      companies/
        muster-gmbh/            # main showcase, Kleinst-GmbH, SKR04, GoBD strict
        hausprojekt-gmbh/       # Kleinst-GmbH, VAT DISABLED (residential renting is VAT-exempt),
                                # modules ON: Direktkredite, Mietverwaltung, Nebenkosten; loss year then profit years
                                # 2023–2026: 11 tenants (Forderungen, payments, yearly Nebenkosten settlement, own accounts for rent and Nebenkosten), relaxed GoBD mode, bank loan, 20 Direktdarlehen
                                # (muster-gmbh: VAT enabled, Soll, monthly, all modules OFF)
        sandbox-gmbh/           # GoBD relaxed, for trying edits/deletes
    other/                      # second tenant: isolation tests + "Beispiel GmbH" with VAT Ist, quarterly,
                                # fiscal year 1 July – 30 June, short first year
  charts/
    skr04-test/  testframe/     # bundled chart + invented non-SKR chart
    invalid/                    # broken charts, one error each
  legal-forms/
    testform/  invalid/
  bank/
    camt053/ mt940/ csv/<bank>/ # anonymised statements, including duplicates and overlaps
    fints-dialogs/<scenario>/   # recorded FinTS messages: no TAN, pushTAN, chipTAN, wrong PIN, locked, timeout, cancel
  documents/                    # sample Belege PDF/JPG, ZUGFeRD and XRechnung invoices; a linked-folder tree
                                # with moved/changed/missing cases; served also by a Nextcloud container in dev
  configs/                      # config bundles (3.7): valid ones + broken ones for import tests
  imports/                      # M7: gnucash (xml + sqlite), datev, csv-journal sample files + expected bundles
  expected/                     # independently calculated results (see below)
```

**Muster GmbH is a Kleinst-GmbH** (the MVP target); a kleine-GmbH fixture is added together with the V1 layouts.

**Every company fixture is a description, not a database dump:** `company.yaml` (master data, Rechtsform, size class, GoBD mode, chart), `opening-balances.csv`, `bookings.csv`, `bank/*` (statements for the importer), `rules.yaml`, `assets.yaml`, `recurring.yaml`, `closing.yaml` (Rückstellungen, tax provision amounts) and `widgets.yaml` (dashboard layout). The fixture loader goes through the normal services (import, rules, posting, closing), so loading the fixture is itself an end-to-end test.

**Muster GmbH covers every MVP feature at least once:** 2 fiscal years with about 300 bookings each; revenue at 19 %, 7 % and 0 %; purchases with VSt; §13b service; ig. Lieferung; rent, salaries, insurance as recurring bookings; split bookings; Storno; 2 bank accounts synced from CAMT/MT940/CSV and FinTS dialog fixtures, with duplicates; 15 rules (all condition and action types); Belege attached; a car with linear AfA, a GWG, an asset bought mid-year; Rückstellungen and ARAP; tax provision; monthly UStVA; full year closing with carry forward; all reports and the report package; DATEV export.

**Feature coverage check:** a test reads the feature list (section 3) and fails if an MVP feature ID has no fixture or test tagged with it (`@feature C5`). This keeps the demo complete as features grow.

**Expected results** in `tests/fixtures/expected/` (SuSa, GuV, Bilanz, UStVA per month, AfA, DATEV CSV) are calculated **by hand or with an independent tool** (e.g. a spreadsheet, or checked by the Steuerberater) and must never be produced by PayDay itself. Otherwise the tests only confirm bugs.

---

## 8. How to run this with agentic coding

### 8.1 Setup
- **Claude Code** in this repo, with a `CLAUDE.md` holding the invariants (append-only ledger, cents, the core stays pure, tests first). It is already in the repo root.
- One milestone = one branch = several small, focused sessions. Every session ends with green tests and a commit.
- Use `/code-review` on each milestone branch before merging, and do a human review of everything in `packages/core`.

### 8.2 Workflow per feature
1. **Spec first:** ask the agent to write the test cases (from section 7) for the feature, then review them yourself. This is where your accounting knowledge matters most.
2. **Implement** until the tests pass. The agent may not edit golden expected values; only you change them.
3. **Review:** run `/code-review`, then read the diff of `core/` yourself.
4. **Run the app** (`/run`) for UI work and look at the result.

### 8.3 Which model for what
| Task | Model | Effort |
|---|---|---|
| Architecture, ledger core, closing logic, FinTS protocol, tax logic | **Claude Opus 5.5** (default) | high / xhigh |
| Very hard reviews: GoBD design, closing correctness, protocol debugging that gets stuck | **Claude Fable 5.2** | high |
| UI components, widgets, CSV presets, Typst templates, boilerplate | Opus 5.5 at medium, or **Sonnet 5.5** to save cost | medium |
| Bulk work: test fixtures, translations, mapping tables | Sonnet 5.5 or Haiku 5.5 | low/medium |

No model knows German tax law reliably. Tax rates, Kennzahlen, SKR mappings and the HGB layout must come from official sources and be checked by you or the Steuerberater, then stored in `packages/data` with the source noted.

### 8.4 Cost suggestion (estimates)
| Option | Cost | Fits |
|---|---|---|
| **Claude Max subscription** (Claude Code included) | about $100–200 / month | **Chosen** (no API use). For 4–5 months of MVP: about **$500–1,000 total** |
| Pay-per-use API | not used | |

Other costs:
- Apple Developer account (macOS signing/notarization): $99/year, only when the macOS milestone starts
- Windows code signing: optional for own use (unsigned installers show a warning); free options exist for open-source projects
- GitHub: free for a public repo (Actions minutes included)
- FinTS product registration: free
- Steuerberater review of the golden data and the first parallel year: plan a budget. This is the most important "test".
- Web hosting: none if it runs on a computer in the office; otherwise from about €10/month (small VPS).

Tips to keep costs down: keep sessions short and focused per feature (the context stays small), let `CLAUDE.md` carry the invariants instead of repeating them, use Sonnet for UI and boilerplate, and check the token use in `/cost` or the usage display.

---

## 9a. Docker, GitHub and licence

**Dev environment (`docker compose -f compose.dev.yml up`):**
- `dev` toolbox container (Node, pnpm, later Python and Rust/Tauri build deps): all commands (`pnpm install`, lint, tests, builds) run inside it; the host needs only Docker, git and VS Code
- `server` (Node, hot reload, source mounted), `ui` (Vite dev server); `bank-worker` (python-fints) is added in M10
- `postgres` (with RLS enabled, as in production) and an optional `sqlite` mode to test the desktop storage path
- `nextcloud` (test instance with the fixture documents) for the WebDAV connector tests
- later: `fints-mock` (M10, replays recorded FinTS dialogs) and `paperless` (M11, test instance)
- `fixtures` one-shot job: loads the demo tenant (7.3)
- `mailpit` for login/invite e-mails
- `playwright` service to run the E2E tests in the same setup as CI

**Local web version (`docker compose up`):** production images of server, UI (static, served by the server), bank-worker and Postgres behind Caddy (HTTPS, also on a LAN name). Volumes for the database, the Belege storage and encrypted backups. This is the multi-user version for the people in the company.

**GitHub:**
- Public repository, licence **AGPL-3.0** (open source; also requires that a modified hosted version shares its source; compatible with AqBanking's GPL).
- GitHub Actions: lint, typecheck, unit/property/golden tests, Postgres integration tests, E2E with Playwright, Docker image build (GHCR), Linux AppImage/deb build. Windows and macOS builds are added when those milestones start.
- Branch protection on `main`, PRs per milestone, `/code-review` before merging.
- Secrets (FinTS product ID, bank logins) are never in the repo; a `.env.example` documents the settings.

---

## 9b. Hosting: office server and rented server

The same Docker setup runs in both places; only the `.env` differs.

| | Office server | Rented server (VPS) |
|---|---|---|
| Access | office LAN; from outside only via VPN (WireGuard/Tailscale) | internet, HTTPS via Caddy (Let's Encrypt) |
| Hardening | firewall, updates | firewall, fail2ban, SSH keys only, 2FA (passkeys/TOTP) required for all users, rate limits |
| Data | disk encryption recommended | encrypted volume; choose a German/EU provider (GDPR, GoBD storage in the EU) |
| Backups | nightly encrypted backup (restic) to the other server or external storage | nightly encrypted backup to the office server or object storage |

- **One of them is the primary** for a company's books; the other is a standby that receives backups (restore tested monthly by a script). Two servers writing to the same books at once is not supported (offline sync of drafts is M12).
- Bank syncs run on the primary only, so a TAN approval never appears twice.
- Tests: backup → restore on a fresh server gives identical reports; the hash chain verifies after restore.

## 9c. Testing with your real bank accounts

1. **Apply for the FinTS product registration first** (free, takes a few weeks). Some banks reject unregistered software.
2. **Check that FinTS/HBCI access is enabled** in each bank's online banking settings. Some banks require switching it on, or a separate PIN for it.
3. **Read-only first:** the spike only fetches balances and transactions. No transfers are implemented in the MVP.
4. **Watch the wrong-PIN counter:** after a few wrong PINs (often 3) the bank locks online banking. The worker stops after the first wrong-PIN response and never retries a PIN automatically.
5. **Approve every TAN request consciously** in the banking app; only approve requests you just started.
6. **Secrets:** enter the PIN only in the app (keychain or the encrypted store), never in a config file, a test, an issue or a chat with the coding agent.
7. **Recorded dialogs for fixtures** are anonymised by a script (names, IBANs, amounts, references replaced) and reviewed by you before they are committed to the public repo.
8. **One bank at a time:** DKB, then ING, then GLS (Atruvia, usually the most special TAN setup).
9. Keep the bank's own CSV/CAMT export as a cross-check: the FinTS import and the file import of the same period must give the same transactions.

## 9. Risks

| Risk | Mitigation |
|---|---|
| Wrong tax/HGB logic | golden tests checked by the Steuerberater; first year in parallel |
| FinTS differences between banks | fallback to AqBanking, then file import; recorded dialog fixtures per bank |
| GoBD: the software alone is not "certified"; a Verfahrensdokumentation is also needed | generate a Verfahrensdokumentation template from the app's configuration (V1) |
| Yearly legal changes | all legal values in versioned data files with a source and validity date |
| Data loss | automatic encrypted backups, export formats that are readable without PayDay (ODS, CSV, DATEV) |

---

## 10. Open decisions

1. ~~SvelteKit or React?~~ Decided: **React** (see section 2).
2. ~~SKR04 or SKR03?~~ Decided: **SKR04** is the bundled default (B1s); SKR03 follows in V1.
3. ~~Größenklasse?~~ Decided: **Kleinst-GmbH (§267a) first.** The MVP builds the `hgb-266-kleinst` Bilanz layout, the simplified GuV (§275 Abs. 5) and the "Angaben unter der Bilanz". Layouts for klein/mittel/groß follow in V1 as data files.
4. ~~Banks?~~ Decided: **GLS Bank, DKB, ING**, via python-fints (section 4).
5. ~~VAT, fiscal year, Soll/Ist?~~ Decided: all **per-company configuration** (3.6), VAT can be disabled.
6. ~~Salaries?~~ Decided: **no payroll** in PayDay.
7. ~~Users?~~ Decided: several people in the company, no Steuerberater access; web version in the MVP.
8. ~~Platforms?~~ Decided: **Linux, then Windows, then macOS**; web version via Docker.
9. ~~Licence?~~ Decided: own use, **open source on GitHub (AGPL-3.0)**, translations enabled.
10. ~~AI cost?~~ Decided: Claude Max subscription, no API.
11. ~~Rechtsform?~~ Decided: **GmbH** only. No UG profile or UG fixtures; the UG section in 3.3/3.5 stays only as an example of what a profile file can express.
12. ~~Hosting?~~ Decided: **both** a small office server and a rented server (see 9b).
13. ~~GitHub?~~ The repository is created by you in VS Code; PayDay's CI and Docker files assume GitHub.
14. ~~Prior-year data?~~ None. The first year starts with opening balances entered in the setup wizard (A2); all testing uses the fixtures.
15. ~~Real bank tests?~~ Yes, with the safety rules in 9c.
