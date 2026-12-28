import { daysBetween, type IsoDate, type Money } from "@payday/core";
import type { BankTransaction } from "./types.js";

// Duplicate detection (PLAN D7). Every stored transaction explains at most one incoming one, so
// identical twins stay two: the second is a duplicate only if two are stored already.

export interface StoredTransaction {
  id: string;
  bookingDate: IsoDate;
  amount: Money;
  name?: string;
  iban?: string;
  purpose: string;
  endToEndId?: string;
  bankRef?: string;
  fingerprint: string;
  format: string;
  /** Decided to be a duplicate: recognised again, but never offered as the possible original. */
  duplicate: boolean;
}

export type Match =
  | { kind: "new" }
  | { kind: "duplicate" | "uncertain"; id: string; by: "bank_ref" | "end_to_end" | "fingerprint" | "similar" };

const TAGS = /\b(svwz|eref|kref|mref|cred|debt|abwa|abwe)[+:]/g;
/** Lower case, umlauts written out, bank prefixes, spaces and punctuation removed. */
export function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .replace(TAGS, " ")
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

/** Dates, amount, counter-IBAN and purpose. Without a purpose the name takes its place. */
export function fingerprint(t: BankTransaction): string {
  return [t.bookingDate, t.valueDate, t.amount.cents.toString(), t.iban ?? "", normalizeText(t.purpose) || `n:${normalizeText(t.name ?? "")}`].join("|");
}

const words = (s: string) => new Set(s.toLowerCase().split(/[^\p{L}\p{N}]+/u).map(normalizeText).filter((w) => w.length >= 4));

/** Same counterparty as far as the two sources say; a source that doesn't name it can't rule it out. */
function similar(a: BankTransaction, b: StoredTransaction): boolean {
  if (a.iban && b.iban) return a.iban === b.iban;
  if (!a.name || !b.name) return true;
  const [x, y] = [normalizeText(a.name), normalizeText(b.name)];
  if (x.includes(y) || y.includes(x)) return true;
  const other = words(b.name);
  return [...words(a.name)].some((w) => other.has(w));
}

/** One match per incoming transaction, in order. `stored`: the same bank account only. */
export function matchTransactions(incoming: readonly BankTransaction[], format: string, stored: readonly StoredTransaction[]): Match[] {
  const out: (Match | undefined)[] = incoming.map(() => undefined);
  const free = new Set(stored);
  const byAmount = new Map<bigint, StoredTransaction[]>();
  for (const s of stored) byAmount.set(s.amount.cents, [...(byAmount.get(s.amount.cents) ?? []), s]);
  const prints = incoming.map(fingerprint);
  const pass = (by: Exclude<Match, { kind: "new" }>["by"], kind: "duplicate" | "uncertain", same: (t: BankTransaction, s: StoredTransaction, print: string) => boolean) =>
    incoming.forEach((t, i) => {
      if (out[i]) return;
      const hits = (byAmount.get(t.amount.cents) ?? []).filter((s) => free.has(s) && same(t, s, prints[i]!));
      const distance = (s: StoredTransaction) => Math.abs(daysBetween(t.bookingDate, s.bookingDate));
      const hit = hits.sort((a, b) => distance(a) - distance(b))[0];
      if (!hit) return;
      free.delete(hit);
      out[i] = { kind, id: hit.id, by };
    });
  const refsDiffer = (t: BankTransaction, s: StoredTransaction) => s.format === format && !!t.bankRef && !!s.bankRef && t.bankRef !== s.bankRef;

  // References are compared together with date and amount: some banks and senders use one twice.
  pass("bank_ref", "duplicate", (t, s) => s.format === format && !!t.bankRef && t.bankRef === s.bankRef && t.bookingDate === s.bookingDate);
  pass("fingerprint", "duplicate", (t, s, print) => s.fingerprint === print && !refsDiffer(t, s));
  pass("end_to_end", "duplicate", (t, s) => s.format !== format && !!t.endToEndId && t.endToEndId === s.endToEndId && t.bookingDate === s.bookingDate);
  // All data equal, only the bank's reference differs, and the stored one isn't in this file: ask.
  pass("fingerprint", "uncertain", (_t, s, print) => s.fingerprint === print);
  pass("similar", "uncertain", (t, s) => s.format !== format && !s.duplicate && Math.abs(daysBetween(t.bookingDate, s.bookingDate)) <= 2 && similar(t, s));
  return out.map((m) => m ?? { kind: "new" });
}
