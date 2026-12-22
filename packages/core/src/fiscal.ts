import {
  addDays,
  addMonths,
  floorDiv,
  daysInMonth,
  isIsoDate,
  isoDate,
  splitDate,
  type DateRange,
  type IsoDate,
} from "./dates.js";

export interface FiscalCalendarSettings {
  /** First month and day of a regular fiscal year, e.g. { month: 7, day: 1 }. */
  start: { month: number; day: number };
  /** Optional short first year (Rumpfwirtschaftsjahr). */
  firstYear?: DateRange;
}

export interface FiscalYear extends DateRange {
  /** "2026" for calendar years, "2026/27" otherwise. */
  label: string;
  short: boolean;
}

/** Problems with fiscal calendar settings; empty when valid. */
export function checkFiscalCalendar(s: FiscalCalendarSettings): string[] {
  const out: string[] = [];
  const { month, day } = s.start;
  if (!Number.isInteger(month) || month < 1 || month > 12)
    return ["fiscal_year.start: month must be 1–12"];
  // Feb 29 can't start a fiscal year: it does not exist every year.
  if (!Number.isInteger(day) || day < 1 || day > daysInMonth(2001, month))
    return [`fiscal_year.start: day must be 1–${daysInMonth(2001, month)}`];
  const f = s.firstYear;
  if (f) {
    if (!isIsoDate(f.start) || !isIsoDate(f.end))
      return [
        "fiscal_year.first_year: start and end must be dates (YYYY-MM-DD)",
      ];
    if (f.end < f.start)
      out.push("fiscal_year.first_year: end is before start");
    if (f.end > addDays(addMonths(f.start, 12), -1))
      out.push(
        "fiscal_year.first_year: longer than 12 months (§ 240 Abs. 2 HGB)",
      );
    const [, m, d] = splitDate(addDays(f.end, 1));
    if (m !== month || d !== day)
      out.push(
        "fiscal_year.first_year: must end the day before a regular fiscal year starts",
      );
  }
  return out;
}

function label(start: IsoDate, end: IsoDate): string {
  const ys = start.slice(0, 4);
  const ye = end.slice(0, 4);
  return ys === ye ? ys : `${ys}/${ye.slice(2)}`;
}

/**
 * The fiscal year containing `date`. Throws for dates before the short first year
 * (the company did not exist yet).
 */
export function fiscalYearOf(
  s: FiscalCalendarSettings,
  date: IsoDate,
): FiscalYear {
  const f = s.firstYear;
  if (f) {
    if (date < f.start)
      throw new RangeError(
        `${date} is before the first fiscal year (${f.start})`,
      );
    if (date <= f.end) {
      const regular = addDays(addMonths(f.start, 12), -1) === f.end;
      return {
        start: f.start,
        end: f.end,
        label: label(f.start, f.end),
        short: !regular,
      };
    }
  }
  const [y] = splitDate(date);
  let start = isoDate(y, s.start.month, s.start.day);
  if (date < start) start = isoDate(y - 1, s.start.month, s.start.day);
  const end = addDays(
    isoDate(Number(start.slice(0, 4)) + 1, s.start.month, s.start.day),
    -1,
  );
  return { start, end, label: label(start, end), short: false };
}

/** All fiscal years overlapping [from, to], in order. */
export function fiscalYearsBetween(
  s: FiscalCalendarSettings,
  from: IsoDate,
  to: IsoDate,
): FiscalYear[] {
  const out: FiscalYear[] = [];
  let d = s.firstYear && from < s.firstYear.start ? s.firstYear.start : from;
  while (d <= to) {
    const fy = fiscalYearOf(s, d);
    out.push(fy);
    d = addDays(fy.end, 1);
  }
  return out;
}

export type FilingPeriod = "monthly" | "quarterly" | "yearly";

export interface VatPeriod extends DateRange {
  /** "2026-03", "2026-Q1" or "2026". */
  id: string;
}

/** VAT return periods follow the calendar (§ 18 UStG), not the fiscal year. */
export function vatPeriodOf(filing: FilingPeriod, date: IsoDate): VatPeriod {
  const [y, m] = splitDate(date);
  if (filing === "monthly")
    return {
      id: `${y}-${String(m).padStart(2, "0")}`,
      start: isoDate(y, m, 1),
      end: isoDate(y, m, daysInMonth(y, m)),
    };
  if (filing === "quarterly") {
    const q = floorDiv(m - 1, 3) + 1;
    const sm = (q - 1) * 3 + 1;
    return {
      id: `${y}-Q${q}`,
      start: isoDate(y, sm, 1),
      end: isoDate(y, sm + 2, daysInMonth(y, sm + 2)),
    };
  }
  return { id: String(y), start: isoDate(y, 1, 1), end: isoDate(y, 12, 31) };
}
