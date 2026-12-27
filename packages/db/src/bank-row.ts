import type { BankTransaction } from "@payday/bank";
import { Money } from "@payday/core";

// A stored bank transaction, as import and booking read it.

export type BankTransactionStatus = "imported" | "uncertain" | "duplicate";

export interface BankTransactionRow extends BankTransaction {
  id: string;
  importId: string;
  bankId: string;
  status: BankTransactionStatus;
  duplicateOf?: string;
  /** The booking made from it or linked to it. */
  entryId?: string;
  entryStatus?: "draft" | "posted";
  /** The import made this booking by itself. */
  auto?: true;
}

type Row = Record<string, unknown>;
export const str = (v: unknown): string | undefined => (v === null || v === undefined ? undefined : String(v));
export const cents = (v: unknown): Money | undefined => (v === null || v === undefined ? undefined : Money.fromCents(BigInt(String(v))));
export const clean = <T extends object>(o: { [K in keyof T]: T[K] | undefined }): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

export function toRow(r: Row): BankTransactionRow {
  return clean<BankTransactionRow>({
    id: String(r.id),
    importId: String(r.import_id),
    bankId: String(r.bank_id),
    status: r.status as BankTransactionStatus,
    bookingDate: String(r.booking_date),
    valueDate: String(r.value_date),
    amount: cents(r.amount)!,
    purpose: String(r.purpose),
    name: str(r.name),
    iban: str(r.iban),
    bic: str(r.bic),
    bookingText: str(r.booking_text),
    endToEndId: str(r.end_to_end_id),
    mandateId: str(r.mandate_id),
    creditorId: str(r.creditor_id),
    bankRef: str(r.bank_ref),
    duplicateOf: str(r.duplicate_of),
    entryId: str(r.entry_id),
    entryStatus: str(r.entry_status) as BankTransactionRow["entryStatus"],
    auto: r.entry_id != null && r.entry_id === r.auto_entry ? true : undefined,
  });
}
