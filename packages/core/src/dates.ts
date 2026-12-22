// Calendar dates as ISO strings "YYYY-MM-DD". They sort correctly as strings.
// Pure arithmetic only: no Date.now(), no time zones.

export type IsoDate = string;

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Integer division rounding toward −∞, for calendar arithmetic on small integers. */
export function floorDiv(a: number, b: number): number {
  const r = ((a % b) + b) % b;
  return (a - r) / b;
}

export function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export function daysInMonth(y: number, m: number): number {
  return [31, isLeapYear(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][
    m - 1
  ]!;
}

export function isIsoDate(s: unknown): s is IsoDate {
  if (typeof s !== "string") return false;
  const m = ISO.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo);
}

export function splitDate(d: IsoDate): [number, number, number] {
  const m = ISO.exec(d);
  if (!m || !isIsoDate(d)) throw new RangeError(`invalid date: ${d}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function isoDate(y: number, m: number, d: number): IsoDate {
  const s = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  if (!isIsoDate(s)) throw new RangeError(`invalid date: ${s}`);
  return s;
}

/** Add (or subtract) whole days. */
export function addDays(date: IsoDate, days: number): IsoDate {
  let [y, m, d] = splitDate(date);
  let n = days;
  while (n > 0) {
    if (d < daysInMonth(y, m)) d++;
    else if (m < 12) [m, d] = [m + 1, 1];
    else [y, m, d] = [y + 1, 1, 1];
    n--;
  }
  while (n < 0) {
    if (d > 1) d--;
    else if (m > 1) [m, d] = [m - 1, daysInMonth(y, m - 1)];
    else [y, m, d] = [y - 1, 12, 31];
    n++;
  }
  return isoDate(y, m, d);
}

/** Add whole months; the day is clamped to the end of the target month. */
export function addMonths(date: IsoDate, months: number): IsoDate {
  const [y, m, d] = splitDate(date);
  const total = y * 12 + (m - 1) + months;
  const ny = floorDiv(total, 12);
  const nm = (total % 12) + 1;
  return isoDate(ny, nm, Math.min(d, daysInMonth(ny, nm)));
}

/** Number of days from a to b (b − a). */
export function daysBetween(a: IsoDate, b: IsoDate): number {
  return dayNumber(b) - dayNumber(a);
}

function dayNumber(date: IsoDate): number {
  // Days since 0000-03-01 (proleptic Gregorian), standard civil-from-days inverse.
  const [yy, m, d] = splitDate(date);
  const y = m <= 2 ? yy - 1 : yy;
  const era = floorDiv(y, 400);
  const yoe = y - era * 400;
  const mp = (m + 9) % 12;
  const doy = floorDiv(153 * mp + 2, 5) + d - 1;
  const doe = yoe * 365 + floorDiv(yoe, 4) - floorDiv(yoe, 100) + doy;
  return era * 146097 + doe;
}

export interface DateRange {
  start: IsoDate;
  end: IsoDate;
}

export function inRange(date: IsoDate, r: DateRange): boolean {
  return date >= r.start && date <= r.end;
}
