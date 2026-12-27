import { describe, expect, it } from "vitest";
import { Money, firstRule, parseBankRule, plainPurpose, prepareEntry, ruleMatches, ruleToRaw, transactionDraft, transactionText, type RuleTransaction } from "../../packages/core/src/index.js";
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
    const raw = { name: "Strom", when: { direction: "out", name: ["Stadtwerke"], bank: "gls", min: "0.05", max: "1200.50" }, then: { account: "1", text: "Strom {name}", tax_code: null } };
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
});
