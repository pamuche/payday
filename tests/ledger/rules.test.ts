import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { Money, addDays, daysBetween, firstRule, loanSplit, matchBooked, parseBankRule, plainPurpose, prepareEntry, ruleMatches, ruleToRaw, transactionDraft, transactionText, type RuleTransaction } from "../../packages/core/src/index.js";
import { charts, ctxFor, role } from "./setup.js";

// Rules for bank transactions (E1 to E3): conditions, order, booking text and the resulting booking.
const tx = (o: Partial<RuleTransaction> = {}): RuleTransaction => ({
  bankId: "gls", bookingDate: "2026-01-15", amount: Money.parse("-119,00"), name: "Stadtwerke  Beispiel GmbH", iban: "DE89370400440532013000", purpose: "Strom Abschlag\nJanuar EREF: 77 IBAN: DE1", bookingText: "Basislastschrift", ...o,
});
const rule = (when: object, then: object = { account: "1" }) => {
  const r = parseBankRule({ name: "R", when, then });
  if (!r.ok) throw new Error(r.issues.map((i) => i.code).join());
  return r.value;
};
const codes = (input: unknown) => {
  const r = parseBankRule(input);
  return r.ok ? [] : r.issues.map((i) => i.code);
};

describe("bank rules", () => {
  it.each([
    [{ name: ["stadtwerke beispiel"] }, true], // case and spaces don't matter
    [{ name: ["Netz", "STADTWERKE"] }, true], // one of several
    [{ name: ["Netz"] }, false],
    [{ purpose: ["abschlag januar"] }, true],
    [{ purpose: ["lastschrift"] }, true], // the bank's booking text counts too
    [{ iban: "DE89 3704 0044 0532 0130 00" }, true],
    [{ iban: "DE02120300000000202051" }, false],
    [{ name: ["stadtwerke"], direction: "out" }, true],
    [{ name: ["stadtwerke"], direction: "in" }, false],
    [{ min: "119.00", max: "119.00" }, true], // limits included, without sign
    [{ min: "119.01" }, false],
    [{ max: "118.99" }, false],
    [{ name: ["stadtwerke"], bank: "dkb" }, false],
    [{ name: ["stadtwerke"], purpose: ["miete"] }, false], // all conditions together
  ])("%j → %s", (when, hit) => expect(ruleMatches(rule(when), tx())).toBe(hit));

  it("a transaction without name or IBAN doesn't match conditions on them", () => {
    const t: RuleTransaction = { bankId: "gls", bookingDate: "2026-01-31", amount: Money.parse("-5,00"), purpose: "Abschluss" };
    expect([{ name: ["a"] }, { iban: "DE89370400440532013000" }].map((w) => ruleMatches(rule(w), t))).toEqual([false, false]);
  });

  it("the first match in the order counts", () => {
    const [a, b] = [rule({ purpose: ["strom"] }), rule({ name: ["stadtwerke"] })];
    expect(firstRule([a, b], tx())).toBe(a);
    expect(firstRule([b, a], tx())).toBe(b);
    expect(firstRule([a, b], tx({ name: "X", purpose: "Y" }))).toBeUndefined();
  });

  it("stored form and back", () => {
    const raw = { name: "Strom", when: { direction: "out", name: ["Stadtwerke"], bank: "gls", min: "0.05", max: "1200.50" }, then: { account: "1", text: "Strom {name}", interest_account: "2", tax_code: null } };
    const r = parseBankRule(raw);
    expect(r.ok && ruleToRaw(r.value)).toEqual(raw);
  });

  it("mistakes are named", () => {
    const ok = { name: "R", when: { name: ["a"] }, then: { account: "1" } };
    expect(codes(ok)).toEqual([]);
    expect(codes({ ...ok, name: " " })).toEqual(["rule_name"]);
    expect(codes({ ...ok, when: { direction: "out", bank: "gls" } })).toEqual(["rule_no_condition"]); // would catch everything
    expect(codes({ ...ok, when: { name: [" "] } })).toEqual(["rule_no_condition"]);
    expect(codes({ ...ok, when: { min: "5", max: "4" } })).toEqual(["rule_amount"]);
    expect(codes({ ...ok, when: { min: "-5" } })).toEqual(["rule_amount"]);
    expect(codes({ ...ok, when: { iban: "DE00370400440532013000" } })).toEqual(["rule_iban"]);
    expect(codes({ ...ok, then: {} })).toEqual(["rule_account"]);
    expect(codes({ ...ok, when: { name: ["a"], regex: "x" } })).toEqual(["rule_invalid"]);
    expect(codes(null)).toContain("rule_name");
  });

  it("booking text: without the bank's references, or from the template", () => {
    expect(plainPurpose("Strom  Abschlag EREF: 1 MREF: 2")).toBe("Strom Abschlag");
    expect(plainPurpose("EREF: 1")).toBe("EREF: 1");
    expect(transactionText(tx())).toBe("Stadtwerke Beispiel GmbH: Strom Abschlag Januar");
    expect(transactionText(tx(), "Strom ({purpose})")).toBe("Strom (Strom Abschlag Januar)");
    expect(transactionText(tx({ purpose: "x".repeat(500) }))).toHaveLength(200);
  });

  it.each(charts)("money out: Gegenkonto in Soll, money in: in Haben (%s)", (_id, chart) => {
    const [bank, counter] = [role(chart, "bank_default"), role(chart, "zinsaufwand")];
    for (const [amount, side] of [["-119,00", "debit"], ["119,00", "credit"]] as const) {
      const r = prepareEntry(transactionDraft("e", tx({ amount: Money.parse(amount) }), bank, { account: counter, taxCode: null, text: "T" }), ctxFor(chart));
      expect(r.ok && r.value.lines.find((l) => l.account === counter)).toMatchObject({ side, amount: Money.parse("119,00") });
      expect(r.ok && r.value.date).toBe("2026-01-15");
    }
  });

  it.each([
    ["Darl. 1 ZINS 341,42 TILG./GEB. 914,58 TILGUNG PER 30.09.2026", "1.256,00", ["341.42", "914.58"]],
    ["Tilgung: 1.914,58 EUR Zinsen: 1.341,42 EUR", "3.256,00", ["1341.42", "1914.58"]],
    ["ZINS 0,00 TILGUNG 500,00", "500,00", ["0.00", "500.00"]],
    ["ZINS 341,42 TILGUNG 914,57", "1.256,00", undefined], // a cent off
    ["ZINS 341,42", "341,42", undefined],
    ["Rate Oktober", "1.256,00", undefined],
    ["Rechnung 341,42 Abschlag 914,58", "1.256,00", undefined],
  ])("Zins and Tilgung from %j", (purpose, amount, expected) => {
    for (const sign of ["", "-"]) {
      const s = loanSplit({ purpose, amount: Money.parse(sign + amount) });
      expect(s && [s.interest.format("en"), s.principal.format("en")].map((x) => x.replace(",", ""))).toEqual(expected);
    }
  });

  it.each(charts)("an instalment: Tilgung and Zins in Soll, the whole amount off the bank; no empty line (%s)", (_id, chart) => {
    const [bank, loan, interest] = [role(chart, "bank_default"), role(chart, "gezeichnetes_kapital"), role(chart, "zinsaufwand")];
    const lines = (purpose: string, amount: string) => {
      const r = prepareEntry(transactionDraft("e", tx({ purpose, amount: Money.parse(amount) }), bank, { account: loan, interestAccount: interest, text: "T" }), ctxFor(chart));
      return r.ok && r.value.lines.map((l) => [l.account, l.side, l.amount.cents]);
    };
    expect(lines("ZINS 341,42 TILG. 914,58", "-1256,00")).toEqual([[loan, "debit", 91_458n], [interest, "debit", 34_142n], [bank, "credit", 125_600n]]);
    expect(lines("ZINS 341,42 TILG. 914,58", "1256,00")).toEqual([[bank, "debit", 125_600n], [loan, "credit", 91_458n], [interest, "credit", 34_142n]]);
    expect(lines("ZINS 0,00 TILG. 500,00", "-500,00")).toEqual([[loan, "debit", 50_000n], [bank, "credit", 50_000n]]);
    expect(() => transactionDraft("e", tx(), bank, { account: loan, interestAccount: interest, text: "T" })).toThrow(RangeError);
  });

  it("already booked: same account and amount within 10 days, the closest pair, each booking once", () => {
    const t = (id: string, date: string, amount = "-50,00", account = "100") => ({ id, date, account, amount: Money.parse(amount) });
    const b = (entryId: string, date: string, amount = "-50,00", account = "100") => ({ entryId, date, account, amount: Money.parse(amount) });
    const match = (o: ReturnType<typeof t>[], m: ReturnType<typeof b>[]) => Object.fromEntries([...matchBooked(o, m)].map(([k, v]) => [k, v.entryId]));
    expect(match([t("a", "2026-01-15")], [b("x", "2026-01-05")])).toEqual({ a: "x" });
    expect(match([t("a", "2026-01-15")], [b("x", "2026-01-04"), b("y", "2026-01-15", "50,00"), b("z", "2026-01-15", "-50,00", "101")])).toEqual({});
    expect(match([t("a", "2026-01-10"), t("b", "2026-01-15")], [b("x", "2026-01-14")])).toEqual({ b: "x" }); // one booking, two equal payments
    expect(match([t("a", "2026-01-10"), t("b", "2026-01-15")], [b("x", "2026-01-14"), b("y", "2026-01-16")])).toEqual({ a: "x", b: "y" });
  });

  it("property: no probable double booking is missed (compared with trying every pairing)", () => {
    const day = fc.integer({ min: 0, max: 40 }).map((n) => addDays("2026-01-01", n));
    const x = { account: "100", amount: Money.parse("-50,00") };
    const most = (t: string[], m: string[]): number =>
      t.length === 0 ? 0 : Math.max(most(t.slice(1), m), ...m.flatMap((d, j) => (Math.abs(daysBetween(t[0]!, d)) <= 10 ? [1 + most(t.slice(1), m.filter((_, k) => k !== j))] : [])));
    fc.assert(
      fc.property(fc.array(day, { maxLength: 5 }), fc.array(day, { maxLength: 5 }), (t, m) => {
        const r = matchBooked(t.map((date, i) => ({ ...x, id: String(i), date })), m.map((date, i) => ({ ...x, entryId: String(i), date })));
        expect(r.size).toBe(most(t, m));
        expect(new Set([...r.values()].map((b) => b.entryId)).size).toBe(r.size); // each booking once
        for (const [id, b] of r) expect(Math.abs(daysBetween(t[Number(id)]!, b.date))).toBeLessThanOrEqual(10);
      }),
    );
  });
});
