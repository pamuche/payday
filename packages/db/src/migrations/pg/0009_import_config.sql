-- Import configurations of a company (PLAN D6): how to read a bank's CSV export. `definition` is the
-- content of the configuration file (packages/data/banks/*.yaml format) as JSON.
CREATE TABLE import_config (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  company_id uuid NOT NULL REFERENCES company(id),
  config_id text NOT NULL,
  name text NOT NULL,
  definition text NOT NULL,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL,
  UNIQUE (company_id, config_id)
);

ALTER TABLE import_config ENABLE ROW LEVEL SECURITY;
CREATE POLICY import_config_isolation ON import_config TO payday_app
  USING (tenant_id = payday_tenant() AND payday_company_allowed(company_id))
  WITH CHECK (tenant_id = payday_tenant() AND payday_company_allowed(company_id));
GRANT SELECT, INSERT, UPDATE, DELETE ON import_config TO payday_app;
