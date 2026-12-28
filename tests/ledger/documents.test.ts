import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import {
  GobdPolicy, Money, exportIndex, guessFromName, planExport, proposeBookings,
  type BookingFacts, type ExportBooking, type ExportDocument, type ExportFilter,
} from "../../packages/core/src/index.js";

// Documents (Belege): facts from file names, proposed bookings, names and index of an export.
const eur = (s: string) => Money.parse(s);

describe("date and amount from a file name", () => {
  it.each([
    ["2026-03-14 Rechnung 119,00.pdf", "2026-03-14", "119,00"],
    ["20260314_Strom.pdf", "2026-03-14", undefined],
    ["Rechnung vom 4.3.2026 über 1.234,56 EUR.pdf", "2026-03-04", "1.234,56"],
    ["scan_0001.pdf", undefined, undefined],
    ["2026-13-45.pdf", undefined, undefined], // not a date
    ["RE-20261399 17.pdf", undefined, undefined],
    ["Kunde 123456789.pdf", undefined, undefined],
  ])("%s", (name, date, amount) => {
    const g = guessFromName(name);
    expect(g.date).toBe(date);
    expect(g.amount?.format("de-DE")).toBe(amount);
  });
});

describe("proposed bookings", () => {
  const booking = (id: string, date: string, amount: string, partyId?: string): BookingFacts => ({
    id, date, lines: [{ side: "debit", amount: eur(amount), ...(partyId ? { partyId } : {}) }, { side: "credit", amount: eur(amount) }],
  });
  const all = [booking("far", "2026-01-01", "119,00"), booking("near", "2026-03-20", "119,00"), booking("nearer", "2026-03-15", "119,00"), booking("mine", "2026-04-10", "119,00", "p1"), booking("other", "2026-03-14", "119,00", "p2"), booking("sum", "2026-03-14", "120,00")];
  const ids = (d: Parameters<typeof proposeBookings>[0]) => proposeBookings(d, all).map((b) => b.id);
  it("same amount within 60 days, the same contact first, never another contact's", () => {
    expect(ids({ date: "2026-03-14", amount: eur("119,00"), partyId: "p1" })).toEqual(["mine", "nearer", "near"]);
    expect(ids({ date: "2026-03-14", amount: eur("119,00") })).toEqual(["other", "nearer", "near", "mine"]);
  });
  it("one line of a split booking is enough", () => {
    const split: BookingFacts = { id: "s", date: "2026-03-14", lines: [{ side: "debit", amount: eur("100,00") }, { side: "debit", amount: eur("19,00") }, { side: "credit", amount: eur("119,00") }] };
    expect(proposeBookings({ amount: eur("19,00") }, [split])).toHaveLength(1);
    expect(proposeBookings({ amount: eur("119,00") }, [split])).toHaveLength(1);
    expect(proposeBookings({ amount: eur("81,00") }, [split])).toHaveLength(0);
  });
  it("without an amount nothing is guessed", () => expect(ids({ date: "2026-03-14" })).toEqual([]));
});

describe("export by period", () => {
  const b = (number: number, date: string, o: Partial<ExportBooking> = {}): ExportBooking => ({ date, postedOn: "2026-07-01", number, fiscalYear: "2026", text: "Text", accounts: ["531", "200"], total: eur("1.119,00"), ...o });
  const doc = (id: string, o: Partial<ExportDocument> = {}): ExportDocument => ({ id, name: `${id}.PDF`, sha256: "ab", bookings: [], ...o });
  const q1: ExportFilter = { from: "2026-01-01", to: "2026-03-31", by: "booking" };
  const names = (docs: ExportDocument[], f: Partial<ExportFilter> = {}) => planExport(docs, { ...q1, ...f }).map((i) => i.fileName);

  it("the period counts by booking, document or posting date, both ends included", () => {
    const d = doc("a", { date: "2026-02-01", party: "Müller & Söhne GmbH", amount: eur("119,00"), bookings: [b(7, "2026-03-31"), b(9, "2026-04-01")] });
    expect(names([d])).toEqual(["2026-03-31_7_Müller-Söhne-GmbH_119,00.pdf"]);
    expect(planExport([d], q1)[0]!.bookings.map((x) => x.number)).toEqual([7]);
    expect(names([d], { by: "document" })).toEqual(["2026-02-01_7_Müller-Söhne-GmbH_119,00.pdf"]);
    expect(names([d], { by: "posted" })).toEqual([]);
    expect(names([d], { by: "posted", from: "2026-07-01", to: "2026-07-01" })).toEqual(["2026-07-01_7_Müller-Söhne-GmbH_119,00.pdf"]);
  });
  it("documents without a booking only come by document date; an account filter leaves them out", () => {
    const d = doc("Quittung 1", { date: "2026-02-01" });
    expect(names([d])).toEqual([]);
    expect(names([d], { by: "document" })).toEqual(["2026-02-01_ohne-Buchung_Quittung-1.pdf"]);
    expect(names([d], { by: "document", account: "531" })).toEqual([]);
  });
  it("account filter: only bookings on this account", () => {
    const d = doc("a", { bookings: [b(1, "2026-01-01"), b(2, "2026-01-02", { accounts: ["200", "100"] })] });
    expect(planExport([d], { ...q1, account: "100" })[0]!.bookings.map((x) => x.number)).toEqual([2]);
    expect(names([d], { account: "999" })).toEqual([]);
  });
  it("every name is a single safe path part and unique, whatever the texts are", () => {
    fc.assert(
      fc.property(fc.array(fc.record({ name: fc.string({ unit: "binary" }), party: fc.option(fc.string({ unit: "binary" }), { nil: undefined }) }), { maxLength: 8 }), (xs) => {
        const list = names(xs.map((x, i) => doc(String(i), { name: x.name, ...(x.party !== undefined ? { party: x.party } : {}), bookings: [b(1, "2026-01-01")] })));
        expect(list).toHaveLength(xs.length);
        expect(new Set(list.map((n) => n.toLowerCase())).size).toBe(xs.length);
        for (const n of list) expect(n).toMatch(/^2026-01-01_1_[\p{L}\p{N},-]+_1119,00(_\d+)?(\.[a-z0-9]{1,5})?$/u);
      }),
    );
  });
  it("index: one line per booking, formulas stay text, separators are quoted, missing files are named", () => {
    const items = planExport([doc("a", { number: "=1+1", party: 'A;B "C"', bookings: [b(1, "2026-01-01"), b(2, "2026-01-02", { text: "-5" })] })], q1);
    const lines = exportIndex(items, () => "missing").split("\r\n");
    expect(lines).toHaveLength(4); // heading, two bookings, the end
    expect(lines[1]).toBe(`2026-01-01_1_A-B-C_1119,00.pdf;;'=1+1;"A;B ""C""";;2026;1;2026-01-01;Text;1119,00;531 200;a.PDF;ab;Datei fehlt`);
    expect(lines[2]).toContain(";'-5;");
  });
});

describe("GoBD", () => {
  it("a document of a strictly posted booking is never deleted, also when it was unlinked", () => {
    expect(GobdPolicy.canDeleteDocument([]).allowed).toBe(true);
    expect(GobdPolicy.canDeleteDocument([{}]).allowed).toBe(true);
    expect(GobdPolicy.canDeleteDocument([{}, { hash: "h" }]).allowed).toBe(false);
  });
});
