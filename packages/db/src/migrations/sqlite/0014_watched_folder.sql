-- Linked files and watched folders (PLAN F2a, F2c, F5). Paths are relative to the folder the server may
-- read (PAYDAY_FILES_DIR); PayDay never changes anything there.
-- A linked document has a source_path; archived = 1 when a copy lies in the document store.
ALTER TABLE document ADD COLUMN source_path text;
ALTER TABLE document ADD COLUMN source_mtime text;
ALTER TABLE document ADD COLUMN source_state text CHECK (source_state IN ('ok', 'changed', 'missing'));
ALTER TABLE document ADD COLUMN archived integer NOT NULL DEFAULT 1 CHECK (archived = 1 OR source_path IS NOT NULL);

-- What happens to new files in it: link (path and hash only), copy (into the archive), bank (import).
CREATE TABLE watched_folder (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenant(id),
  company_id text NOT NULL REFERENCES company(id),
  path text NOT NULL,
  action text NOT NULL CHECK (action IN ('link', 'copy', 'bank')),
  active integer NOT NULL DEFAULT 1,
  problem text,
  checked_at text,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL,
  UNIQUE (company_id, path)
);
-- Every file seen in a watched folder, so each is handled once (also after its document was deleted).
CREATE TABLE folder_file (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenant(id),
  company_id text NOT NULL REFERENCES company(id),
  folder_id text NOT NULL REFERENCES watched_folder(id),
  path text NOT NULL,
  size integer NOT NULL,
  mtime text NOT NULL,
  sha256 text,
  state text NOT NULL CHECK (state IN ('waiting', 'done', 'failed')),
  issue text,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL,
  UNIQUE (folder_id, path)
);

CREATE TRIGGER document_guard_archived BEFORE UPDATE ON document
  WHEN OLD.archived = 1 AND NEW.archived <> 1
  BEGIN SELECT RAISE(ABORT, 'an archived copy is never given up'); END;
