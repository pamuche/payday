-- Batch editing (PLAN C15): one batch changes many bookings in one transaction. Each item links
-- the original booking to what was done with it (changed in place, or Storno + new entry), and
-- keeps the booking as it was, so the whole batch can be undone by the same rules.
CREATE TABLE batch (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  company_id uuid NOT NULL REFERENCES company(id),
  change text NOT NULL,
  undoes uuid REFERENCES batch(id),
  undone_by uuid REFERENCES batch(id),
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL
);

CREATE TABLE batch_item (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  company_id uuid NOT NULL REFERENCES company(id),
  batch_id uuid NOT NULL REFERENCES batch(id),
  position integer NOT NULL,
  entry_id uuid NOT NULL REFERENCES journal_entry(id),
  action text NOT NULL CHECK (action IN ('unchanged', 'categories', 'in_place', 'storno_and_new')),
  reversal_id uuid REFERENCES journal_entry(id),
  new_entry_id uuid REFERENCES journal_entry(id),
  before text NOT NULL,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL,
  UNIQUE (batch_id, position)
);
CREATE INDEX batch_item_entry_idx ON batch_item(company_id, entry_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['batch', 'batch_item'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I TO payday_app USING (tenant_id = payday_tenant() AND payday_company_allowed(company_id)) WITH CHECK (tenant_id = payday_tenant() AND payday_company_allowed(company_id))', t || '_isolation', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON batch, batch_item TO payday_app;
