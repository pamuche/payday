-- PayDay schema 0002 (SQLite): ledger. Keep in step with pg/0002_ledger.sql.
-- Dates are text 'YYYY-MM-DD' and posting times ISO text, so hashes are reproducible.
-- Amounts are integer cents.

-- The company's own copy of its chart and tax code file (PLAN 3.1, 3.6).
CREATE TABLE company_chart (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenant(id),
  company_id text NOT NULL UNIQUE REFERENCES company(id),
  chart_id text NOT NULL,
  manifest text NOT NULL,
  roles text NOT NULL,
  report_map text NOT NULL,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL
);

CREATE TABLE account (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenant(id),
  company_id text NOT NULL REFERENCES company(id),
  number text NOT NULL CHECK (number GLOB '[0-9]*' AND number NOT GLOB '*[^0-9]*'),
  name text NOT NULL,
  type text NOT NULL CHECK (type IN ('asset', 'liability', 'equity', 'revenue', 'expense', 'closing')),
  tax_code text,
  auto integer NOT NULL DEFAULT 0 CHECK (auto IN (0, 1)),
  report_position text,
  active integer NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL,
  UNIQUE (company_id, number)
);

CREATE TABLE company_tax_codes (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenant(id),
  company_id text NOT NULL REFERENCES company(id),
  file_id text NOT NULL,
  codes text NOT NULL,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL,
  UNIQUE (company_id, file_id)
);

CREATE TABLE party (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenant(id),
  company_id text NOT NULL REFERENCES company(id),
  name text NOT NULL,
  roles text NOT NULL,
  iban text,
  vat_id text,
  email text,
  address text,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL
);

CREATE TABLE fiscal_year (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenant(id),
  company_id text NOT NULL REFERENCES company(id),
  start_date text NOT NULL,
  end_date text NOT NULL,
  label text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL,
  UNIQUE (company_id, start_date)
);

-- Per company: period lock, booking counter per fiscal year and the hash chain head.
CREATE TABLE ledger_state (
  company_id text PRIMARY KEY REFERENCES company(id),
  tenant_id text NOT NULL REFERENCES tenant(id),
  locked_until text,
  chain_head text NOT NULL,
  chain_seq integer NOT NULL DEFAULT 0
);

CREATE TABLE sequence_counter (
  company_id text NOT NULL REFERENCES company(id),
  tenant_id text NOT NULL REFERENCES tenant(id),
  fiscal_year_start text NOT NULL,
  last_number integer NOT NULL,
  PRIMARY KEY (company_id, fiscal_year_start)
);

CREATE TABLE journal_entry (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenant(id),
  company_id text NOT NULL REFERENCES company(id),
  status text NOT NULL CHECK (status IN ('draft', 'posted', 'deleted')),
  fiscal_year_start text,
  number integer,
  entry_date text NOT NULL,
  text text NOT NULL,
  reverses text REFERENCES journal_entry(id),
  source_module text,
  document_ids text NOT NULL DEFAULT '[]',
  draft text,               -- the draft as entered (drafts only)
  posted_at text,
  posted_by text,
  chain_seq integer,         -- order in the hash chain (strict entries)
  prev_hash text,
  hash text,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL,
  UNIQUE (company_id, fiscal_year_start, number),
  CHECK (status = 'draft' OR (number IS NOT NULL AND fiscal_year_start IS NOT NULL AND posted_at IS NOT NULL))
);
CREATE INDEX journal_entry_company_idx ON journal_entry(company_id, fiscal_year_start, number);
CREATE INDEX journal_entry_reverses_idx ON journal_entry(reverses);

CREATE TABLE journal_line (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenant(id),
  company_id text NOT NULL REFERENCES company(id),
  entry_id text NOT NULL REFERENCES journal_entry(id),
  line_no integer NOT NULL,
  account text NOT NULL,
  side text NOT NULL CHECK (side IN ('debit', 'credit')),
  amount integer NOT NULL CHECK (amount > 0),
  kind text NOT NULL CHECK (kind IN ('main', 'tax')),
  tax_code text,
  tax_rate text,
  tax_base integer,
  text text,
  party_id text REFERENCES party(id),
  contract_ref text,
  object_id text,
  cost_category text,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL,
  UNIQUE (entry_id, line_no),
  FOREIGN KEY (company_id, account) REFERENCES account(company_id, number)
);
CREATE INDEX journal_line_account_idx ON journal_line(company_id, account);

-- GoBD protection in the database (PLAN 3.2). Mirrors GobdPolicy and the Postgres triggers.
CREATE TRIGGER journal_entry_guard_update BEFORE UPDATE ON journal_entry
  WHEN OLD.status <> 'draft' AND (
    OLD.hash IS NOT NULL
    OR coalesce((SELECT json_extract(config, '$.gobd_mode') FROM company WHERE id = OLD.company_id), 'strict') <> 'relaxed'
    OR EXISTS (SELECT 1 FROM fiscal_year f WHERE f.company_id = OLD.company_id
               AND f.start_date = OLD.fiscal_year_start AND f.status = 'closed'))
  BEGIN SELECT RAISE(ABORT, 'journal entry is protected (GoBD)'); END;
CREATE TRIGGER journal_entry_guard_delete BEFORE DELETE ON journal_entry
  WHEN OLD.status <> 'draft'
  BEGIN SELECT RAISE(ABORT, 'posted entries are never deleted'); END;
CREATE TRIGGER journal_line_guard_insert BEFORE INSERT ON journal_line
  WHEN EXISTS (SELECT 1 FROM journal_entry e WHERE e.id = NEW.entry_id AND e.status <> 'draft' AND (
    e.hash IS NOT NULL
    OR coalesce((SELECT json_extract(config, '$.gobd_mode') FROM company WHERE id = e.company_id), 'strict') <> 'relaxed'
    OR EXISTS (SELECT 1 FROM fiscal_year f WHERE f.company_id = e.company_id
               AND f.start_date = e.fiscal_year_start AND f.status = 'closed')))
  BEGIN SELECT RAISE(ABORT, 'journal lines are protected (GoBD)'); END;
CREATE TRIGGER journal_line_guard_update BEFORE UPDATE ON journal_line
  WHEN EXISTS (SELECT 1 FROM journal_entry e WHERE e.id = OLD.entry_id AND e.status <> 'draft' AND (
    e.hash IS NOT NULL
    OR coalesce((SELECT json_extract(config, '$.gobd_mode') FROM company WHERE id = e.company_id), 'strict') <> 'relaxed'
    OR EXISTS (SELECT 1 FROM fiscal_year f WHERE f.company_id = e.company_id
               AND f.start_date = e.fiscal_year_start AND f.status = 'closed')))
  BEGIN SELECT RAISE(ABORT, 'journal lines are protected (GoBD)'); END;
CREATE TRIGGER journal_line_guard_delete BEFORE DELETE ON journal_line
  WHEN EXISTS (SELECT 1 FROM journal_entry e WHERE e.id = OLD.entry_id AND e.status <> 'draft' AND (
    e.hash IS NOT NULL
    OR coalesce((SELECT json_extract(config, '$.gobd_mode') FROM company WHERE id = e.company_id), 'strict') <> 'relaxed'
    OR EXISTS (SELECT 1 FROM fiscal_year f WHERE f.company_id = e.company_id
               AND f.start_date = e.fiscal_year_start AND f.status = 'closed')))
  BEGIN SELECT RAISE(ABORT, 'journal lines are protected (GoBD)'); END;
CREATE TRIGGER fiscal_year_guard_update BEFORE UPDATE ON fiscal_year
  WHEN OLD.status = 'closed'
  BEGIN SELECT RAISE(ABORT, 'closed fiscal years can''t be changed'); END;
CREATE TRIGGER fiscal_year_guard_delete BEFORE DELETE ON fiscal_year
  BEGIN SELECT RAISE(ABORT, 'closed fiscal years can''t be changed'); END;
