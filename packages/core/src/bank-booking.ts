import { daysBetween, type IsoDate } from "./dates.js";
import { simpleLines } from "./ledger/simple.js";
import type { EntryDraft } from "./ledger/types.js";
import { Money } from "./money.js";

// From a bank transaction to its booking: text, lines, and the search for payments that were booked
// by hand already.

/** What a booking needs to know about a bank transaction. */
export interface BankMovement {
  bookingDate: IsoDate;
  /** + in, − out. */
  amount: Money;
  name?: string;
  purpose: string;
  bookingText?: string;
}

const tidy = (s: string) => s.replace(/\s+/g, " ").trim();
const abs = (m: Money) => (m.isNegative() ? m.negate() : m);

/** The purpose without the references some banks append ("… EREF: 123 IBAN: DE…"). */
export function plainPurpose(purpose: string): string {
  const s = tidy(purpose);
  const cut = s.search(/(?:^|\s)(?:EREF|MREF|KREF|CRED|IBAN|BIC|TAN|FRP\d?):/);
  return cut > 0 ? s.slice(0, cut) : s;
}

const TEXT_MAX = 200;

/** The booking text: name and purpose as the bank wrote them. */
export function transactionText(t: BankMovement): string {
  return ([t.name, plainPurpose(t.purpose)].filter(Boolean).map((x) => tidy(x!)).join(": ") || t.bookingText || t.bookingDate).slice(0, TEXT_MAX);
}

/** The booking of a bank transaction against one account; its automatic tax code applies, if it has one. */
export function transactionDraft(id: string, t: BankMovement, moneyAccount: string, account: string): EntryDraft {
  const text = transactionText(t);
  const lines = simpleLines({ direction: t.amount.isNegative() ? "out" : "in", moneyAccount, counterAccount: account, amount: abs(t.amount), text });
  return { id, date: t.bookingDate, text, lines };
}

/** Chart role of the account that holds imported transactions until their Gegenkonto is known (PLAN E6). */
export const UNASSIGNED_ROLE = "unzugeordnet";

// ---------------------------------------------------------------- already booked by hand

/** What a booking moved on a bank account. */
export interface BookedMovement {
  entryId: string;
  date: IsoDate;
  /** Ledger account of the bank. */
  account: string;
  /** + in, − out. */
  amount: Money;
}

/** A booking by hand rarely has the bank's exact date (weekends, invoice date). */
export const BOOKED_WITHIN_DAYS = 10;

type Open = { id: string; account: string; date: IsoDate; amount: Money };

/**
 * Transactions that are probably booked already: same bank account, same amount, at most 10 days
 * apart. A booking explains only one transaction. Equal payments are paired in date order: as many
 * as possible, then with the fewest days between them.
 */
export function matchBooked<M extends BookedMovement>(open: readonly Open[], booked: readonly M[]): Map<string, M> {
  const groups = new Map<string, { t: Open[]; m: M[] }>();
  const key = (x: { account: string; amount: Money }) => `${x.account}|${x.amount.cents}`;
  for (const t of open) groups.set(key(t), { t: [...(groups.get(key(t))?.t ?? []), t], m: [] });
  for (const m of booked) groups.get(key(m))?.m.push(m);
  const out = new Map<string, M>();
  for (const g of groups.values()) if (g.m.length > 0) pairInOrder(g.t, g.m, out);
  return out;
}

function pairInOrder<M extends BookedMovement>(open: Open[], booked: M[], out: Map<string, M>): void {
  const byDate = (a: { date: IsoDate }, b: { date: IsoDate }) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  const t = [...open].sort(byDate);
  const m = [...booked].sort(byDate);
  // best[i][j]: the best pairing of t from i on with m from j on
  interface Best { pairs: number; days: number; take: "pair" | "t" | "m" | "end" }
  const better = (a: Best, b: Best) => (a.pairs !== b.pairs ? a.pairs > b.pairs : a.days < b.days);
  const best: Best[][] = Array.from({ length: t.length + 1 }, () => Array.from({ length: m.length + 1 }, (): Best => ({ pairs: 0, days: 0, take: "end" })));
  for (let i = t.length - 1; i >= 0; i--)
    for (let j = m.length - 1; j >= 0; j--) {
      let b: Best = { ...best[i + 1]![j]!, take: "t" };
      const skip: Best = { ...best[i]![j + 1]!, take: "m" };
      if (better(skip, b)) b = skip;
      const days = Math.abs(daysBetween(t[i]!.date, m[j]!.date));
      const rest = best[i + 1]![j + 1]!;
      const pair: Best = { pairs: rest.pairs + 1, days: rest.days + days, take: "pair" };
      if (days <= BOOKED_WITHIN_DAYS && !better(b, pair)) b = pair;
      best[i]![j] = b;
    }
  for (let i = 0, j = 0; i < t.length && j < m.length; ) {
    const { take } = best[i]![j]!;
    if (take === "pair") out.set(t[i]!.id, m[j]!);
    if (take !== "m") i++;
    if (take !== "t") j++;
  }
}
