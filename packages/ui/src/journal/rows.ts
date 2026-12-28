import type { Account, PostedDto } from "../api/client";
import type { ColumnDef } from "../table/columns";

// One journal row per posted entry, with the values the adjustable columns show (C16).

export type EntryStatus = "posted" | "reversed" | "reversal";

export interface JournalRow {
  entry: PostedDto;
  no: string;
  status: EntryStatus;
  /** Main debit/credit accounts (tax lines are in the tax columns). */
  debit: string[];
  credit: string[];
  /** Σ debit of all lines = the entry's total, in cents. */
  amount: bigint;
  taxCodes: string[];
  tax: bigint;
  /** Geschäftspartner ids of the lines (C18), without duplicates. */
  partners: string[];
  reversedBy?: string | undefined;
}

export const JOURNAL_COLUMNS: ColumnDef[] = [
  { id: "no", defaultVisible: true, width: 90 },
  { id: "date", defaultVisible: true, width: 100 },
  { id: "documents", defaultVisible: true, width: 100 },
  { id: "text", defaultVisible: true, width: 220 },
  { id: "debit", defaultVisible: true, width: 180 },
  { id: "credit", defaultVisible: true, width: 180 },
  { id: "amount", defaultVisible: true, width: 110 },
  { id: "partner", defaultVisible: true, width: 200 },
  { id: "taxCode", defaultVisible: true, width: 90 },
  { id: "tax", defaultVisible: false, width: 100 },
  { id: "status", defaultVisible: true, width: 110 },
  { id: "lines", defaultVisible: false, width: 70 },
  { id: "postedAt", defaultVisible: false, width: 150 },
  { id: "postedBy", defaultVisible: false, width: 120 },
  { id: "id", defaultVisible: false, width: 280 },
];

/** The journal's columns plus one per booking category (C14), shown by default. */
export function journalColumns(categories: readonly { id: string }[], vat = true): ColumnDef[] {
  const base = vat ? JOURNAL_COLUMNS : JOURNAL_COLUMNS.filter((c) => c.id !== "taxCode" && c.id !== "tax");
  return [...base, ...categories.map((c) => ({ id: `cat.${c.id}`, defaultVisible: true, width: 130 }))];
}

export function journalRows(entries: PostedDto[]): JournalRow[] {
  const reversedBy = new Map<string, string>();
  for (const e of entries) if (e.reverses) reversedBy.set(e.reverses, e.id);
  return entries.map((e) => {
    const main = e.lines.filter((l) => l.kind === "main");
    const uniq = (xs: string[]) => [...new Set(xs)];
    const by = reversedBy.get(e.id);
    return {
      entry: e,
      no: `${e.fiscalYear.label}/${e.number}`,
      status: e.reverses ? "reversal" : by ? "reversed" : "posted",
      debit: uniq(main.filter((l) => l.side === "debit").map((l) => l.account)),
      credit: uniq(main.filter((l) => l.side === "credit").map((l) => l.account)),
      amount: e.lines.filter((l) => l.side === "debit").reduce((a, l) => a + BigInt(l.amount), 0n),
      taxCodes: uniq(e.lines.flatMap((l) => (l.taxCode ? [l.taxCode] : []))),
      tax: e.lines.filter((l) => l.kind === "tax").reduce((a, l) => a + BigInt(l.amount), 0n),
      partners: uniq(e.lines.flatMap((l) => (l.partyId ? [l.partyId] : []))),
      reversedBy: by,
    };
  });
}

/** A row may be reversed when it is an ordinary posted entry that has not been reversed yet. */
export const canReverse = (r: JournalRow) => r.status === "posted";

/** Sort value of a column. */
export function sortValue(r: JournalRow, id: string, partnerName?: (id: string) => string | undefined, documentsOf?: ReadonlyMap<string, unknown[]>): string | number | bigint | undefined {
  const e = r.entry;
  switch (id) {
    case "partner":
      return r.partners[0] ? (partnerName?.(r.partners[0]) ?? r.partners[0]).toLowerCase() : undefined;
    case "documents":
      return documentsOf?.get(e.id)?.length ?? 0;
    case "no":
      return e.fiscalYear.start + String(e.number).padStart(10, "0");
    case "date":
      return e.date;
    case "text":
      return e.text;
    case "debit":
      return r.debit[0];
    case "credit":
      return r.credit[0];
    case "amount":
      return r.amount;
    case "taxCode":
      return r.taxCodes[0];
    case "tax":
      return r.tax;
    case "status":
      return r.status;
    case "lines":
      return e.lines.length;
    case "postedAt":
      return e.postedAt;
    case "postedBy":
      return e.postedBy;
    case "id":
      return e.id;
  }
  if (id.startsWith("cat.")) return e.categories?.[id.slice(4)];
  return undefined;
}

export const accountLabel = (no: string, byNo: Map<string, Account>) => {
  const a = byNo.get(no);
  return a ? `${no} ${a.name}` : no;
};

