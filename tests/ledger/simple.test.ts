import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { Money, moneyAccounts, prepareEntry, simpleLines } from "../../packages/core/src/index.js";
import { autoAccount, charts, config, ctxFor, draft, role } from "./setup.js";

// Simple booking dialog (C1): the lines it creates and the money accounts it offers.
describe.each(charts)("simple booking (%s)", (_id, chart) => {
  const ctx = ctxFor(chart);
  const bank = role(chart, "bank_default");
  const interest = role(chart, "zinsaufwand");
  const vst19 = role(chart, "vorsteuer_19");

  it("an expense with VSt19: 100 expense + 19 VSt / 119 bank", () => {
    const lines = simpleLines({ direction: "out", moneyAccount: bank, counterAccount: interest, amount: Money.parse("119,00"), taxCode: "VSt19", text: "Gebühr" });
    const p = prepareEntry(draft("2026-01-15", lines), ctx);
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.value.lines.map((l) => [l.account, l.side, l.amount.cents])).toEqual(
      expect.arrayContaining([[interest, "debit", 10_000n], [vst19, "debit", 1_900n], [bank, "credit", 11_900n]]),
    );
    expect(lines.every((l) => l.text === "Gebühr")).toBe(true);
  });

  it("a Geschäftspartner (C18) is set on both lines and kept after tax expansion", () => {
    const partyId = "0190a000-0000-7000-8000-000000000001";
    const lines = simpleLines({ direction: "out", moneyAccount: bank, counterAccount: interest, amount: Money.parse("119,00"), taxCode: "VSt19", partyId });
    expect(lines.map((l) => l.partyId)).toEqual([partyId, partyId]);
    const p = prepareEntry(draft("2026-01-15", lines), ctx);
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.value.lines.filter((l) => l.kind === "main").every((l) => l.partyId === partyId)).toBe(true);
    expect(simpleLines({ direction: "in", moneyAccount: bank, counterAccount: interest, amount: Money.parse("1,00") }).some((l) => "partyId" in l)).toBe(false);
  });

  it("income puts the money account on the debit side; no tax when null", () => {
    const capital = role(chart, "gezeichnetes_kapital");
    const lines = simpleLines({ direction: "in", moneyAccount: bank, counterAccount: capital, amount: Money.parse("25000,00"), taxCode: null });
    expect(lines.map((l) => [l.account, l.side])).toEqual([[bank, "debit"], [capital, "credit"]]);
    const p = prepareEntry(draft("2026-01-02", lines), ctx);
    expect(p.ok && p.value.lines).toHaveLength(2);
  });

  it("without a tax code the counter-account's automatic code applies", () => {
    const auto = autoAccount(chart, "VSt19");
    const lines = simpleLines({ direction: "out", moneyAccount: bank, counterAccount: auto, amount: Money.parse("11,90") });
    expect("taxCode" in lines[0]!).toBe(false);
    const p = prepareEntry(draft("2026-01-15", lines), ctx);
    expect(p.ok && p.value.lines.some((l) => l.account === vst19 && l.amount.cents === 190n)).toBe(true);
  });

  it("property: every simple booking balances after tax expansion", () => {
    const counters = [...chart.accounts.values()].filter((a) => a.active && !a.auto && (a.type === "expense" || a.type === "revenue")).map((a) => a.number);
    fc.assert(
      fc.property(
        fc.constantFrom<"in" | "out">("in", "out"),
        fc.constantFrom(...counters),
        fc.bigInt({ min: 1n, max: 100_000_000n }),
        fc.constantFrom<string | null>(null, "VSt19", "VSt7", "USt19", "USt7"),
        (direction, counterAccount, cents, taxCode) => {
          const p = prepareEntry(draft("2026-03-01", simpleLines({ direction, moneyAccount: bank, counterAccount, amount: Money.fromCents(cents), taxCode })), ctx);
          if (!p.ok) return; // e.g. a tax code that does not fit the account: refused, never unbalanced
          const sum = (s: string) => p.value.lines.filter((l) => l.side === s).reduce((a, l) => a + l.amount.cents, 0n);
          expect(sum("debit")).toBe(sum("credit"));
          expect(p.value.lines.find((l) => l.account === bank)!.amount.cents).toBe(cents); // the bank sees the gross amount
        },
      ),
      { numRuns: 300 },
    );
  });

  it("money accounts: configured banks first, then bank and cash by role; no inactive or duplicate", () => {
    const kasse = role(chart, "kasse");
    expect(moneyAccounts(chart, config())).toEqual([bank, kasse]);
    const withBank = config({ banks: [{ id: "gls", bank: "GLS", account: kasse, connector: "file" }] });
    expect(moneyAccounts(chart, withBank)).toEqual([kasse, bank]);
  });
});
