-- Bank file import (PLAN D6, D7, D7a, D7b). One bank_import per imported file; its transactions are
-- raw bank data, not bookings. bank_id is the id of the bank account in the company configuration.
-- status: imported (counts), uncertain (possible duplicate, the user decides), duplicate (decided).
-- Exact duplicates are not stored again, they are listed in the import's report.
CREATE TABLE bank_import (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  company_id uuid NOT NULL REFERENCES company(id),
  bank_id text NOT NULL,
  file_name text NOT NULL,
  file_sha256 text NOT NULL,
  format text NOT NULL,
  period_from text,
  period_to text,
  opening bigint,
  closing bigint,
  count_new integer NOT NULL,
  count_duplicate integer NOT NULL,
  count_uncertain integer NOT NULL,
  count_pending integer NOT NULL,
  report text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'undone')),
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL
);
CREATE INDEX bank_import_bank_idx ON bank_import(company_id, bank_id);

CREATE TABLE bank_transaction (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  company_id uuid NOT NULL REFERENCES company(id),
  import_id uuid NOT NULL REFERENCES bank_import(id),
  bank_id text NOT NULL,
  position integer NOT NULL,
  booking_date text NOT NULL,
  value_date text NOT NULL,
  amount bigint NOT NULL,
  name text,
  iban text,
  bic text,
  purpose text NOT NULL,
  booking_text text,
  end_to_end_id text,
  mandate_id text,
  creditor_id text,
  bank_ref text,
  fingerprint text NOT NULL,
  format text NOT NULL,
  status text NOT NULL CHECK (status IN ('imported', 'uncertain', 'duplicate')),
  duplicate_of uuid REFERENCES bank_transaction(id),
  entry_id uuid REFERENCES journal_entry(id),
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL,
  UNIQUE (import_id, position)
);
CREATE INDEX bank_transaction_date_idx ON bank_transaction(company_id, bank_id, booking_date);
CREATE INDEX bank_transaction_duplicate_idx ON bank_transaction(duplicate_of);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['bank_import', 'bank_transaction'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I TO payday_app USING (tenant_id = payday_tenant() AND payday_company_allowed(company_id)) WITH CHECK (tenant_id = payday_tenant() AND payday_company_allowed(company_id))', t || '_isolation', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON bank_import TO payday_app;
-- Undoing an import removes its raw transactions (never bookings).
GRANT SELECT, INSERT, UPDATE, DELETE ON bank_transaction TO payday_app;
