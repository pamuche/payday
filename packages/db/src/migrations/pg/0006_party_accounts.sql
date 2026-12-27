-- Contacts as Personenkonten (PLAN C18): a Debitor and/or Kreditor number from the chart's
-- personal_accounts ranges, fixed once the contact has bookings; contacts can be deactivated.
ALTER TABLE party ADD COLUMN debitor_no text;
ALTER TABLE party ADD COLUMN kreditor_no text;
ALTER TABLE party ADD COLUMN active integer NOT NULL DEFAULT 1;
CREATE UNIQUE INDEX party_debitor_no ON party (company_id, debitor_no) WHERE debitor_no IS NOT NULL;
CREATE UNIQUE INDEX party_kreditor_no ON party (company_id, kreditor_no) WHERE kreditor_no IS NOT NULL;
-- Unused contacts can be deleted (contacts with bookings are deactivated instead).
GRANT DELETE ON party TO payday_app;
