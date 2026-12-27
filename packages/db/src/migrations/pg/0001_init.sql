-- PayDay schema 0001 (Postgres). Keep in step with sqlite/0001_init.sql.
-- Every table has: id (UUIDv7), created_at, updated_at, version, origin_device.

-- The role is cluster-wide: databases migrated at the same moment (parallel tests) may both
-- try to create it, so a concurrent creation is not an error.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'payday_app') THEN
    BEGIN
      CREATE ROLE payday_app NOLOGIN;
    EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL;
    END;
  END IF;
  EXECUTE format('GRANT payday_app TO %I', current_user);
END $$;

CREATE TABLE tenant (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL
);

CREATE TABLE company (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  name text NOT NULL,
  config jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL
);
CREATE INDEX company_tenant_idx ON company(tenant_id);

-- Users are global: one person can belong to several tenants.
CREATE TABLE app_user (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE,
  display_name text NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL
);

CREATE TABLE membership (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  company_id uuid REFERENCES company(id), -- NULL = all companies of the tenant
  user_id uuid NOT NULL REFERENCES app_user(id),
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'accountant', 'readonly')),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL
);

CREATE TABLE audit_log (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  company_id uuid REFERENCES company(id),
  actor_user_id uuid REFERENCES app_user(id),
  action text NOT NULL,
  entity text NOT NULL,
  entity_id uuid,
  data jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL
);

-- Change log (outbox) for the later desktop ↔ server sync (PLAN 3.12).
CREATE TABLE change_log (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  company_id uuid REFERENCES company(id),
  entity text NOT NULL,
  entity_id uuid NOT NULL,
  entity_version integer NOT NULL,
  op text NOT NULL CHECK (op IN ('insert', 'update', 'delete')),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL
);
CREATE INDEX change_log_tenant_idx ON change_log(tenant_id, id);

-- Append-only tables
CREATE FUNCTION payday_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'table % is append-only', TG_TABLE_NAME;
END $$;
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION payday_append_only();
CREATE TRIGGER change_log_append_only BEFORE UPDATE OR DELETE ON change_log
  FOR EACH ROW EXECUTE FUNCTION payday_append_only();

-- Row-level security. The app runs queries as role payday_app with
-- payday.tenant_id and payday.company_ids ('*' or comma list) set per transaction.
CREATE FUNCTION payday_tenant() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('payday.tenant_id', true), '')::uuid
$$;
CREATE FUNCTION payday_company_allowed(cid uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT cid IS NULL
      OR coalesce(current_setting('payday.company_ids', true), '') = '*'
      OR cid::text = ANY (string_to_array(coalesce(current_setting('payday.company_ids', true), ''), ','))
$$;

ALTER TABLE tenant ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenant TO payday_app
  USING (id = payday_tenant()) WITH CHECK (id = payday_tenant());

ALTER TABLE company ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_isolation ON company TO payday_app
  USING (tenant_id = payday_tenant() AND payday_company_allowed(id))
  WITH CHECK (tenant_id = payday_tenant());

ALTER TABLE membership ENABLE ROW LEVEL SECURITY;
CREATE POLICY membership_isolation ON membership TO payday_app
  USING (tenant_id = payday_tenant() AND payday_company_allowed(company_id))
  WITH CHECK (tenant_id = payday_tenant() AND payday_company_allowed(company_id));

ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY audit_log_isolation ON audit_log TO payday_app
  USING (tenant_id = payday_tenant() AND payday_company_allowed(company_id))
  WITH CHECK (tenant_id = payday_tenant() AND payday_company_allowed(company_id));

ALTER TABLE change_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY change_log_isolation ON change_log TO payday_app
  USING (tenant_id = payday_tenant() AND payday_company_allowed(company_id))
  WITH CHECK (tenant_id = payday_tenant() AND payday_company_allowed(company_id));

GRANT SELECT, INSERT, UPDATE ON tenant, company, membership TO payday_app;
GRANT SELECT ON app_user TO payday_app;
GRANT SELECT, INSERT ON audit_log, change_log TO payday_app;
