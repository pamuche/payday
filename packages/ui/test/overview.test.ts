import { describe, expect, it } from "vitest";
import type { Account, PostedDto } from "../src/api/client";
import { addMonths, monthEnd, monthlyResults, resultOf } from "../src/overview/figures";

const types: Record<string, Account["type"]> = { "400": "revenue", "590": "expense", "100": "asset", "160": "asset" };
const typeOf = (a: string) => types[a];
const entry = (date: string, lines: [string, "debit" | "credit", string][]): PostedDto =>
  ({ id: date + lines.length, date, text: "", number: 1, postedAt: date, fiscalYear: { start: "2026-01-01", end: "2026-12-31", label: "2026" },
     lines: lines.map(([account, side, amount]) => ({ account, side, amount, kind: "main" as const })) });

const entries = [
  entry("2026-01-10", [["100", "debit", "11900"], ["400", "credit", "10000"], ["160", "credit", "1900"]]), // Umsatz 100,00 net
  entry("2026-01-20", [["590", "debit", "3000"], ["100", "credit", "3000"]]),
  entry("2026-03-05", [["590", "debit", "500"], ["100", "credit", "500"]]),
  entry("2026-03-06", [["590", "credit", "200"], ["100", "debit", "200"]]), // a refund lowers Kosten
];

describe("overview figures", () => {
  it("Umsatz, Kosten and Ergebnis of a period; tax and money accounts don't count", () => {
    expect(resultOf(entries, typeOf, "2026-01-01", "2026-12-31")).toEqual({ revenue: 10000n, expense: 3300n, result: 6700n });
    expect(resultOf(entries, typeOf, "2026-03-01", "2026-03-31")).toEqual({ revenue: 0n, expense: 300n, result: -300n });
    expect(resultOf(entries, typeOf, "2025-01-01", "2025-12-31")).toEqual({ revenue: 0n, expense: 0n, result: 0n });
  });

  it("one bucket per month of the fiscal year, short years included", () => {
    const m = monthlyResults(entries, typeOf, "2026-01-01", "2026-12-31");
    expect(m).toHaveLength(12);
    expect(m[0]).toEqual({ month: "2026-01", revenue: 10000n, expense: 3000n, result: 7000n });
    expect(m[1]!.result).toBe(0n);
    expect(m[2]!.expense).toBe(300n);
    expect(monthlyResults([], typeOf, "2023-03-15", "2023-12-31").map((x) => x.month)).toEqual(
      ["2023-03", "2023-04", "2023-05", "2023-06", "2023-07", "2023-08", "2023-09", "2023-10", "2023-11", "2023-12"],
    );
    // a fiscal year from July
    expect(monthlyResults([], typeOf, "2025-07-01", "2026-06-30").map((x) => x.month).slice(5, 8)).toEqual(["2025-12", "2026-01", "2026-02"]);
  });

  it("month arithmetic", () => {
    expect(addMonths("2025-12-15", 1)).toBe("2026-01-01");
    expect(monthEnd("2028-02-03")).toBe("2028-02-29");
    expect(monthEnd("2026-04-30")).toBe("2026-04-30");
  });
});
