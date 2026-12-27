-- Batch editing (PLAN C15): one batch changes many bookings in one transaction. Each item links
-- the original booking to what was done with it (changed in place, or Storno + new entry), and
-- keeps the booking as it was, so the whole batch can be undone by the same rules.
CREATE TABLE batch (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenant(id),
  company_id text NOT NULL REFERENCES company(id),
  change text NOT NULL,
  undoes text REFERENCES batch(id),
  undone_by text REFERENCES batch(id),
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL
);

CREATE TABLE batch_item (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenant(id),
  company_id text NOT NULL REFERENCES company(id),
  batch_id text NOT NULL REFERENCES batch(id),
  position integer NOT NULL,
  entry_id text NOT NULL REFERENCES journal_entry(id),
  action text NOT NULL CHECK (action IN ('unchanged', 'categories', 'in_place', 'storno_and_new')),
  reversal_id text REFERENCES journal_entry(id),
  new_entry_id text REFERENCES journal_entry(id),
  before text NOT NULL,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  origin_device text NOT NULL,
  UNIQUE (batch_id, position)
);
CREATE INDEX batch_item_entry_idx ON batch_item(company_id, entry_id);
