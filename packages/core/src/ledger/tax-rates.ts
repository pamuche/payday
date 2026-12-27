import type { ConfigIssue } from "../config.js";
import { isIsoDate } from "../dates.js";

// Rate periods of a tax code in the company's copy of its tax code file (PLAN 3.6, 3.13):
// "neuer Satz ab …". A rate in force on a date that already has posted bookings can't change,
// so periods starting on or before the last posting date stay as they are, and new periods
// must start after it.

export interface RatePeriod {
  from: string;
  /** Percent as an exact decimal string, e.g. "19" or "5.5". */
  rate: string;
}

export function checkRatePeriods(before: readonly RatePeriod[], after: readonly RatePeriod[], postedUntil: string | null): ConfigIssue[] {
  const issues: ConfigIssue[] = [];
  const bad = (path: string, message: string, code?: string, params?: Record<string, string>) =>
    issues.push({ path, message, ...(code ? { code } : {}), ...(params ? { params } : {}) });
  if (after.length === 0) bad("rates", "at least one rate period is required", "rate_required");
  after.forEach((p, i) => {
    if (!isIsoDate(p.from)) bad(`rates[${i}].from`, `invalid date ${p.from}`, "date", { date: p.from });
    if (!/^\d{1,3}(\.\d{1,4})?$/.test(p.rate) || Number(p.rate) > 100) bad(`rates[${i}].rate`, `invalid rate ${p.rate} (percent, e.g. 19 or 5.5)`, "rate_invalid", { value: p.rate });
    if (i > 0 && p.from <= after[i - 1]!.from) bad(`rates[${i}].from`, "periods must be in date order, each with its own start date", "rate_order");
  });
  if (postedUntil) {
    const fixed = (list: readonly RatePeriod[]) => JSON.stringify(list.filter((p) => p.from <= postedUntil));
    if (fixed(before) !== fixed(after))
      bad("rates", `bookings are posted up to ${postedUntil}; rates in force until then can't change; add a new rate from a later date`, "rate_locked", { date: postedUntil });
  }
  return issues;
}
