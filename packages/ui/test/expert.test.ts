import { describe, expect, it } from "vitest";
import { Money } from "@payday/core";
import { balanceRows, emptyRow, evaluateGrid, type GridRow } from "../src/booking/expert";

// Expert mode grid (C2).
const row = (p: Partial<GridRow>): GridRow => ({ ...emptyRow(), ...p });
const opts = { vat: true, autoAccounts: new Set(["auto"]) };

describe("expert grid", () => {
  it("a split booking: two expenses against one bank line balance", () => {
    const r = evaluateGrid(
      [row({ account: "590", debit: "60,00", taxCode: "VSt19" }), row({ account: "591", debit: "40,00" }), row({ account: "100", credit: "100,00" }), row({})],
      "de",
      opts,
    );
    expect(r.problems.size).toBe(0);
    expect(r.lines).toHaveLength(3);
    expect(r.lines[0]).toMatchObject({ account: "590", side: "debit", taxCode: "VSt19", amountIs: "gross" });
    expect(r.lines[1]!.taxCode).toBeNull();
    expect(r.difference.isZero()).toBe(true);
  });

  it("a Geschäftspartner per row goes onto that line only (C18)", () => {
    const r = evaluateGrid([row({ account: "590", debit: "5,00", partyId: "p1" }), row({ account: "100", credit: "5,00" })], "de", opts);
    expect(r.lines[0]!.partyId).toBe("p1");
    expect(r.lines[1]).not.toHaveProperty("partyId");
  });

  it("each row problem is reported for its row; empty rows are ignored", () => {
    const a = row({ debit: "10,00" });
    const b = row({ account: "590", debit: "1", credit: "1" });
    const c = row({ account: "590", debit: "abc" });
    const d = row({ account: "590", text: "nur Text" });
    const r = evaluateGrid([a, b, c, d, row({})], "de", opts);
    expect([...r.problems.entries()]).toEqual([[a.key, "account"], [b.key, "both_sides"], [c.key, "amount"], [d.key, "amount"]]);
    expect(r.lines).toEqual([]);
  });

  it("the difference is debit − credit; Ausgleichen fills it into an empty row on the other side", () => {
    const rows = [row({ account: "590", debit: "119,00" }), row({ account: "100", credit: "100,00" })];
    const r = evaluateGrid(rows, "de", opts);
    expect(r.difference.cents).toBe(1_900n);
    const balanced = balanceRows(rows, r.difference, "de");
    expect(balanced).toHaveLength(3);
    expect(balanced[2]).toMatchObject({ credit: "19,00", debit: "" });
    expect(balanceRows([row({ debit: "" })], Money.fromCents(-500n), "de")[0]).toMatchObject({ debit: "5,00" });
  });

  it("without VAT no row gets a tax code; an automatic account keeps its own code with VAT", () => {
    const rows = [row({ account: "auto", debit: "11,90" }), row({ account: "100", credit: "11,90", taxCode: "VSt19" })];
    expect(evaluateGrid(rows, "de", { ...opts, vat: false }).lines.map((l) => l.taxCode)).toEqual([null, null]);
    const withVat = evaluateGrid(rows, "de", opts).lines;
    expect("taxCode" in withVat[0]!).toBe(false);
    expect(withVat[1]!.taxCode).toBe("VSt19");
  });
});
