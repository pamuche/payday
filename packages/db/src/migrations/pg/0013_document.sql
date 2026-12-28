-- Documents (PLAN F1, F2, F2d, F2e). The files lie in the document store under their SHA-256; here is what
-- PayDay knows about them. A link that was removed stays as a record (removed_at). File name, hash, size
-- and type never change; a document that ever belonged to a booking posted in strict mode is never deleted.
CREATE TABLE document (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  company_id uuid NOT NULL REFERENCES company(id),
  name text NOT NULL,
  sha256 text NOT NULL,
  size integer NOT NULL,
  mime text NOT NULL,
  document_date text,
  number text,
  amount bigint,
  party_id uuid REFERENCES party(id),
  note text,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL,
  UNIQUE (company_id, sha256)
);
CREATE TABLE document_link (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  company_id uuid NOT NULL REFERENCES company(id),
  document_id uuid NOT NULL REFERENCES document(id),
  entry_id uuid NOT NULL REFERENCES journal_entry(id),
  removed_at text,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL
);
CREATE UNIQUE INDEX document_link_once ON document_link(document_id, entry_id) WHERE removed_at IS NULL;
CREATE INDEX document_link_entry_idx ON document_link(entry_id);

CREATE FUNCTION payday_guard_document() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.name, NEW.sha256, NEW.size, NEW.mime, NEW.company_id) IS DISTINCT FROM (OLD.name, OLD.sha256, OLD.size, OLD.mime, OLD.company_id)
    THEN RAISE EXCEPTION 'an archived file never changes'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER document_guard BEFORE UPDATE ON document FOR EACH ROW EXECUTE FUNCTION payday_guard_document();
-- The foreign key keeps a document as long as one of its links exists.
CREATE FUNCTION payday_guard_document_link() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.document_id, NEW.entry_id) IS DISTINCT FROM (OLD.document_id, OLD.entry_id) THEN RAISE EXCEPTION 'a document link never changes'; END IF;
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM journal_entry e WHERE e.id = OLD.entry_id AND e.hash IS NOT NULL)
    THEN RAISE EXCEPTION 'the document belongs to a booking posted in GoBD strict mode'; END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER document_link_guard BEFORE UPDATE OR DELETE ON document_link FOR EACH ROW EXECUTE FUNCTION payday_guard_document_link();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['document', 'document_link'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I TO payday_app USING (tenant_id = payday_tenant() AND payday_company_allowed(company_id)) WITH CHECK (tenant_id = payday_tenant() AND payday_company_allowed(company_id))', t || '_isolation', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON document, document_link TO payday_app;
