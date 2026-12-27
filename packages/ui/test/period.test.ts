import { describe, expect, it } from "vitest";
import { periodsOf, saldo } from "../src/reports/period";

describe("report periods", () => {
  it("calendar fiscal year: year, 4 quarters, 12 months", () => {
    const p = periodsOf({ start: "2026-01-01", end: "2026-12-31", label: "2026" });
    expect(p).toHaveLength(17);
    expect(p[0]).toMatchObject({ id: "year", from: "2026-01-01", to: "2026-12-31" });
    expect(p.find((x) => x.id === "q1")).toMatchObject({ from: "2026-01-01", to: "2026-03-31" });
    expect(p.find((x) => x.id === "m2026-02")).toMatchObject({ n: 2, from: "2026-02-01", to: "2026-02-28" });
    expect(p.find((x) => x.id === "m2028-02")).toBeUndefined();
  });

  it("fiscal year from July: Q1 is July–September, December is in Q2", () => {
    const p = periodsOf({ start: "2026-07-01", end: "2027-06-30", label: "2026/27" });
    expect(p.find((x) => x.id === "q1")).toMatchObject({ from: "2026-07-01", to: "2026-09-30" });
    expect(p.find((x) => x.id === "q2")!.to).toBe("2026-12-31");
    expect(p.find((x) => x.id === "m2027-06")).toMatchObject({ n: 6, to: "2027-06-30" });
  });

  it("short fiscal year (founding mid-month): first month starts on the start day, fewer quarters", () => {
    const p = periodsOf({ start: "2026-05-15", end: "2026-12-31", label: "2026" });
    expect(p.filter((x) => x.kind === "month")).toHaveLength(8);
    expect(p.find((x) => x.kind === "month")).toMatchObject({ from: "2026-05-15", to: "2026-05-31" });
    expect(p.filter((x) => x.kind === "quarter").map((x) => [x.from, x.to])).toEqual([
      ["2026-05-15", "2026-07-31"],
      ["2026-08-01", "2026-10-31"],
      ["2026-11-01", "2026-12-31"],
    ]);
  });

  it("balance side: positive is Soll, negative is Haben", () => {
    expect(saldo(500n)).toEqual({ abs: 500n, side: "S" });
    expect(saldo(-500n)).toEqual({ abs: 500n, side: "H" });
    expect(saldo(0n)).toEqual({ abs: 0n, side: "" });
  });
});
