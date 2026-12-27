import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Money, addDays } from "@payday/core";
import { checkBalances, fingerprint, matchTransactions, normalizeText, type BankTransaction, type StoredTransaction } from "../src/index.js";
import { read, tx } from "./helpers.js";

const store = (list: readonly BankTransaction[], format: string): StoredTransaction[] =>
  list.map((t, i) => ({ ...t, id: `${format}-${i}`, fingerprint: fingerprint(t), format, duplicate: false }));
const kinds = (incoming: readonly BankTransaction[], format: string, stored: StoredTransaction[]) => matchTransactions(incoming, format, stored).map((m) => m.kind);
const file = (path: string) => {
  const f = read(path);
  return { format: f.format, txs: f.statements[0]!.transactions };
};
const jan = file("camt053/gls-2026-01.xml");

describe("duplicate detection (D7)", () => {
  it("the same file twice gives nothing new", () => {
    for (const p of ["camt053/gls-2026-01.xml", "mt940/gls-2026-01.sta", "csv/gls/gls-2026-01.csv", "csv/dkb/dkb-2026-01.csv", "csv/ing/ing-2026-01.csv"]) {
      const f = file(p);
      expect(new Set(kinds(f.txs, f.format, store(f.txs, f.format))), p).toEqual(new Set(["duplicate"]));
    }
  });
  it("overlapping files: only the new period is new", () => {
    expect(kinds(file("camt053/gls-2026-01-20-overlap.xml").txs, "camt", store(jan.txs, "camt"))).toEqual(["duplicate", "duplicate", "new", "new"]);
  });
  it("identical twins stay two; a third one is new", () => {
    const twin = tx("2026-01-12", "-25,00");
    expect(kinds([twin, twin], "x", [])).toEqual(["new", "new"]);
    expect(kinds([twin, twin], "x", store([twin], "x"))).toEqual(["duplicate", "new"]);
    expect(kinds([twin, twin, twin], "x", store([twin, twin], "x"))).toEqual(["duplicate", "duplicate", "new"]);
  });
  it("the same month in another format: nothing is imported twice, unclear ones are flagged", () => {
    const csv = file("csv/gls/gls-2026-01.csv");
    const mt = file("mt940/gls-2026-01.sta");
    expect(new Set(kinds(mt.txs, "mt940", store(jan.txs, "camt")))).toEqual(new Set(["duplicate"]));
    // the CSV purpose of the phone bill also holds the references
    expect(kinds(csv.txs, "gls-csv", store(jan.txs, "camt"))).toEqual(["duplicate", "duplicate", "uncertain", ...Array(5).fill("duplicate")]);
  });
  it("another format: date up to two days off and a similar name is uncertain, everything else new", () => {
    const old = store([tx("2026-01-10", "-80,00", { name: "Stadtwerke Beispiel GmbH", purpose: "A" })], "a");
    const like = (date: string, name: string, amount = "-80,00") => kinds([tx(date, amount, { name, purpose: "B" })], "b", old)[0];
    expect(like("2026-01-12", "STADTWERKE BEISPIEL")).toBe("uncertain");
    expect(like("2026-01-13", "STADTWERKE BEISPIEL")).toBe("new");
    expect(like("2026-01-10", "Bäckerei Korn")).toBe("new");
    expect(like("2026-01-10", "STADTWERKE BEISPIEL", "-80,01")).toBe("new");
    expect(kinds([tx("2026-01-11", "-80,00", { name: "Stadtwerke Beispiel GmbH", purpose: "B" })], "a", old)).toEqual(["new"]); // same format: real second payment
  });
  it("all equal but another bank reference, and the stored one missing in the file: ask", () => {
    expect(kinds([tx("2026-01-12", "-25,00", { bankRef: "B" })], "x", store([tx("2026-01-12", "-25,00", { bankRef: "A" })], "x"))).toEqual(["uncertain"]);
  });
  it("one reference used for two bookings doesn't hide the second", () => {
    const a = tx("2026-01-12", "-25,00", { bankRef: "R", endToEndId: "E", purpose: "A" });
    expect(kinds([a, tx("2026-01-13", "-25,00", { bankRef: "R", endToEndId: "E", purpose: "B" })], "x", store([a], "x"))).toEqual(["duplicate", "new"]);
  });
  it("without a purpose the name tells two payments apart", () => {
    const at = (name: string) => tx("2026-01-12", "-10,00", { name, purpose: "" });
    expect(kinds([at("Kiosk"), at("Tankstelle")], "x", store([at("Kiosk")], "x"))).toEqual(["duplicate", "new"]);
  });
  it("texts are compared without case, spaces, umlauts and bank prefixes", () => {
    expect(normalizeText("SVWZ+Büro  Straße\n12")).toBe(normalizeText("buero strasse 12"));
  });
  it("property: importing any list in two overlapping parts keeps every transaction once", () => {
    const one = fc.record({ d: fc.integer({ min: 0, max: 4 }), a: fc.integer({ min: 1, max: 3 }) });
    fc.assert(
      fc.property(fc.array(one, { maxLength: 25 }), fc.integer({ min: 0, max: 4 }), fc.integer({ min: 0, max: 4 }), (list, x, y) => {
        const all = list.map((t) => tx(addDays("2026-01-01", t.d), `-${t.a},00`));
        const [lo, hi] = [Math.min(x, y), Math.max(x, y)];
        const first = all.filter((t) => t.bookingDate <= addDays("2026-01-01", hi));
        const second = all.filter((t) => t.bookingDate >= addDays("2026-01-01", lo));
        const added = kinds(second, "f", store(first, "f")).filter((k) => k === "new").length;
        expect(first.length + added).toBe(all.length);
      }),
    );
  });
});

describe("balance check (D7a)", () => {
  const st = (path: string) => read(path).statements;
  const [january] = st("camt053/gls-2026-01.xml");
  const overlap = st("camt053/gls-2026-01-20-overlap.xml");
  const known = (...s: NonNullable<typeof january>[]) => ({
    periods: s.map((x) => ({ from: x.from!, to: x.to!, opening: x.opening!, closing: x.closing! })),
    transactions: s.flatMap((x) => x.transactions),
  });
  const none = { periods: [], transactions: [] };
  const all = () => true;
  it("a complete statement has no hints", () => expect(checkBalances([january!], none, all)).toEqual([]));
  it("a missing transaction is reported with both amounts", () => {
    const issue = checkBalances([{ ...january!, transactions: january!.transactions.slice(1) }], none, all)[0]!;
    expect(issue).toMatchObject({ code: "bank_balance_mismatch", params: { expected: "12.828,60", actual: "11.638,60" } });
  });
  it("an overlapping statement continues the balance and names the overlap", () => {
    const old = new Set(["2026-01-22", "2026-01-30"]);
    expect(checkBalances(overlap, known(january!), (t) => !old.has(t.bookingDate))).toMatchObject([
      { code: "bank_overlap", params: { from: "2026-01-20", to: "2026-01-31" } },
    ]);
  });
  it("a gap is reported with its dates", () => {
    const k = known(january!, { ...overlap[0]!, transactions: overlap[0]!.transactions.slice(2) });
    expect(checkBalances(st("camt053/gls-2026-02-15-gap.xml"), k, all)).toMatchObject([{ code: "bank_gap", params: { from: "2026-02-11", to: "2026-02-14" } }]);
  });
  it("days without a statement are no gap when the balance continues", () => {
    const next = { from: "2026-02-05", to: "2026-02-06", opening: Money.parse("11.638,60"), closing: Money.parse("11.638,60"), transactions: [], pending: 0 };
    expect(checkBalances([next], known(january!), all)).toEqual([]);
  });
  it("adjoining statements with another balance; an older file is checked against the first opening", () => {
    const s = (from: string, to: string, opening: string, closing = opening) => ({ from, to, opening: Money.parse(opening), closing: Money.parse(closing), transactions: [], pending: 0 });
    expect(checkBalances([s("2026-02-01", "2026-02-02", "1,00")], known(january!), all)).toMatchObject([{ code: "bank_opening_mismatch", params: { expected: "11.638,60", actual: "1,00" } }]);
    expect(checkBalances([s("2025-12-01", "2025-12-31", "10.000,00")], known(january!), all)).toEqual([]);
    expect(checkBalances([s("2025-12-01", "2025-12-31", "9,00")], known(january!), all)).toMatchObject([{ code: "bank_opening_mismatch" }]);
    expect(checkBalances([s("2025-11-01", "2025-11-30", "9,00")], known(january!), all)).toMatchObject([{ code: "bank_gap", params: { from: "2025-12-01", to: "2025-12-31" } }]);
  });
  it("several statements on one day continue each other", () => {
    const s = (opening: string, amount: string, closing: string) => ({ from: "2026-03-02", to: "2026-03-02", opening: Money.parse(opening), closing: Money.parse(closing), transactions: [tx("2026-03-02", amount)], pending: 0 });
    expect(checkBalances([s("10,00", "5,00", "15,00"), s("15,00", "-1,00", "14,00")], none, all)).toEqual([]);
  });
});
