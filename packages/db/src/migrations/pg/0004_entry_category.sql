-- Booking categories (PLAN C14): one value per category and booking. Stored outside the
-- journal entry and its hash, so changing a category never touches a posted entry;
-- every change goes to the change log and the audit log.
CREATE TABLE entry_category (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  company_id uuid NOT NULL REFERENCES company(id),
  entry_id uuid NOT NULL REFERENCES journal_entry(id),
  category text NOT NULL,
  value text NOT NULL,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL,
  UNIQUE (entry_id, category)
);
CREATE INDEX entry_category_value_idx ON entry_category(company_id, category, value);

ALTER TABLE entry_category ENABLE ROW LEVEL SECURITY;
CREATE POLICY entry_category_isolation ON entry_category TO payday_app
  USING (tenant_id = payday_tenant() AND payday_company_allowed(company_id))
  WITH CHECK (tenant_id = payday_tenant() AND payday_company_allowed(company_id));
GRANT SELECT, INSERT, UPDATE, DELETE ON entry_category TO payday_app;
