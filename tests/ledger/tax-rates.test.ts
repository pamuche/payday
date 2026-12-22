import { describe, expect, it } from "vitest";
import { checkRatePeriods } from "../../packages/core/src/index.js";

const base = [
  { from: "2007-01-01", rate: "19" },
  { from: "2020-07-01", rate: "16" },
  { from: "2021-01-01", rate: "19" },
];
const paths = (after: typeof base, until: string | null) => checkRatePeriods(base, after, until).map((i) => i.path);

describe("tax code rate periods (A11, neuer Satz ab)", () => {
  it("a new rate after the last posting is allowed", () => {
    expect(paths([...base, { from: "2027-01-01", rate: "21" }], "2026-12-31")).toEqual([]);
    expect(paths([...base, { from: "2027-01-01", rate: "5.5" }], null)).toEqual([]);
  });
  it("rates in force on posted dates stay", () => {
    expect(paths([...base, { from: "2026-06-01", rate: "21" }], "2026-12-31")).toEqual(["rates"]);
    expect(paths(base.slice(0, 2), "2026-12-31")).toEqual(["rates"]);
    expect(paths(base.slice(0, 2), null)).toEqual([]); // nothing posted yet: free
  });
  it("order, dates and rates are checked", () => {
    expect(paths([...base, { from: "2020-01-01", rate: "19" }], null)).toEqual(["rates[3].from"]);
    expect(paths([...base, { from: "2027-13-01", rate: "19" }], null)).toContain("rates[3].from");
    expect(paths([...base, { from: "2027-01-01", rate: "19,5" }], null)).toEqual(["rates[3].rate"]);
    expect(paths([...base, { from: "2027-01-01", rate: "120" }], null)).toEqual(["rates[3].rate"]);
    expect(paths([], null)).toEqual(["rates"]);
  });
});
