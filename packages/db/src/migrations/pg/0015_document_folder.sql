-- Arranging documents (PLAN F2g): folders of the company's own (a tree, only in PayDay; files are not
-- moved), a name to show instead of the file name, and further contacts besides the main one.
CREATE TABLE document_folder (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  company_id uuid NOT NULL REFERENCES company(id),
  parent_id uuid REFERENCES document_folder(id),
  name text NOT NULL,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL
);
CREATE INDEX document_folder_company_idx ON document_folder(company_id);
ALTER TABLE document ADD COLUMN folder_id uuid REFERENCES document_folder(id);
ALTER TABLE document ADD COLUMN title text;
CREATE TABLE document_party (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  company_id uuid NOT NULL REFERENCES company(id),
  document_id uuid NOT NULL REFERENCES document(id),
  party_id uuid NOT NULL REFERENCES party(id),
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL,
  UNIQUE (document_id, party_id)
);
CREATE INDEX document_party_party_idx ON document_party(party_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['document_folder', 'document_party'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I TO payday_app USING (tenant_id = payday_tenant() AND payday_company_allowed(company_id)) WITH CHECK (tenant_id = payday_tenant() AND payday_company_allowed(company_id))', t || '_isolation', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON document_folder, document_party TO payday_app;
