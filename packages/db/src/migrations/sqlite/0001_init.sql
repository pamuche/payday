-- PayDay schema 0001 (SQLite). Keep in step with pg/0001_init.sql.
-- SQLite has no row-level security: the repository layer scopes every query.

CREATE TABLE tenant (
  id text PRIMARY KEY,
  name text NOT NULL,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL
);

CREATE TABLE company (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenant(id),
  name text NOT NULL,
  config text NOT NULL DEFAULT '{}',
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL
);
CREATE INDEX company_tenant_idx ON company(tenant_id);

CREATE TABLE app_user (
  id text PRIMARY KEY,
  email text NOT NULL UNIQUE,
  display_name text NOT NULL,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL
);

CREATE TABLE membership (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenant(id),
  company_id text REFERENCES company(id),
  user_id text NOT NULL REFERENCES app_user(id),
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'accountant', 'readonly')),
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL
);

CREATE TABLE audit_log (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenant(id),
  company_id text REFERENCES company(id),
  actor_user_id text REFERENCES app_user(id),
  action text NOT NULL,
  entity text NOT NULL,
  entity_id text,
  data text NOT NULL DEFAULT '{}',
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL
);

CREATE TABLE change_log (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenant(id),
  company_id text REFERENCES company(id),
  entity text NOT NULL,
  entity_id text NOT NULL,
  entity_version integer NOT NULL,
  op text NOT NULL CHECK (op IN ('insert', 'update', 'delete')),
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL
);
CREATE INDEX change_log_tenant_idx ON change_log(tenant_id, id);

CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
  BEGIN SELECT RAISE(ABORT, 'table audit_log is append-only'); END;
CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
  BEGIN SELECT RAISE(ABORT, 'table audit_log is append-only'); END;
CREATE TRIGGER change_log_no_update BEFORE UPDATE ON change_log
  BEGIN SELECT RAISE(ABORT, 'table change_log is append-only'); END;
CREATE TRIGGER change_log_no_delete BEFORE DELETE ON change_log
  BEGIN SELECT RAISE(ABORT, 'table change_log is append-only'); END;
