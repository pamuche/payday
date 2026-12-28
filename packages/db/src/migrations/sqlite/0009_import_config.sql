-- Import configurations of a company (PLAN D6): how to read a bank's CSV export. `definition` is the
-- content of the configuration file (packages/data/banks/*.yaml format) as JSON.
CREATE TABLE import_config (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenant(id),
  company_id text NOT NULL REFERENCES company(id),
  config_id text NOT NULL,
  name text NOT NULL,
  definition text NOT NULL,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL,
  UNIQUE (company_id, config_id)
);
