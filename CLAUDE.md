# PayDay: rules for coding agents

Bookkeeping app for a German GmbH (doppelte Buchführung, HGB, GoBD). The full plan is in docs/PLAN.md.

## Invariants (never break these)
- Money is `bigint` cents. No `number` or float for amounts.
- Posted journal entries are immutable when the company's `gobd_mode` is `strict` (the default). Corrections are a Storno plus a new entry. GoBD rules are enforced only in `GobdPolicy` (packages/core) and the DB triggers; no other code checks the mode (docs/PLAN.md, section 3.2).
- Every entry balances: Σ debit = Σ credit. Sequence numbers are gapless per fiscal year. Keep the hash chain intact.
- `packages/core` is pure: no I/O, no DB, no Date.now(). Only core creates journal entries.
- Legal values (tax rates, Kennzahlen, account frames, report layouts, taxonomy) live in `packages/data` with source and validity date, never in code.
- No account numbers in code. Special accounts are found by role from the imported Kontenrahmen files (docs/PLAN.md, section 3.1).
- Double-entry validation (balanced entries, valid accounts, tax lines) runs in every GoBD mode; only the GoBD protection rules can be relaxed.
- Every query is scoped by tenant and company. No legal-form logic in code: closing steps come from Rechtsform profile files (docs/PLAN.md, 3.4 and 3.5).
- Banks, VAT (on/off, Soll/Ist, period) and the fiscal year come from the company configuration (`CompanyConfig`, docs/PLAN.md 3.6); never hard-code the calendar year or a VAT rule.
- Feature areas outside core bookkeeping (Anlagen, Verträge, Direktkredite, Mietverwaltung, Nebenkosten) are switchable modules per company. They post only through the core posting API and use the core document, rules and contact services (docs/PLAN.md 3.11).
- IDs are UUIDv7; booking numbers are assigned only at posting; every change goes to the change log (docs/PLAN.md 3.12).
- All dev tooling runs in Docker (`compose.dev.yml`, the `dev` service); do not require tools on the host besides Docker and git.
- PINs, TANs and credentials are never logged or stored in plain text.

## Working rules
- New screens follow docs/UI.md (screen pattern, preview → save, checklist) and are added to tests/e2e/ui-checklist.spec.ts.
- Every feature must work and be tested with the fixtures in tests/fixtures/ before any real bank or real data is used. FinTS comes after the MVP (M10).
- When adding or changing a test file, update docs/TESTS.md (what it protects, how to run it).
- Write or update the tests first. A feature is done when its tests pass.
- Never change expected values in `tests/fixtures/expected/` to make a test pass. Report the difference instead.
- Run typecheck, lint and tests before every commit.
