import type { IsoDate } from "../dates.js";
import type { PostedEntry } from "./types.js";

/** Journal search (M2): all given criteria must match. */
export interface EntryQuery {
  /** Case-insensitive, in the entry text, line texts or the number ("12" or "2026/12"). */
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

export function matchEntry(e: PostedEntry, q: EntryQuery): boolean {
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
  const t = q.text?.trim().toLowerCase();
  if (t) {
    const hay = [e.text, ...e.lines.map((l) => l.text ?? ""), String(e.number), `${e.fiscalYear.label}/${e.number}`]
      .join("\n")
      .toLowerCase();
    if (!hay.includes(t)) return false;
  }
  return true;
}
