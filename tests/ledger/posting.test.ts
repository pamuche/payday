import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import {
  Money,
  prepareEntry,
  sumSide,
  type JournalLine,
  type LedgerIssue,
} from "../../packages/core/src/index.js";
import {
  autoAccount,
  charts,
  credit,
  ctxFor,
  debit,
  draft,
  eur,
  inactiveAccount,
  role,
} from "./setup.js";

const codes = (issues: LedgerIssue[]) => issues.map((i) => i.code);
const show = (lines: JournalLine[]) =>
  lines.map(
    (l) =>
      `${l.side === "debit" ? "S" : "H"} ${l.account} ${l.amount.format()}${l.kind === "tax" ? " (tax)" : ""}`,
  );

describe.each(charts)("chart %s", (_, chart) => {
  const bank = role(chart, "bank_default");
  const expense = role(chart, "zinsaufwand"); // an expense account without automatic tax
  const ctx = ctxFor(chart);

  describe("double entry", () => {
    it("a balanced entry is prepared with its fiscal year", () => {
      const r = prepareEntry(
        draft("2026-03-10", [debit(expense, "50,00"), credit(bank, "50,00")]),
        ctx,
      );
      expect(r.ok && r.value.fiscalYear).toEqual({
        start: "2026-01-01",
        end: "2026-12-31",
        label: "2026",
      });
    });

    it("every prepared entry balances (property: random split lines, random tax codes)", () => {
      const codesOrNone = fc.constantFrom(
        undefined,
        null,
        "VSt19",
        "VSt7",
        "USt19",
        "USt7",
        "STF",
      );
      fc.assert(
        fc.property(
          fc.array(
            fc.tuple(fc.bigInt({ min: 1n, max: 10_000_000n }), codesOrNone),
            { minLength: 1, maxLength: 6 },
          ),
          (parts) => {
            const total = parts.reduce((a, [c]) => a + c, 0n);
            const lines = parts.map(([c, taxCode]) => ({
              account: expense,
              side: "debit" as const,
              amount: Money.fromCents(c),
              ...(taxCode !== undefined ? { taxCode } : {}),
            }));
            const r = prepareEntry(
              draft("2026-05-05", [
                ...lines,
                {
                  account: bank,
                  side: "credit",
                  amount: Money.fromCents(total),
                },
              ]),
              ctx,
            );
            expect(r.ok).toBe(true);
            if (r.ok)
              expect(
                sumSide(r.value.lines, "debit").equals(
                  sumSide(r.value.lines, "credit"),
                ),
              ).toBe(true);
          },
        ),
      );
    });

    it.each<[string, () => ReturnType<typeof draft>, LedgerIssue["code"]]>([
      [
        "unbalanced",
        () =>
          draft("2026-03-10", [debit(expense, "50,00"), credit(bank, "49,99")]),
        "unbalanced",
      ],
      [
        "one line only",
        () => draft("2026-03-10", [debit(expense, "0,01")]),
        "empty",
      ],
      [
        "zero amount",
        () =>
          draft("2026-03-10", [debit(expense, "0,00"), credit(bank, "0,00")]),
        "amount",
      ],
      [
        "negative amount",
        () =>
          draft("2026-03-10", [debit(expense, "-5,00"), credit(bank, "-5,00")]),
        "amount",
      ],
      [
        "unknown account",
        () => draft("2026-03-10", [debit("0", "5,00"), credit(bank, "5,00")]),
        "unknown_account",
      ],
      [
        "invalid date",
        () =>
          draft("2026-02-30", [debit(expense, "5,00"), credit(bank, "5,00")]),
        "date",
      ],
    ])("refused: %s", (_, make, code) => {
      const r = prepareEntry(make(), ctx);
      expect(!r.ok && codes(r.issues)).toContain(code);
    });

    it("refused: inactive account", () => {
      const inactive = inactiveAccount(chart);
      if (!inactive) return;
      const r = prepareEntry(
        draft("2026-03-10", [debit(inactive, "5,00"), credit(bank, "5,00")]),
        ctx,
      );
      expect(!r.ok && codes(r.issues)).toContain("inactive_account");
    });

    it("refused: closed fiscal year and locked period", () => {
      const c = ctxFor(chart, {
        closedYears: new Set(["2025-01-01"]),
        lockedUntil: "2026-03-31",
      });
      const closed = prepareEntry(
        draft("2025-12-31", [debit(expense, "5,00"), credit(bank, "5,00")]),
        c,
      );
      const locked = prepareEntry(
        draft("2026-03-31", [debit(expense, "5,00"), credit(bank, "5,00")]),
        c,
      );
      const open = prepareEntry(
        draft("2026-04-01", [debit(expense, "5,00"), credit(bank, "5,00")]),
        c,
      );
      expect(!closed.ok && codes(closed.issues)).toContain("closed_year");
      expect(!locked.ok && codes(locked.issues)).toContain("locked_period");
      expect(open.ok).toBe(true);
    });

    it("refused: before the short first year; fiscal year 1 July – 30 June is used", () => {
      const c = ctxFor(
        chart,
        {},
        {
          fiscal_year: {
            start: "07-01",
            first_year: { start: "2025-03-15", end: "2025-06-30" },
          },
        },
      );
      const before = prepareEntry(
        draft("2025-03-14", [debit(expense, "5,00"), credit(bank, "5,00")]),
        c,
      );
      expect(!before.ok && codes(before.issues)).toContain("before_first_year");
      const r = prepareEntry(
        draft("2026-02-01", [debit(expense, "5,00"), credit(bank, "5,00")]),
        c,
      );
      expect(r.ok && r.value.fiscalYear.label).toBe("2025/26");
    });

    it("collects all issues at once", () => {
      const r = prepareEntry(
        draft("2026-02-30", [debit("0", "5,00"), credit(bank, "4,00")]),
        ctx,
      );
      expect(!r.ok && codes(r.issues)).toEqual(
        expect.arrayContaining(["date", "unknown_account", "unbalanced"]),
      );
    });
  });

  describe("VAT (hand-calculated)", () => {
    const vst19 = role(chart, "vorsteuer_19");
    const vst7 = role(chart, "vorsteuer_7");
    const ust19 = role(chart, "umsatzsteuer_19");
    const prep = (
      date: string,
      lines: Parameters<typeof draft>[1],
      c = ctx,
    ) => {
      const r = prepareEntry(draft(date, lines), c);
      if (!r.ok) throw new Error(JSON.stringify(r.issues));
      return show(r.value.lines);
    };

    it("119,00 gross with VSt 19 % → 100,00 expense + 19,00 input tax", () => {
      expect(
        prep("2026-03-10", [
          debit(expense, "119,00", { taxCode: "VSt19" }),
          credit(bank, "119,00"),
        ]),
      ).toEqual([
        `S ${expense} 100,00`,
        `S ${vst19} 19,00 (tax)`,
        `H ${bank} 119,00`,
      ]);
    });
    it("107,00 gross with VSt 7 % → 100,00 + 7,00", () => {
      expect(
        prep("2026-03-10", [
          debit(expense, "107,00", { taxCode: "VSt7" }),
          credit(bank, "107,00"),
        ]),
      ).toContain(`S ${vst7} 7,00 (tax)`);
    });
    it("9,99 gross with 19 % → 8,39 + 1,60 (rounding)", () => {
      expect(
        prep("2026-03-10", [
          debit(expense, "9,99", { taxCode: "VSt19" }),
          credit(bank, "9,99"),
        ]),
      ).toEqual([
        `S ${expense} 8,39`,
        `S ${vst19} 1,60 (tax)`,
        `H ${bank} 9,99`,
      ]);
    });
    it("net amount: 100,00 net revenue with USt 19 % → 19,00 output tax", () => {
      expect(
        prep("2026-03-10", [
          debit(bank, "119,00"),
          credit(expense, "100,00", { taxCode: "USt19", amountIs: "net" }),
        ]),
      ).toEqual([
        `S ${bank} 119,00`,
        `H ${expense} 100,00`,
        `H ${ust19} 19,00 (tax)`,
      ]);
    });
    it("the rate valid on the booking date: 116,00 gross on 2020-08-01 → 100,00 + 16,00", () => {
      expect(
        prep("2020-08-01", [
          debit(expense, "116,00", { taxCode: "VSt19" }),
          credit(bank, "116,00"),
        ]),
      ).toContain(`S ${vst19} 16,00 (tax)`);
    });
    it("§ 13b reverse charge: net 1.000,00 → input 190,00 (debit) and output 190,00 (credit)", () => {
      expect(
        prep("2026-03-10", [
          debit(expense, "1.000,00", { taxCode: "RC13b19" }),
          credit(bank, "1.000,00"),
        ]),
      ).toEqual([
        `S ${expense} 1.000,00`,
        `S ${role(chart, "vorsteuer_13b_19")} 190,00 (tax)`,
        `H ${role(chart, "umsatzsteuer_13b_19")} 190,00 (tax)`,
        `H ${bank} 1.000,00`,
      ]);
    });
    it("EU acquisition: net 500,00 → 95,00 input and 95,00 output", () => {
      const lines = prep("2026-03-10", [
        debit(expense, "500,00", { taxCode: "IGE19" }),
        credit(bank, "500,00"),
      ]);
      expect(lines).toContain(
        `S ${role(chart, "vorsteuer_ig_erwerb_19")} 95,00 (tax)`,
      );
      expect(lines).toContain(
        `H ${role(chart, "umsatzsteuer_ig_erwerb_19")} 95,00 (tax)`,
      );
    });
    it("reverse charge refuses a gross amount", () => {
      const r = prepareEntry(
        draft("2026-03-10", [
          debit(expense, "1.190,00", { taxCode: "RC13b19", amountIs: "gross" }),
          credit(bank, "1.190,00"),
        ]),
        ctx,
      );
      expect(!r.ok && codes(r.issues)).toContain("net_only");
    });
    it("exempt code: no tax lines, but the code is recorded", () => {
      const r = prepareEntry(
        draft("2026-03-10", [
          debit(bank, "80,00"),
          credit(expense, "80,00", { taxCode: "STF" }),
        ]),
        ctx,
      );
      expect(r.ok && r.value.lines.map((l) => l.taxCode ?? "-")).toEqual([
        "-",
        "STF",
      ]);
    });
    it("automatic tax account splits the tax; null switches it off", () => {
      const auto = autoAccount(chart, "VSt19");
      expect(
        prep("2026-03-10", [debit(auto, "119,00"), credit(bank, "119,00")]),
      ).toContain(`S ${vst19} 19,00 (tax)`);
      expect(
        prep("2026-03-10", [
          debit(auto, "119,00", { taxCode: null }),
          credit(bank, "119,00"),
        ]),
      ).toEqual([`S ${auto} 119,00`, `H ${bank} 119,00`]);
    });
    it("unknown tax code and a date without a rate are refused", () => {
      const unknown = prepareEntry(
        draft("2026-03-10", [
          debit(expense, "1,00", { taxCode: "VSt99" }),
          credit(bank, "1,00"),
        ]),
        ctx,
      );
      expect(!unknown.ok && codes(unknown.issues)).toContain(
        "unknown_tax_code",
      );
      const early = prepareEntry(
        draft("2006-06-01", [
          debit(expense, "1,00", { taxCode: "VSt19" }),
          credit(bank, "1,00"),
        ]),
        ctxFor(
          chart,
          {},
          {
            vat: {
              enabled: true,
              method: "soll",
              filing_period: "monthly",
              valid_from: "2006-01-01",
            },
          },
        ),
      );
      expect(!early.ok && codes(early.issues)).toContain("no_rate");
    });
  });

  describe("VAT disabled", () => {
    const noVat = ctxFor(
      chart,
      {},
      { vat: { enabled: false, valid_from: "2019-01-01" } },
    );
    it("amounts are booked gross, auto accounts create no tax lines", () => {
      const auto = autoAccount(chart, "VSt19");
      const r = prepareEntry(
        draft("2026-03-10", [debit(auto, "119,00"), credit(bank, "119,00")]),
        noVat,
      );
      expect(r.ok && show(r.value.lines)).toEqual([
        `S ${auto} 119,00`,
        `H ${bank} 119,00`,
      ]);
    });
    it("explicit tax codes are refused", () => {
      const r = prepareEntry(
        draft("2026-03-10", [
          debit(expense, "119,00", { taxCode: "VSt19" }),
          credit(bank, "119,00"),
        ]),
        noVat,
      );
      expect(!r.ok && codes(r.issues)).toEqual(["vat_disabled"]);
    });
    it("VAT switched on mid-year applies only from its date", () => {
      const c = ctxFor(
        chart,
        {},
        {
          vat: [
            { enabled: false, valid_from: "2026-01-01" },
            {
              enabled: true,
              method: "soll",
              filing_period: "monthly",
              valid_from: "2026-07-01",
            },
          ],
        },
      );
      const auto = autoAccount(chart, "VSt19");
      const before = prepareEntry(
        draft("2026-06-30", [debit(auto, "119,00"), credit(bank, "119,00")]),
        c,
      );
      const after = prepareEntry(
        draft("2026-07-01", [debit(auto, "119,00"), credit(bank, "119,00")]),
        c,
      );
      expect(before.ok && before.value.lines).toHaveLength(2);
      expect(after.ok && after.value.lines).toHaveLength(3);
    });
  });

  it("line references (contact, contract, object, cost category) are kept on the main line", () => {
    const refs = {
      partyId: "p1",
      contractRef: "c1",
      objectId: "o1",
      costCategory: "grundsteuer",
      text: "Zeile",
    };
    const r = prepareEntry(
      draft("2026-03-10", [
        debit(expense, "10,00", refs),
        credit(bank, "10,00"),
      ]),
      ctx,
    );
    expect(r.ok && r.value.lines[0]).toMatchObject(refs);
    expect(
      eur("10,00").equals(r.ok ? r.value.lines[0]!.amount : Money.zero),
    ).toBe(true);
  });
});
