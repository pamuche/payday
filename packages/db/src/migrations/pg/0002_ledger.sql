-- PayDay schema 0002 (Postgres): ledger. Keep in step with sqlite/0002_ledger.sql.
-- Dates are text 'YYYY-MM-DD' and posting times ISO text, so hashes are reproducible.
-- Amounts are bigint cents.

-- The company's own copy of its chart and tax code file (PLAN 3.1, 3.6).
CREATE TABLE company_chart (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  company_id uuid NOT NULL UNIQUE REFERENCES company(id),
  chart_id text NOT NULL,
  manifest jsonb NOT NULL,
  roles jsonb NOT NULL,
  report_map jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL
);

CREATE TABLE account (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  company_id uuid NOT NULL REFERENCES company(id),
  number text NOT NULL CHECK (number ~ '^[0-9]+$'),
  name text NOT NULL,
  type text NOT NULL CHECK (type IN ('asset', 'liability', 'equity', 'revenue', 'expense', 'closing')),
  tax_code text,
  auto boolean NOT NULL DEFAULT false,
  report_position text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL,
  UNIQUE (company_id, number)
);

CREATE TABLE company_tax_codes (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  company_id uuid NOT NULL REFERENCES company(id),
  file_id text NOT NULL,
  codes jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL,
  UNIQUE (company_id, file_id)
);

CREATE TABLE party (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  company_id uuid NOT NULL REFERENCES company(id),
  name text NOT NULL,
  roles jsonb NOT NULL,
  iban text,
  vat_id text,
  email text,
  address text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL
);

CREATE TABLE fiscal_year (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  company_id uuid NOT NULL REFERENCES company(id),
  start_date text NOT NULL,
  end_date text NOT NULL,
  label text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL,
  UNIQUE (company_id, start_date)
);

-- Per company: period lock, booking counter per fiscal year and the hash chain head.
CREATE TABLE ledger_state (
  company_id uuid PRIMARY KEY REFERENCES company(id),
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  locked_until text,
  chain_head text NOT NULL,
  chain_seq integer NOT NULL DEFAULT 0
);

CREATE TABLE sequence_counter (
  company_id uuid NOT NULL REFERENCES company(id),
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  fiscal_year_start text NOT NULL,
  last_number integer NOT NULL,
  PRIMARY KEY (company_id, fiscal_year_start)
);

CREATE TABLE journal_entry (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  company_id uuid NOT NULL REFERENCES company(id),
  status text NOT NULL CHECK (status IN ('draft', 'posted', 'deleted')),
  fiscal_year_start text,
  number integer,
  entry_date text NOT NULL,
  text text NOT NULL,
  reverses uuid REFERENCES journal_entry(id),
  source_module text,
  document_ids jsonb NOT NULL DEFAULT '[]',
  draft jsonb,               -- the draft as entered (drafts only)
  posted_at text,
  posted_by uuid,
  chain_seq integer,         -- order in the hash chain (strict entries)
  prev_hash text,
  hash text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL,
  UNIQUE (company_id, fiscal_year_start, number),
  CHECK (status = 'draft' OR (number IS NOT NULL AND fiscal_year_start IS NOT NULL AND posted_at IS NOT NULL))
);
CREATE INDEX journal_entry_company_idx ON journal_entry(company_id, fiscal_year_start, number);
CREATE INDEX journal_entry_reverses_idx ON journal_entry(reverses);

CREATE TABLE journal_line (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  company_id uuid NOT NULL REFERENCES company(id),
  entry_id uuid NOT NULL REFERENCES journal_entry(id),
  line_no integer NOT NULL,
  account text NOT NULL,
  side text NOT NULL CHECK (side IN ('debit', 'credit')),
  amount bigint NOT NULL CHECK (amount > 0),
  kind text NOT NULL CHECK (kind IN ('main', 'tax')),
  tax_code text,
  tax_rate text,
  tax_base bigint,
  text text,
  party_id uuid REFERENCES party(id),
  contract_ref text,
  object_id text,
  cost_category text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL,
  UNIQUE (entry_id, line_no),
  FOREIGN KEY (company_id, account) REFERENCES account(company_id, number)
);
CREATE INDEX journal_line_account_idx ON journal_line(company_id, account);

-- GoBD protection in the database (PLAN 3.2). Mirrors GobdPolicy:
-- * an entry posted in strict mode (hash set) is never changed or deleted;
-- * other posted entries change only while the company is relaxed and the year is open;
-- * posted entries are never physically deleted (relaxed delete = status 'deleted').
CREATE FUNCTION payday_entry_locked(e journal_entry) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN e.status = 'draft' THEN NULL
    WHEN e.hash IS NOT NULL THEN 'entry was posted in GoBD strict mode'
    WHEN coalesce((SELECT config ->> 'gobd_mode' FROM company WHERE id = e.company_id), 'strict') <> 'relaxed'
      THEN 'company is in GoBD strict mode'
    WHEN EXISTS (SELECT 1 FROM fiscal_year f WHERE f.company_id = e.company_id
                   AND f.start_date = e.fiscal_year_start AND f.status = 'closed')
      THEN 'fiscal year is closed'
    ELSE NULL
  END
$$;

CREATE FUNCTION payday_guard_entry() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE reason text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN RAISE EXCEPTION 'posted entries are never deleted'; END IF;
    RETURN OLD;
  END IF;
  reason := payday_entry_locked(OLD);
  IF reason IS NOT NULL THEN RAISE EXCEPTION 'journal entry is protected: %', reason; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER journal_entry_guard BEFORE UPDATE OR DELETE ON journal_entry
  FOR EACH ROW EXECUTE FUNCTION payday_guard_entry();

CREATE FUNCTION payday_guard_line() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e journal_entry; reason text;
BEGIN
  SELECT * INTO e FROM journal_entry WHERE id = (CASE WHEN TG_OP = 'INSERT' THEN NEW.entry_id ELSE OLD.entry_id END);
  reason := payday_entry_locked(e);
  IF reason IS NOT NULL THEN RAISE EXCEPTION 'journal lines are protected: %', reason; END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER journal_line_guard BEFORE INSERT OR UPDATE OR DELETE ON journal_line
  FOR EACH ROW EXECUTE FUNCTION payday_guard_line();

-- A closed fiscal year can't be reopened.
CREATE FUNCTION payday_guard_fiscal_year() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.status = 'closed' THEN RAISE EXCEPTION 'closed fiscal years can''t be changed'; END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fiscal_year_guard BEFORE UPDATE OR DELETE ON fiscal_year
  FOR EACH ROW EXECUTE FUNCTION payday_guard_fiscal_year();

-- Row-level security for every company table.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['company_chart', 'account', 'company_tax_codes', 'party', 'fiscal_year',
                           'ledger_state', 'sequence_counter', 'journal_entry', 'journal_line'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I TO payday_app USING (tenant_id = payday_tenant() AND payday_company_allowed(company_id)) WITH CHECK (tenant_id = payday_tenant() AND payday_company_allowed(company_id))', t || '_isolation', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON company_chart, account, company_tax_codes, party, fiscal_year,
  ledger_state, sequence_counter TO payday_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON journal_entry, journal_line TO payday_app;
