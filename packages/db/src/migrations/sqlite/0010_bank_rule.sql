-- Rules for bank transactions (PLAN E1 to E4): conditions and the Gegenkonto they propose. Checked in
-- the order of `position`, the first match counts. `definition` is the rule as JSON (packages/core, rules.ts).
CREATE TABLE bank_rule (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenant(id),
  company_id text NOT NULL REFERENCES company(id),
  position integer NOT NULL,
  name text NOT NULL,
  definition text NOT NULL,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL
);
CREATE INDEX bank_rule_company_idx ON bank_rule(company_id, position);
CREATE INDEX bank_transaction_entry_idx ON bank_transaction(entry_id);
