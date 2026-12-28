-- Documents (PLAN F1, F2, F2d, F2e). The files lie in the document store under their SHA-256; here is what
-- PayDay knows about them. A link that was removed stays as a record (removed_at). File name, hash, size
-- and type never change; a document that ever belonged to a booking posted in strict mode is never deleted.
CREATE TABLE document (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenant(id),
  company_id text NOT NULL REFERENCES company(id),
  name text NOT NULL,
  sha256 text NOT NULL,
  size integer NOT NULL,
  mime text NOT NULL,
  document_date text,
  number text,
  amount integer,
  party_id text REFERENCES party(id),
  note text,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL,
  UNIQUE (company_id, sha256)
);
CREATE TABLE document_link (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenant(id),
  company_id text NOT NULL REFERENCES company(id),
  document_id text NOT NULL REFERENCES document(id),
  entry_id text NOT NULL REFERENCES journal_entry(id),
  removed_at text,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL
);
CREATE UNIQUE INDEX document_link_once ON document_link(document_id, entry_id) WHERE removed_at IS NULL;
CREATE INDEX document_link_entry_idx ON document_link(entry_id);

CREATE TRIGGER document_guard BEFORE UPDATE ON document
  WHEN NEW.name <> OLD.name OR NEW.sha256 <> OLD.sha256 OR NEW.size <> OLD.size OR NEW.mime <> OLD.mime OR NEW.company_id <> OLD.company_id
  BEGIN SELECT RAISE(ABORT, 'an archived file never changes'); END;
CREATE TRIGGER document_link_guard_update BEFORE UPDATE ON document_link
  WHEN NEW.document_id <> OLD.document_id OR NEW.entry_id <> OLD.entry_id
  BEGIN SELECT RAISE(ABORT, 'a document link never changes'); END;
-- The foreign key keeps a document as long as one of its links exists.
CREATE TRIGGER document_link_guard_delete BEFORE DELETE ON document_link
  WHEN EXISTS (SELECT 1 FROM journal_entry e WHERE e.id = OLD.entry_id AND e.hash IS NOT NULL)
  BEGIN SELECT RAISE(ABORT, 'the document belongs to a booking posted in GoBD strict mode'); END;
