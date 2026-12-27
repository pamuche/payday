import { describe, expect, it } from "vitest";
import type { PostedDto } from "../src/api/client";
import { canReverse, journalRows, sortValue } from "../src/journal/rows";

const fy = { start: "2026-01-01", end: "2026-12-31", label: "2026" };
const entry = (id: string, number: number, extra: Partial<PostedDto> = {}): PostedDto => ({
  id,
  number,
  date: "2026-01-10",
  text: "Einkauf",
  postedAt: "2026-01-10T09:00:00Z",
  fiscalYear: fy,
  lines: [
    { account: "500", side: "debit", amount: "10000", kind: "main", taxCode: "VSt19" },
    { account: "120", side: "debit", amount: "1900", kind: "tax", taxCode: "VSt19" },
    { account: "100", side: "credit", amount: "11900", kind: "main" },
  ],
  ...extra,
});

describe("journal rows", () => {
  it("number, main accounts, total, tax codes and tax amount of an entry", () => {
    const [r] = journalRows([entry("a", 1)]);
    expect(r).toMatchObject({ no: "2026/1", status: "posted", debit: ["500"], credit: ["100"], amount: 11900n, taxCodes: ["VSt19"], tax: 1900n });
    expect(canReverse(r!)).toBe(true);
  });

  it("a reversed entry and its Storno are marked and cannot be reversed again", () => {
    const [orig, rev] = journalRows([entry("a", 1), entry("b", 2, { reverses: "a" })]);
    expect(orig).toMatchObject({ status: "reversed", reversedBy: "b" });
    expect(rev!.status).toBe("reversal");
    expect(canReverse(orig!) || canReverse(rev!)).toBe(false);
  });

  it("numbers sort numerically, not as text", () => {
    const rows = journalRows([entry("a", 10), entry("b", 9)]);
    expect(String(sortValue(rows[1]!, "no")) < String(sortValue(rows[0]!, "no"))).toBe(true);
  });
});
