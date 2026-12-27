import { describe, expect, it } from "vitest";
import { bookRow, emptyRule, formToRule, hasCondition, ruleFromTransaction, ruleToForm } from "../src/bank/ruleForm";

const rule = { name: "Strom", when: { direction: "out" as const, name: ["Stadtwerke", "Müller, Hans"], purpose: ["Abschlag"], iban: "DE89370400440532013000", min: "0.05", max: "1200.50", bank: "gls" }, then: { account: "1", interest_account: "2", tax_code: null, text: "T" } };

describe("rule form", () => {
  it.each(["de", "en"] as const)("rule → form → rule changes nothing (%s)", (lang) => expect(formToRule(ruleToForm(rule, lang), lang)).toEqual(rule));
  it("amounts in the app's format; an unreadable one goes to the server as typed", () => {
    expect(ruleToForm(rule, "de").max).toBe("1.200,50");
    expect(formToRule({ ...emptyRule(), min: "abc" }, "de").when.min).toBe("abc");
  });
  it("automatic tax is left out", () => expect(formToRule({ ...emptyRule(), account: "1" }, "de").then).toEqual({ account: "1" }));
  it("direction alone is no condition", () => {
    expect(hasCondition({ ...emptyRule(), direction: "in", bank: "gls" })).toBe(false);
    expect(hasCondition({ ...emptyRule(), purposes: "x" })).toBe(true);
  });
  it("from a transaction: same name and direction, without a name the bank's booking text or the purpose", () => {
    expect(ruleFromTransaction({ name: "Stadtwerke", purpose: "p", amount: "-100" }, "1")).toMatchObject({ name: "Stadtwerke", names: "Stadtwerke", purposes: "", direction: "out", account: "1" });
    expect(ruleFromTransaction({ purpose: "p", bookingText: "Abschluss", amount: "100" }, undefined)).toMatchObject({ names: "", purposes: "Abschluss", direction: "in" });
    expect(ruleFromTransaction({ purpose: "Entgelt für Konto Januar", amount: "-100" }, undefined).purposes).toBe("Entgelt für Konto");
  });
  it("inbox row: the user's choice goes before the proposal; problems and missing accounts can't be booked", () => {
    const p = { id: "t", text: "", rule: { id: "r", name: "R" }, account: "1", issues: [] };
    expect(bookRow(p, undefined)).toEqual({ account: "1", tax: "auto", ready: true, preset: true, byRule: true });
    expect(bookRow({ ...p, taxCode: null }, undefined).tax).toBe("none");
    expect(bookRow({ ...p, issues: [{ code: "x", message: "" }] }, undefined).ready).toBe(false);
    expect(bookRow({ ...p, issues: [{ code: "x", message: "" }] }, { account: "2", tax: "auto" })).toEqual({ account: "2", tax: "auto", ready: true, preset: true, byRule: false });
    expect(bookRow(p, { account: undefined, tax: "auto" }).ready).toBe(false);
    expect(bookRow({ ...p, booked: { entryId: "e", number: 1, fiscalYear: "2026", date: "2026-01-01", text: "" } }, undefined)).toMatchObject({ ready: true, preset: false }); // only by hand
    expect(bookRow({ id: "t", text: "", issues: [] }, undefined).ready).toBe(false);
  });
});
