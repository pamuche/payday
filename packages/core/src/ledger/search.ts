import type { IsoDate } from "../dates.js";
import type { PostedEntry } from "./types.js";

/** Journal search (M2): all given criteria must match. */
export interface EntryQuery {
  /**
   * Free search over every column (case-insensitive; every word must match somewhere): number
   * ("12", "2026/12"), date (2026-01-15, 15.01.2026), texts, accounts (number and name), tax codes,
   * amounts (119,00 / 1.190,00 / 119.00), Geschäftspartner and category values.
   */
  text?: string;
  from?: IsoDate;
  to?: IsoDate;
  /** Entries with at least one line on this account. */
  account?: string;
  /** Amount range in cents, matched against each line amount. */
  minCents?: bigint;
  maxCents?: bigint;
  /** Entries with at least one line for this Geschäftspartner (C18). */
  partyId?: string;
}

/** Names the free search also looks at; the core itself only knows numbers and ids. */
export interface SearchNames {
  account?: (number: string) => string | undefined;
  party?: (id: string) => string | undefined;
  /** The entry's category values. */
  categories?: readonly string[];
}

/** An amount as a user may type it: 1.190,00 · 1190,00 · 1190.00 · 1,190.00 */
export function amountForms(cents: bigint): string[] {
  const neg = cents < 0n;
  const abs = neg ? -cents : cents;
  const int = (abs / 100n).toString();
  const frac = (abs % 100n).toString().padStart(2, "0");
  const grouped = (sep: string) => int.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
  return [`${grouped(".")},${frac}`, `${int},${frac}`, `${int}.${frac}`, `${grouped(",")}.${frac}`];
}

export function matchEntry(e: PostedEntry, q: EntryQuery, names: SearchNames = {}): boolean {
  if (q.from && e.date < q.from) return false;
  if (q.to && e.date > q.to) return false;
  if (q.account && !e.lines.some((l) => l.account === q.account)) return false;
  if (q.partyId && !e.lines.some((l) => l.partyId === q.partyId)) return false;
  if (q.minCents !== undefined || q.maxCents !== undefined) {
    const hit = e.lines.some(
      (l) =>
        (q.minCents === undefined || l.amount.cents >= q.minCents) &&
        (q.maxCents === undefined || l.amount.cents <= q.maxCents),
    );
    if (!hit) return false;
  }
  const words = q.text?.trim().toLowerCase().split(/\s+/).filter(Boolean) ?? [];
  if (words.length) {
    const [y, m, d] = e.date.split("-");
    const parts = [e.text, String(e.number), `${e.fiscalYear.label}/${e.number}`, e.date, `${d}.${m}.${y}`, ...(names.categories ?? [])];
    for (const l of e.lines) {
      parts.push(l.text ?? "", l.account, names.account?.(l.account) ?? "", l.taxCode ?? "", ...amountForms(l.amount.cents));
      if (l.partyId) parts.push(names.party?.(l.partyId) ?? "");
    }
    if (!matchesWords(parts, q.text)) return false;
  }
  return true;
}

/**
 * One search field for a list: every word of `text` must appear somewhere in `parts`
 * (case ignored). Empty text matches everything.
 */
export function matchesWords(parts: readonly string[], text: string | undefined): boolean {
  const words = text?.trim().toLowerCase().split(/\s+/).filter(Boolean) ?? [];
  if (!words.length) return true;
  const hay = parts.join("\n").toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** A date as ISO and as DD.MM.YYYY, for searching. */
export function dateForms(iso: string): string[] {
  const [y, m, d] = iso.split("-");
  return [iso, `${d}.${m}.${y}`];
}
