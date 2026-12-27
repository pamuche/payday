import { describe, expect, it } from "vitest";
import type { DraftDto } from "../src/api/client";
import { applyInline, inlineForm, twoLines } from "../src/entry/inline";

// Editing a booking in the table (relaxed mode): which fields, and the draft that is saved.

const taxed: DraftDto = {
  id: "e1",
  date: "2026-03-02",
  text: "Zinsen",
  lines: [
    { account: "590", side: "debit", amount: "1190", taxCode: "VSt19", amountIs: "gross" },
    { account: "100", side: "credit", amount: "1190", taxCode: null },
  ],
};

describe("inline editing", () => {
  it("two-line bookings show amount and accounts; split bookings only date and text", () => {
    expect(inlineForm(taxed, "de")).toEqual({ date: "2026-03-02", text: "Zinsen", amount: "11,90", debit: "590", credit: "100" });
    const split: DraftDto = { ...taxed, lines: [...taxed.lines, { account: "105", side: "credit", amount: "100", taxCode: null }] };
    expect(twoLines(split)).toBeUndefined();
    expect(inlineForm(split, "de")).toEqual({ date: "2026-03-02", text: "Zinsen" });
  });

  it("a gross amount kept as net in the draft shows the gross (the untaxed line)", () => {
    const net: DraftDto = { ...taxed, lines: [{ ...taxed.lines[0]!, amount: "1000", amountIs: "net" }, taxed.lines[1]!] };
    expect(inlineForm(net, "de").amount).toBe("11,90");
    // unchanged amount: the lines stay exactly as they were
    expect(applyInline(net, { ...inlineForm(net, "de"), text: "Neu" }, "de")).toEqual({ ...net, text: "Neu" });
  });

  it("a new amount becomes the gross on both lines; accounts and date change", () => {
    const d = applyInline(taxed, { date: "2026-03-05", text: "Zinsen März", amount: "23,80", debit: "530", credit: "105" }, "de");
    expect(d).toEqual({
      ...taxed,
      date: "2026-03-05",
      text: "Zinsen März",
      lines: [
        { account: "530", side: "debit", amount: "2380", taxCode: "VSt19", amountIs: "gross" },
        { account: "105", side: "credit", amount: "2380", taxCode: null },
      ],
    });
  });

  it("an unreadable or zero amount is refused", () => {
    expect(applyInline(taxed, { ...inlineForm(taxed, "de"), amount: "abc" }, "de")).toBe("bad_amount");
    expect(applyInline(taxed, { ...inlineForm(taxed, "de"), amount: "0" }, "de")).toBe("bad_amount");
  });
});
