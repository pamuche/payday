import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import {
  GENESIS_HASH,
  Money,
  accountLedger,
  personalBalances,
  personalLedger,
  matchEntry,
  matchesWords,
  dateForms,
  postEntry,
  prepareEntry,
  reverseEntry,
  trialBalance,
  type PostedEntry,
  type PostingContext,
  type PreparedEntry,
} from "../../packages/core/src/index.js";
import { charts, credit, ctxFor, debit, draft, newId, role, sha256 } from "./setup.js";

// Kontoblatt and SuSa read models (PLAN C, M2). Balances are debit-positive.

function append(list: PostedEntry[], prepared: PreparedEntry): PostedEntry {
  const posted = postEntry(
    prepared,
    {
      number: list.length + 1,
      postedAt: "2026-01-31T00:00:00.000Z",
      mode: "strict",
      prevHash: list.at(-1)?.hash ?? GENESIS_HASH,
    },
    sha256,
  );
  list.push(posted);
  return posted;
}

function book(ctx: PostingContext, list: PostedEntry[], d: ReturnType<typeof draft>): PostedEntry {
  const p = prepareEntry(d, ctx);
  if (!p.ok) throw new Error(JSON.stringify(p.issues));
  return append(list, p.value);
}

describe.each(charts)("read models (%s)", (_id, chart) => {
  const ctx = ctxFor(chart);
  const bank = role(chart, "bank_default");
  const equity = role(chart, "gezeichnetes_kapital");

  it("SuSa splits opening, period movements and closing balance", () => {
    const list: PostedEntry[] = [];
    book(ctx, list, draft("2026-01-02", [debit(bank, "25000,00"), credit(equity, "25000,00")]));
    book(ctx, list, draft("2026-02-03", [debit(bank, "100,00"), credit(equity, "100,00")]));
    book(ctx, list, draft("2026-03-01", [debit(bank, "1,00"), credit(equity, "1,00")]));

    const susa = trialBalance(list, { from: "2026-02-01", to: "2026-02-28" });
    const b = susa.rows.find((r) => r.account === bank)!;
    expect(b.opening.cents).toBe(2_500_000n);
    expect(b.debit.cents).toBe(10_000n);
    expect(b.credit.cents).toBe(0n);
    expect(b.closing.cents).toBe(2_510_000n);
    const e = susa.rows.find((r) => r.account === equity)!;
    expect(e.closing.cents).toBe(-2_510_000n);
    expect(susa.totals.debit.equals(susa.totals.credit)).toBe(true);
    expect(susa.totals.closing.isZero()).toBe(true);
    // rows are sorted by account number
    expect(susa.rows.map((r) => r.account)).toEqual([...susa.rows.map((r) => r.account)].sort((a, b) => Number(a) - Number(b)));
  });

  it("Kontoblatt shows each line with a running balance, opening first", () => {
    const list: PostedEntry[] = [];
    book(ctx, list, draft("2026-01-02", [debit(bank, "50,00"), credit(equity, "50,00")]));
    book(ctx, list, draft("2026-02-05", [debit(bank, "20,00"), credit(equity, "20,00")]));
    book(ctx, list, draft("2026-02-06", [debit(equity, "5,00"), credit(bank, "5,00")]));

    const kb = accountLedger(list, bank, { from: "2026-02-01", to: "2026-02-28" });
    expect(kb.opening.cents).toBe(5_000n);
    expect(kb.lines.map((l) => [l.number, l.debit.cents, l.credit.cents, l.balance.cents])).toEqual([
      [2, 2_000n, 0n, 7_000n],
      [3, 0n, 500n, 6_500n],
    ]);
    expect(kb.lines[0]!.counterAccounts).toEqual([equity]);
    expect(kb.closing.cents).toBe(6_500n);
  });

  it("a Storno brings the SuSa back to the previous balances", () => {
    const list: PostedEntry[] = [];
    book(ctx, list, draft("2026-01-02", [debit(bank, "10,00"), credit(equity, "10,00")]));
    const before = trialBalance(list, { from: "2026-01-01", to: "2026-12-31" });
    const wrong = book(ctx, list, draft("2026-01-03", [debit(bank, "99,00"), credit(equity, "99,00")]));
    const r = reverseEntry(wrong, { id: newId(), date: "2026-01-04", alreadyReversed: false }, ctx);
    if (!r.ok) throw new Error(JSON.stringify(r.issues));
    append(list, r.value);
    const after = trialBalance(list, { from: "2026-01-01", to: "2026-12-31" });
    for (const row of before.rows)
      expect(after.rows.find((x) => x.account === row.account)!.closing.cents).toBe(row.closing.cents);
  });

  it("property: SuSa debit total = credit total, sum of balances = 0, Kontoblatt closing = SuSa closing", () => {
    const accounts = [...chart.accounts.values()].filter((a) => a.active && !a.auto).map((a) => a.number);
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            day: fc.integer({ min: 1, max: 28 }),
            month: fc.integer({ min: 1, max: 12 }),
            a: fc.constantFrom(...accounts),
            b: fc.constantFrom(...accounts),
            cents: fc.bigInt({ min: 1n, max: 10_000_000n }),
          }),
          { maxLength: 40 },
        ),
        fc.integer({ min: 1, max: 12 }),
        (rows, m) => {
          const list: PostedEntry[] = [];
          for (const r of rows) {
            const amt = Money.fromCents(r.cents).format();
            const date = `2026-${String(r.month).padStart(2, "0")}-${String(r.day).padStart(2, "0")}`;
            book(ctx, list, draft(date, [debit(r.a, amt, { taxCode: null }), credit(r.b, amt, { taxCode: null })]));
          }
          const period = { from: `2026-${String(m).padStart(2, "0")}-01`, to: "2026-12-31" };
          const s = trialBalance(list, period);
          expect(s.totals.debit.equals(s.totals.credit)).toBe(true);
          expect(s.totals.closing.isZero()).toBe(true);
          expect(s.totals.opening.isZero()).toBe(true);
          for (const row of s.rows)
            expect(accountLedger(list, row.account, period).closing.cents).toBe(row.closing.cents);
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe.each(charts)("Personenkonten (%s)", (_id, chart) => {
  const ctx = ctxFor(chart);
  const bank = role(chart, "bank_default");
  const payables = role(chart, "verbindlichkeiten_ll");
  const equity = role(chart, "gezeichnetes_kapital");

  it("a Kreditor's Kontoblatt: its lines on the Sammelkonto, running balance, Gegenkonto without the Sammelkonto", () => {
    const list: PostedEntry[] = [];
    book(ctx, list, draft("2026-01-05", [debit(equity, "100,00", { taxCode: null }), credit(payables, "100,00", { taxCode: null, partyId: "nord" })]));
    book(ctx, list, draft("2026-02-05", [debit(equity, "50,00", { taxCode: null }), credit(payables, "50,00", { taxCode: null, partyId: "sued" })]));
    book(ctx, list, draft("2026-02-10", [debit(payables, "40,00", { taxCode: null, partyId: "nord" }), credit(bank, "40,00", { taxCode: null })]));
    const kb = personalLedger(list, { number: "70000", partyId: "nord", collective: [payables] }, { from: "2026-02-01", to: "2026-12-31" });
    expect(kb.account).toBe("70000");
    expect(kb.opening.cents).toBe(-10_000n); // Haben: owed to Nord
    expect(kb.lines.map((l) => [l.date, l.debit.cents, l.balance.cents])).toEqual([["2026-02-10", 4_000n, -6_000n]]);
    expect(kb.lines[0]!.counterAccounts).toEqual([bank]);
    expect(kb.closing.cents).toBe(-6_000n);
  });

  it("property: Personenkonten plus the lines without a contact add up to the Sammelkonto (Abstimmung)", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            month: fc.integer({ min: 1, max: 12 }),
            party: fc.constantFrom("a", "b", "c", undefined),
            pay: fc.boolean(),
            cents: fc.bigInt({ min: 1n, max: 1_000_000n }),
          }),
          { maxLength: 30 },
        ),
        fc.integer({ min: 1, max: 12 }),
        (rows, m) => {
          const list: PostedEntry[] = [];
          for (const r of rows) {
            const amt = Money.fromCents(r.cents).format();
            const date = `2026-${String(r.month).padStart(2, "0")}-15`;
            const p = r.party ? { partyId: r.party } : {};
            book(ctx, list, r.pay
              ? draft(date, [debit(payables, amt, { taxCode: null, ...p }), credit(bank, amt, { taxCode: null })])
              : draft(date, [debit(equity, amt, { taxCode: null }), credit(payables, amt, { taxCode: null, ...p })]));
          }
          const period = { from: `2026-${String(m).padStart(2, "0")}-01`, to: "2026-12-31" };
          const bal = personalBalances(list, [payables], period);
          const sammel = accountLedger(list, payables, period);
          expect(bal.reduce((a, b) => a + b.closing.cents, 0n)).toBe(sammel.closing.cents);
          expect(bal.reduce((a, b) => a + b.opening.cents, 0n)).toBe(sammel.opening.cents);
          for (const b of bal.filter((x) => x.partyId))
            expect(personalLedger(list, { number: "x", partyId: b.partyId!, collective: [payables] }, period).closing.cents).toBe(b.closing.cents);
        },
      ),
      { numRuns: 150 },
    );
  });
});

describe.each(charts)("journal search (%s)", (_id, chart) => {
  const ctx = ctxFor(chart);
  const bank = role(chart, "bank_default");
  const equity = role(chart, "gezeichnetes_kapital");
  const list: PostedEntry[] = [];
  book(ctx, list, draft("2026-01-02", [debit(bank, "25000,00"), credit(equity, "25000,00")], { text: "Stammkapital Einzahlung" }));
  book(ctx, list, draft("2026-02-10", [debit(bank, "12,34", { text: "Zinsgutschrift" }), credit(equity, "12,34")], { text: "Bank" }));
  const numbers = (q: Parameters<typeof matchEntry>[1]) => list.filter((e) => matchEntry(e, q)).map((e) => e.number);

  it("matches text in entry and line texts, case-insensitive", () => {
    expect(numbers({ text: "stammkapital" })).toEqual([1]);
    expect(numbers({ text: "ZINS" })).toEqual([2]);
  });
  it("free search over every column: date, account number and name, amount, partner, category; all words must match", () => {
    const names = { account: (n: string) => (n === bank ? "Girokonto" : undefined), party: () => undefined };
    const hit = (text: string) => list.filter((e) => matchEntry(e, { text }, names)).map((e) => e.number);
    expect(hit("10.02.2026")).toEqual([2]);
    expect(hit("2026-01-02")).toEqual([1]);
    expect(hit(bank)).toEqual([1, 2]);
    expect(hit("girokonto zins")).toEqual([2]);
    expect(hit("25.000,00")).toEqual([1]);
    expect(hit("25000.00")).toEqual([1]);
    expect(hit("12,34")).toEqual([2]);
    expect(matchEntry(list[0]!, { text: "projekt-a" }, { categories: ["Projekt-A"] })).toBe(true);
  });
  it("matches by number, date range, account and amount range", () => {
    expect(numbers({ text: `${list[1]!.fiscalYear.label}/2` })).toEqual([2]);
    expect(numbers({ from: "2026-02-01" })).toEqual([2]);
    expect(numbers({ to: "2026-01-31" })).toEqual([1]);
    expect(numbers({ account: bank })).toEqual([1, 2]);
    expect(numbers({ minCents: 1_000n, maxCents: 2_000n })).toEqual([2]);
    expect(numbers({ text: "bank", minCents: 2_500_000n })).toEqual([]);
  });
});

describe("one search field for lists (journal, Kontoblatt, SuSa)", () => {
  it("every word must appear somewhere, case ignored; empty text matches", () => {
    expect(matchesWords(["590", "Zinsen", "40,00"], "zins 40,00")).toBe(true);
    expect(matchesWords(["590", "Zinsen"], "zins miete")).toBe(false);
    expect(matchesWords(["x"], "  ")).toBe(true);
    expect(dateForms("2026-04-10")).toEqual(["2026-04-10", "10.04.2026"]);
  });
});
