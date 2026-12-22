import { describe, expect, it } from "vitest";
import {
  checkFiscalCalendar,
  fiscalYearOf,
  fiscalYearsBetween,
  vatPeriodOf,
} from "../src/fiscal.js";

const calendar = { start: { month: 1, day: 1 } };
const julyToJune = { start: { month: 7, day: 1 } };
const withShortFirst = {
  start: { month: 7, day: 1 },
  firstYear: { start: "2025-03-15", end: "2025-06-30" },
};

describe("fiscal calendar", () => {
  it("calendar year", () => {
    expect(fiscalYearOf(calendar, "2026-05-10")).toEqual({
      start: "2026-01-01",
      end: "2026-12-31",
      label: "2026",
      short: false,
    });
  });
  it.each([
    ["2026-06-30", "2025-07-01", "2026-06-30", "2025/26"],
    ["2026-07-01", "2026-07-01", "2027-06-30", "2026/27"],
    ["2027-02-28", "2026-07-01", "2027-06-30", "2026/27"],
  ])("1 July – 30 June: %s is in %s – %s", (d, start, end, label) => {
    expect(fiscalYearOf(julyToJune, d)).toEqual({
      start,
      end,
      label,
      short: false,
    });
  });
  it("short first year (Rumpfwirtschaftsjahr), then regular years", () => {
    expect(fiscalYearOf(withShortFirst, "2025-04-01")).toEqual({
      start: "2025-03-15",
      end: "2025-06-30",
      label: "2025",
      short: true,
    });
    expect(fiscalYearOf(withShortFirst, "2025-07-01").start).toBe("2025-07-01");
    expect(() => fiscalYearOf(withShortFirst, "2025-03-14")).toThrow(
      /before the first fiscal year/,
    );
  });
  it("lists the years overlapping a range without gaps", () => {
    const ys = fiscalYearsBetween(withShortFirst, "2025-01-01", "2027-01-01");
    expect(ys.map((y) => `${y.start}..${y.end}`)).toEqual([
      "2025-03-15..2025-06-30",
      "2025-07-01..2026-06-30",
      "2026-07-01..2027-06-30",
    ]);
  });
  it.each([
    [{ start: { month: 2, day: 29 } }, /day must be 1–28/],
    [{ start: { month: 13, day: 1 } }, /month/],
    [
      {
        start: { month: 1, day: 1 },
        firstYear: { start: "2025-03-15", end: "2025-11-30" },
      },
      /day before a regular fiscal year/,
    ],
    [
      {
        start: { month: 1, day: 1 },
        firstYear: { start: "2024-12-01", end: "2025-12-31" },
      },
      /longer than 12 months/,
    ],
    [
      {
        start: { month: 1, day: 1 },
        firstYear: { start: "2025-12-31", end: "2025-06-30" },
      },
      /end is before start/,
    ],
  ])("rejects invalid settings %#", (s, msg) => {
    expect(checkFiscalCalendar(s).join("\n")).toMatch(msg);
  });
});

describe("VAT periods follow the calendar, not the fiscal year", () => {
  it.each([
    ["monthly", "2026-02-14", "2026-02", "2026-02-01", "2026-02-28"],
    ["quarterly", "2026-05-31", "2026-Q2", "2026-04-01", "2026-06-30"],
    ["quarterly", "2026-12-31", "2026-Q4", "2026-10-01", "2026-12-31"],
    ["yearly", "2024-02-29", "2024", "2024-01-01", "2024-12-31"],
  ] as const)("%s %s → %s", (f, d, id, start, end) => {
    expect(vatPeriodOf(f, d)).toEqual({ id, start, end });
  });
});
