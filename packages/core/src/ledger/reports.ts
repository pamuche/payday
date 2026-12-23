import type { IsoDate } from "../dates.js";
import { Money } from "../money.js";
import type { PostedEntry } from "./types.js";

/**
 * Read models over posted entries: Summen- und Saldenliste (SuSa) and Kontoblatt.
 * Pure functions; the caller passes the entries of the scope it wants (normally one
 * fiscal year, so "opening" includes the Eröffnungsbuchungen of that year).
 * Balances are debit-positive: a negative balance is a Haben-Saldo.
 */
export interface Period {
  from: IsoDate;
  to: IsoDate;
}

export interface TrialBalanceRow {
  account: string;
  /** Balance of all lines dated before `from`. */
  opening: Money;
  debit: Money;
  credit: Money;
  /** opening + debit − credit. */
  closing: Money;
}

export interface TrialBalance {
  period: Period;
  rows: TrialBalanceRow[];
  totals: Omit<TrialBalanceRow, "account">;
}

export function trialBalance(entries: readonly PostedEntry[], period: Period): TrialBalance {
  const acc = new Map<string, { opening: bigint; debit: bigint; credit: bigint }>();
  for (const e of entries) {
    if (e.date > period.to) continue;
    const before = e.date < period.from;
    for (const l of e.lines) {
      let a = acc.get(l.account);
      if (!a) acc.set(l.account, (a = { opening: 0n, debit: 0n, credit: 0n }));
      const c = l.amount.cents;
      if (before) a.opening += l.side === "debit" ? c : -c;
      else if (l.side === "debit") a.debit += c;
      else a.credit += c;
    }
  }
  const rows = [...acc.entries()]
    .sort(([a], [b]) => compareAccounts(a, b))
    .map(([account, a]) => ({
      account,
      opening: Money.fromCents(a.opening),
      debit: Money.fromCents(a.debit),
      credit: Money.fromCents(a.credit),
      closing: Money.fromCents(a.opening + a.debit - a.credit),
    }));
  const sum = (k: keyof Omit<TrialBalanceRow, "account">) => Money.sum(rows.map((r) => r[k]));
  return {
    period,
    rows,
    totals: { opening: sum("opening"), debit: sum("debit"), credit: sum("credit"), closing: sum("closing") },
  };
}

export interface AccountLedgerLine {
  entryId: string;
  number: number;
  fiscalYear: string;
  date: IsoDate;
  text: string;
  debit: Money;
  credit: Money;
  /** Running balance after this line. */
  balance: Money;
  /** The other accounts of the entry (Gegenkonten). */
  counterAccounts: string[];
  taxCode?: string;
  reverses?: string;
  /** Geschäftspartner of the entry's lines (C18), without duplicates. */
  partyIds?: string[];
}

export interface AccountLedger {
  account: string;
  period: Period;
  opening: Money;
  lines: AccountLedgerLine[];
  debit: Money;
  credit: Money;
  closing: Money;
}

export function accountLedger(
  entries: readonly PostedEntry[],
  account: string,
  period: Period,
): AccountLedger {
  let opening = 0n;
  const hits: { e: PostedEntry; debit: bigint; credit: bigint; taxCode: string | undefined }[] = [];
  for (const e of entries) {
    if (e.date > period.to) continue;
    const mine = e.lines.filter((l) => l.account === account);
    if (mine.length === 0) continue;
    let d = 0n;
    let c = 0n;
    for (const l of mine) if (l.side === "debit") d += l.amount.cents; else c += l.amount.cents;
    if (e.date < period.from) opening += d - c;
    else hits.push({ e, debit: d, credit: c, taxCode: mine.find((l) => l.taxCode)?.taxCode });
  }
  hits.sort((a, b) =>
    a.e.date < b.e.date ? -1 : a.e.date > b.e.date ? 1
    : a.e.fiscalYear.start !== b.e.fiscalYear.start ? (a.e.fiscalYear.start < b.e.fiscalYear.start ? -1 : 1)
    : a.e.number - b.e.number,
  );
  let bal = opening;
  let td = 0n;
  let tc = 0n;
  const lines = hits.map(({ e, debit, credit, taxCode }) => {
    bal += debit - credit;
    td += debit;
    tc += credit;
    const line: AccountLedgerLine = {
      entryId: e.id,
      number: e.number,
      fiscalYear: e.fiscalYear.label,
      date: e.date,
      text: e.text,
      debit: Money.fromCents(debit),
      credit: Money.fromCents(credit),
      balance: Money.fromCents(bal),
      counterAccounts: [...new Set(e.lines.map((l) => l.account).filter((a) => a !== account))],
    };
    if (taxCode) line.taxCode = taxCode;
    if (e.reverses) line.reverses = e.reverses;
    const parties = [...new Set(e.lines.flatMap((l) => (l.partyId ? [l.partyId] : [])))];
    if (parties.length) line.partyIds = parties;
    return line;
  });
  return {
    account,
    period,
    opening: Money.fromCents(opening),
    lines,
    debit: Money.fromCents(td),
    credit: Money.fromCents(tc),
    closing: Money.fromCents(bal),
  };
}

/** Numeric account numbers sort by value, others as text. */
function compareAccounts(a: string, b: string): number {
  if (/^\d+$/.test(a) && /^\d+$/.test(b) && a.length !== b.length) return a.length - b.length;
  return a < b ? -1 : a > b ? 1 : 0;
}
