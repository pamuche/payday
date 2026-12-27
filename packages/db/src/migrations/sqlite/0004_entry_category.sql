-- Booking categories (PLAN C14): one value per category and booking. Stored outside the
-- journal entry and its hash, so changing a category never touches a posted entry;
-- every change goes to the change log and the audit log.
CREATE TABLE entry_category (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenant(id),
  company_id text NOT NULL REFERENCES company(id),
  entry_id text NOT NULL REFERENCES journal_entry(id),
  category text NOT NULL,
  value text NOT NULL,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL,
  UNIQUE (entry_id, category)
);
CREATE INDEX entry_category_value_idx ON entry_category(company_id, category, value);
