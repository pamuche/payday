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
    const { lines, ...row } = inlineForm(taxed, "de");
    expect(row).toEqual({ date: "2026-03-02", text: "Zinsen", amount: "11,90", debit: "590", credit: "100" });
    expect(lines).toHaveLength(2);
    const split: DraftDto = { ...taxed, lines: [...taxed.lines, { account: "105", side: "credit", amount: "100", taxCode: null }] };
    expect(twoLines(split)).toBeUndefined();
    const { lines: splitLines, ...splitRow } = inlineForm(split, "de");
    expect(splitRow).toEqual({ date: "2026-03-02", text: "Zinsen" });
    expect(splitLines).toHaveLength(3); // the split's lines are edited on the account lines
  });

  it("a gross amount kept as net in the draft shows the gross (the untaxed line)", () => {
    const net: DraftDto = { ...taxed, lines: [{ ...taxed.lines[0]!, amount: "1000", amountIs: "net" }, taxed.lines[1]!] };
    expect(inlineForm(net, "de").amount).toBe("11,90");
    // unchanged amount: the lines stay exactly as they were
    expect(applyInline(net, { ...inlineForm(net, "de"), text: "Neu" }, "de")).toEqual({ ...net, text: "Neu" });
  });

  it("a new amount becomes the gross on both lines; accounts and date change", () => {
    const d = applyInline(taxed, { ...inlineForm(taxed, "de"), date: "2026-03-05", text: "Zinsen März", amount: "23,80", debit: "530", credit: "105" }, "de");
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

describe("account lines in the table", () => {
  const three: DraftDto = {
    id: "e3",
    date: "2026-04-01",
    text: "Split",
    lines: [
      { account: "590", side: "debit", amount: "700", taxCode: null },
      { account: "591", side: "debit", amount: "300", taxCode: null, text: "Teil" },
      { account: "100", side: "credit", amount: "1000", taxCode: null },
    ],
  };

  it("edits account, amount and line text of every line; untouched lines stay exact", () => {
    const f = inlineForm(three, "de");
    expect(f.lines.map((l) => [l.account, l.amount, l.text])).toEqual([["590", "7,00", ""], ["591", "3,00", "Teil"], ["100", "10,00", ""]]);
    f.lines[0] = { account: "592", amount: "8,00", text: "Neu" };
    f.lines[1] = { ...f.lines[1]!, text: "" };
    f.lines[2] = { ...f.lines[2]!, amount: "11,00" };
    const d = applyInline(three, f, "de");
    expect(d).not.toBe("bad_amount");
    const lines = (d as DraftDto).lines;
    expect(lines.map((l) => [l.account, l.amount, l.text])).toEqual([["592", "800", "Neu"], ["591", "300", undefined], ["100", "1100", undefined]]);
    expect(applyInline(three, { ...inlineForm(three, "de"), lines: inlineForm(three, "de").lines.map((l, i) => (i === 0 ? { ...l, amount: "x" } : l)) }, "de")).toBe("bad_amount");
  });

  it("a two-line booking: a line's account changed below isn't undone by the booking row", () => {
    const two: DraftDto = { ...three, lines: [three.lines[0]!, { ...three.lines[2]!, amount: "700" }] };
    const f = inlineForm(two, "de");
    f.lines[1] = { ...f.lines[1]!, account: "105" };
    expect((applyInline(two, f, "de") as DraftDto).lines[1]!.account).toBe("105");
  });
});
