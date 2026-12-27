import type { LedgerLineDto } from "../api/client";
import { counterAccountsBySize } from "../entry/bookingLines";
import type { ColumnDef } from "../table/columns";

// Columns of the Kontoblatt (C16, same table as the journal).

export const LEDGER_COLUMNS: ColumnDef[] = [
  { id: "no", defaultVisible: true, width: 90 },
  { id: "date", defaultVisible: true, width: 100 },
  { id: "text", defaultVisible: true, width: 240 },
  { id: "counter", defaultVisible: true, width: 320 },
  { id: "partner", defaultVisible: true, width: 200 },
  { id: "taxCode", defaultVisible: true, width: 80 },
  { id: "debit", defaultVisible: true, width: 110 },
  { id: "credit", defaultVisible: true, width: 110 },
  { id: "balance", defaultVisible: true, width: 130 },
];

/** With one amount column (+ Soll, − Haben; Settings › Darstellung) instead of Soll and Haben. */
export const LEDGER_COLUMNS_SIGNED: ColumnDef[] = LEDGER_COLUMNS.flatMap((c) =>
  c.id === "debit" ? [{ id: "amount", defaultVisible: true, width: 120 }] : c.id === "credit" ? [] : [c],
);

export function ledgerSortValue(l: LedgerLineDto, id: string, partnerName?: (id: string) => string | undefined): string | number | bigint | undefined {
  switch (id) {
    case "partner":
      return l.partyIds?.[0] ? (partnerName?.(l.partyIds[0]) ?? l.partyIds[0]).toLowerCase() : undefined;
    case "no":
      return l.fiscalYear + String(l.number).padStart(10, "0");
    case "date":
      return l.date;
    case "text":
      return l.text;
    case "counter":
      // the account the cell names: the largest one
      return counterAccountsBySize((l.entryLines ?? []).filter((x) => l.counterAccounts.includes(x.account)), "")[0];
    case "taxCode":
      return l.taxCode;
    case "debit":
      return BigInt(l.debit);
    case "credit":
      return BigInt(l.credit);
    case "amount":
      return BigInt(l.debit) - BigInt(l.credit);
    case "balance":
      return BigInt(l.balance);
  }
  return undefined;
}
