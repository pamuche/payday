import { Money, addDays, type IsoDate } from "@payday/core";
import type { BankIssue, BankStatement, BankTransaction } from "./types.js";

// Balance check (PLAN D7a): opening + transactions = closing, and the statement continues what is
// already imported. Results are hints, they never stop an import.

export interface KnownBalances {
  /** Periods imported before, with their balances. */
  periods: { from: IsoDate; to: IsoDate; opening?: Money; closing?: Money }[];
  /** Transactions counted on the account. */
  transactions: { bookingDate: IsoDate; amount: Money }[];
}

const amounts = (expected: Money, actual: Money) => ({
  expected: expected.format("de-DE"), expectedEn: expected.format("en"), actual: actual.format("de-DE"), actualEn: actual.format("en"),
});

/** `isNew`: whether the transaction is added by this import (duplicates are already in `known`). */
export function checkBalances(statements: readonly BankStatement[], known: KnownBalances, isNew: (t: BankTransaction) => boolean): BankIssue[] {
  const out: BankIssue[] = [];
  const periods = [...known.periods];
  const txs = [...known.transactions];
  const between = (from: IsoDate, to: IsoDate) => Money.sum(txs.filter((t) => t.bookingDate >= from && t.bookingDate <= to).map((t) => t.amount));
  for (const s of statements) {
    if (s.opening && s.closing) {
      const expected = s.opening.add(Money.sum(s.transactions.map((t) => t.amount)));
      if (!expected.equals(s.closing))
        out.push({
          code: "bank_balance_mismatch",
          message: `opening balance + transactions = ${expected.format("en")}, but the closing balance is ${s.closing.format("en")}`,
          params: { ...amounts(expected, s.closing), from: s.from ?? "", to: s.to ?? "" },
        });
    }
    if (s.from && s.to) {
      const issue = continues({ ...s, from: s.from, to: s.to }, periods, between);
      if (issue) out.push(issue);
      const overlap = periods.filter((p) => p.from <= s.to! && p.to >= s.from!);
      // the same day at the end of one and the start of the next statement is normal
      if (overlap.some((p) => p.to > s.from! && p.from < s.to!)) {
        const from = overlap.reduce((d, p) => (p.from < d ? p.from : d), s.to);
        const to = overlap.reduce((d, p) => (p.to > d ? p.to : d), s.from);
        const range = { from: from > s.from ? from : s.from, to: to < s.to ? to : s.to };
        out.push({ code: "bank_overlap", message: `${range.from} to ${range.to} was imported before`, params: range });
      }
      periods.push({ from: s.from, to: s.to, ...(s.opening ? { opening: s.opening } : {}), ...(s.closing ? { closing: s.closing } : {}) });
    }
    for (const t of s.transactions) if (isNew(t)) txs.push(t);
  }
  return out;
}

function continues(
  s: BankStatement & { from: IsoDate; to: IsoDate },
  periods: KnownBalances["periods"],
  between: (from: IsoDate, to: IsoDate) => Money,
): BankIssue | undefined {
  if (periods.length === 0) return undefined;
  const gap = (from: IsoDate, to: IsoDate): BankIssue => ({ code: "bank_gap", message: `missing period ${from} to ${to}`, params: { from, to } });
  const latest = periods.reduce((d, p) => (p.to > d ? p.to : d), periods[0]!.to);
  const earliest = periods.reduce((d, p) => (p.from < d ? p.from : d), periods[0]!.from);

  // Older than everything imported: its closing balance must be the first opening balance.
  if (s.to < earliest || (s.to === earliest && s.from < earliest)) {
    const next = periods.find((p) => p.from === earliest && p.opening);
    if (s.closing && next?.opening) {
      if (s.closing.equals(next.opening)) return undefined;
      if (addDays(s.to, 1) >= earliest) return mismatch(s.closing, next.opening, earliest);
    }
    return addDays(s.to, 1) < earliest ? gap(addDays(s.to, 1), addDays(earliest, -1)) : undefined;
  }

  const anchors = periods.filter((p) => p.closing);
  if (s.opening && anchors.length > 0) {
    const expected = (p: (typeof anchors)[number]) =>
      p.to < s.from ? p.closing!.add(between(addDays(p.to, 1), addDays(s.from, -1))) : p.closing!.subtract(between(s.from, p.to));
    // several statements per day: the next one starts with the closing balance of the same day
    if (anchors.some((p) => expected(p).equals(s.opening!) || (p.to === s.from && p.closing!.equals(s.opening!)))) return undefined;
    if (addDays(latest, 1) >= s.from) return mismatch(expected(anchors.reduce((a, p) => (p.to > a.to ? p : a))), s.opening, s.from);
  }
  return addDays(latest, 1) < s.from ? gap(addDays(latest, 1), addDays(s.from, -1)) : undefined;
}

const mismatch = (expected: Money, actual: Money, date: IsoDate): BankIssue => ({
  code: "bank_opening_mismatch",
  message: `the balance on ${date} should be ${expected.format("en")} after the earlier imports, but the statement says ${actual.format("en")}`,
  params: { ...amounts(expected, actual), date },
});
