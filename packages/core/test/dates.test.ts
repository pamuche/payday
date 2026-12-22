import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import {
  addDays,
  addMonths,
  daysBetween,
  isIsoDate,
  isoDate,
} from "../src/dates.js";

describe("dates", () => {
  it.each([
    ["2024-02-29", true],
    ["2025-02-29", false],
    ["1900-02-29", false],
    ["2000-02-29", true],
    ["2026-04-31", false],
    ["2026-13-01", false],
    ["26-01-01", false],
  ])("isIsoDate(%s) = %s", (d, ok) => expect(isIsoDate(d)).toBe(ok));

  it.each([
    ["2025-12-31", 1, "2026-01-01"],
    ["2024-02-28", 1, "2024-02-29"],
    ["2025-03-01", -1, "2025-02-28"],
    ["2026-01-01", -1, "2025-12-31"],
    ["2026-01-01", 365, "2027-01-01"],
  ])("addDays(%s, %i) = %s", (d, n, e) => expect(addDays(d, n)).toBe(e));

  it.each([
    ["2026-01-31", 1, "2026-02-28"],
    ["2024-01-31", 1, "2024-02-29"],
    ["2026-03-15", 12, "2027-03-15"],
    ["2026-03-15", -3, "2025-12-15"],
  ])("addMonths(%s, %i) = %s", (d, n, e) => expect(addMonths(d, n)).toBe(e));

  it("daysBetween counts leap days", () => {
    expect(daysBetween("2024-01-01", "2025-01-01")).toBe(366);
    expect(daysBetween("2025-01-01", "2026-01-01")).toBe(365);
  });

  it("addDays and daysBetween agree (property)", () => {
    const date = fc.record({
      y: fc.integer({ min: 1900, max: 2200 }),
      m: fc.integer({ min: 1, max: 12 }),
      d: fc.integer({ min: 1, max: 28 }),
    });
    fc.assert(
      fc.property(
        date,
        fc.integer({ min: -2000, max: 2000 }),
        ({ y, m, d }, n) => {
          const a = isoDate(y, m, d);
          const b = addDays(a, n);
          expect(daysBetween(a, b)).toBe(n);
          expect(addDays(b, -n)).toBe(a);
        },
      ),
    );
  });
});
