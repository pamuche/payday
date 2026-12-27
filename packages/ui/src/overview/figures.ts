import type { Account, PostedDto } from "../api/client";

// Overview figures (L2, L3, L5), pure: no React, no fetching. Amounts are bigint cents.
// Erträge are revenue accounts (credit side positive), Aufwand expense accounts (debit side positive).

export interface ResultFigures {
  revenue: bigint;
  expense: bigint;
  result: bigint;
}

const ZERO: ResultFigures = { revenue: 0n, expense: 0n, result: 0n };

function add(f: ResultFigures, type: Account["type"] | undefined, side: "debit" | "credit", cents: bigint): ResultFigures {
  const signed = side === "debit" ? cents : -cents;
  if (type === "revenue") return { ...f, revenue: f.revenue - signed, result: f.result - signed };
  if (type === "expense") return { ...f, expense: f.expense + signed, result: f.result - signed };
  return f;
}

/** Umsatz, Kosten and Ergebnis of the bookings dated in [from, to]. */
export function resultOf(entries: readonly PostedDto[], typeOf: (account: string) => Account["type"] | undefined, from: string, to: string): ResultFigures {
  let f = ZERO;
  for (const e of entries) {
    if (e.date < from || e.date > to) continue;
    for (const l of e.lines) f = add(f, typeOf(l.account), l.side, BigInt(l.amount));
  }
  return f;
}

/** First day of the month `n` months after the month of `iso` (YYYY-MM-DD). */
export function addMonths(iso: string, n: number): string {
  const [y, m] = iso.split("-").map(Number) as [number, number];
  const k = y * 12 + (m - 1) + n;
  return `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}-01`;
}

/** Last day of the month of `iso`. */
export function monthEnd(iso: string): string {
  const next = addMonths(iso, 1);
  const d = new Date(`${next}T00:00:00Z`);
  d.setUTCDate(0);
  return d.toISOString().slice(0, 10);
}

export interface MonthFigures extends ResultFigures {
  month: string; // YYYY-MM
}

/** One bucket per month from `start` to `end` (a fiscal year: up to 12, fewer for a short year). */
export function monthlyResults(entries: readonly PostedDto[], typeOf: (account: string) => Account["type"] | undefined, start: string, end: string): MonthFigures[] {
  const out: MonthFigures[] = [];
  for (let m = `${start.slice(0, 7)}-01`; m <= end; m = addMonths(m, 1)) {
    const from = m < start ? start : m;
    const to = monthEnd(m) > end ? end : monthEnd(m);
    out.push({ month: m.slice(0, 7), ...resultOf(entries, typeOf, from, to) });
  }
  return out;
}
