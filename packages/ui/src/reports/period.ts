import type { FiscalYearDto } from "../api/client";

// Report periods inside one fiscal year: the whole year, its quarters and its months.
// Quarters and months count from the fiscal year's start, so a year from July works too;
// a short fiscal year ends with a shorter last period.

export interface ReportPeriod {
  id: string;
  kind: "year" | "quarter" | "month";
  /** Quarter number (1–4) or the month's calendar month (1–12). */
  n?: number;
  from: string;
  to: string;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (s: string) => new Date(`${s}T00:00:00Z`);

/** The first day of the month `k` months after the month of `start`. */
function monthStart(start: string, k: number): Date {
  const d = day(start);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + k, 1));
}

export function periodsOf(fy: FiscalYearDto): ReportPeriod[] {
  const out: ReportPeriod[] = [{ id: "year", kind: "year", from: fy.start, to: fy.end }];
  const months: ReportPeriod[] = [];
  for (let k = 0; ; k++) {
    const s = k === 0 ? fy.start : iso(monthStart(fy.start, k));
    if (s > fy.end) break;
    const e = new Date(monthStart(fy.start, k + 1).getTime() - 86_400_000);
    const to = iso(e) > fy.end ? fy.end : iso(e);
    const m = day(s).getUTCMonth() + 1;
    months.push({ id: `m${s.slice(0, 7)}`, kind: "month", n: m, from: s, to });
  }
  for (let q = 0; q * 3 < months.length; q++) {
    const part = months.slice(q * 3, q * 3 + 3);
    out.push({ id: `q${q + 1}`, kind: "quarter", n: q + 1, from: part[0]!.from, to: part[part.length - 1]!.to });
  }
  return [...out, ...months];
}

/** A balance in German style: the amount without sign and S (Soll) or H (Haben). */
export function saldo(cents: bigint): { abs: bigint; side: "S" | "H" | "" } {
  if (cents === 0n) return { abs: 0n, side: "" };
  return cents > 0n ? { abs: cents, side: "S" } : { abs: -cents, side: "H" };
}

/** Adds n days to an ISO date. */
export function addDays(d: string, n: number): string {
  const x = day(d);
  x.setUTCDate(x.getUTCDate() + n);
  return iso(x);
}
