-- The booking the import made by itself (bank account against "Unzugeordnet", PLAN E6). While it equals
-- entry_id and the booking is untouched, undoing the import removes it too. No foreign key: it may
-- name a discarded draft.
ALTER TABLE bank_transaction ADD COLUMN auto_entry uuid;
