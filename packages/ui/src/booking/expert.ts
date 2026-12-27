import { Money, type DraftLine } from "@payday/core";
import { parseAmount } from "./format";

// Expert mode (C2): a free Soll/Haben grid. One row = one line with an amount on exactly one
// side. Amounts are gross (as on the Beleg); a tax code on a row lets the core split it.

export interface GridRow {
  key: string;
  account?: string | undefined;
  debit: string;
  credit: string;
  /** "" = no tax (or the account's automatic code) */
  taxCode: string;
  text: string;
  partyId?: string | undefined;
  /** Only for a booking opened for editing whose tax only reproduces from the net amount. */
  amountIs?: "net" | undefined;
}

export type RowProblem = "account" | "amount" | "both_sides";

export interface GridResult {
  lines: DraftLine[];
  /** Problems per row key; empty rows are ignored. */
  problems: Map<string, RowProblem>;
  debit: Money;
  credit: Money;
  /** debit − credit of the entered (gross) amounts. */
  difference: Money;
}

let n = 0;
export function emptyRow(): GridRow {
  return { key: `r${++n}`, debit: "", credit: "", taxCode: "", text: "" };
}

export function isEmptyRow(r: GridRow): boolean {
  return !r.account && !r.debit.trim() && !r.credit.trim() && !r.text.trim();
}

export function evaluateGrid(rows: readonly GridRow[], lang: "de" | "en", opts: { vat: boolean; autoAccounts: ReadonlySet<string> }): GridResult {
  const lines: DraftLine[] = [];
  const problems = new Map<string, RowProblem>();
  let debit = 0n;
  let credit = 0n;
  for (const r of rows) {
    if (isEmptyRow(r)) continue;
    const d = r.debit.trim() ? parseAmount(r.debit, lang) : undefined;
    const c = r.credit.trim() ? parseAmount(r.credit, lang) : undefined;
    if ((r.debit.trim() && (!d || d.cents <= 0n)) || (r.credit.trim() && (!c || c.cents <= 0n))) {
      problems.set(r.key, "amount");
      continue;
    }
    if (d && c) {
      problems.set(r.key, "both_sides");
      continue;
    }
    const amount = d ?? c;
    if (!amount) {
      problems.set(r.key, "amount");
      continue;
    }
    if (!r.account) {
      problems.set(r.key, "account");
      continue;
    }
    if (d) debit += d.cents;
    else credit += amount.cents;
    const line: DraftLine = { account: r.account, side: d ? "debit" : "credit", amount, amountIs: r.amountIs ?? "gross" };
    // Without VAT: never a tax code. An automatic account keeps its own code (undefined).
    if (!opts.vat) line.taxCode = null;
    else if (r.taxCode) line.taxCode = r.taxCode;
    else if (!opts.autoAccounts.has(r.account)) line.taxCode = null;
    if (r.text.trim()) line.text = r.text.trim();
    if (r.partyId) line.partyId = r.partyId;
    lines.push(line);
  }
  return {
    lines,
    problems,
    debit: Money.fromCents(debit),
    credit: Money.fromCents(credit),
    difference: Money.fromCents(debit - credit),
  };
}

/** Put the difference on the side that balances it, in the first empty row (or a new one). */
export function balanceRows(rows: readonly GridRow[], difference: Money, lang: "de" | "en"): GridRow[] {
  if (difference.isZero()) return [...rows];
  const amount = Money.fromCents(difference.cents < 0n ? -difference.cents : difference.cents).format(lang === "en" ? "en" : "de-DE");
  const side = difference.cents > 0n ? "credit" : "debit";
  const out = [...rows];
  let i = out.findIndex((r) => !r.debit.trim() && !r.credit.trim());
  if (i < 0) {
    out.push(emptyRow());
    i = out.length - 1;
  }
  out[i] = { ...out[i]!, debit: "", credit: "", [side]: amount };
  return out;
}
