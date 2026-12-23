import type { LedgerLineDto } from "../api/client";
import type { ColumnDef } from "../table/columns";

// Columns of the Kontoblatt (C16, same table as the journal).

export const LEDGER_COLUMNS: ColumnDef[] = [
  { id: "no", defaultVisible: true, width: 90 },
  { id: "date", defaultVisible: true, width: 100 },
  { id: "text", defaultVisible: true, width: 240 },
  { id: "counter", defaultVisible: true, width: 200 },
  { id: "partner", defaultVisible: true, width: 200 },
  { id: "taxCode", defaultVisible: true, width: 80 },
  { id: "debit", defaultVisible: true, width: 110 },
  { id: "credit", defaultVisible: true, width: 110 },
  { id: "balance", defaultVisible: true, width: 130 },
];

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
      return l.counterAccounts[0];
    case "taxCode":
      return l.taxCode;
    case "debit":
      return BigInt(l.debit);
    case "credit":
      return BigInt(l.credit);
    case "balance":
      return BigInt(l.balance);
  }
  return undefined;
}
