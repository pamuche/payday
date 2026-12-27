import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import {
  Money,
  applyBatchChange,
  batchAction,
  categoriesChange,
  draftFromPosted,
  prepareEntry,
  sameRecord,
  type DraftLine,
} from "../../packages/core/src/index.js";
import { autoAccount, charts, ctxFor, draft, role } from "./setup.js";

// Batch editing (C15) in the core: a posted entry back to a draft, the changes, the decision.

const [, chart] = charts.find(([id]) => id === "testframe")!;
const ctx = ctxFor(chart);
const bank = role(chart, "bank_default");
const interest = role(chart, "zinsaufwand");
const goods = autoAccount(chart, "VSt19");

const prepared = (lines: DraftLine[], date = "2026-03-10") => {
  const r = prepareEntry(draft(date, lines), ctx);
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r.value;
};

describe("a posted entry as a draft", () => {
  // Symmetric pairs (the same line on both sides) are always balanced, whatever the tax.
  const lineArb = fc.record({
    cents: fc.bigInt({ min: 1n, max: 10_000_000n }),
    tax: fc.constantFrom("VSt19", "VSt7", "USt19", "IGE19", "RC13b19", "EXP", "NSTB", "none", "auto"),
    gross: fc.boolean(),
  });

  it("posts to exactly the same lines again (every tax code, gross and net, any amount)", () => {
    fc.assert(
      fc.property(fc.array(lineArb, { minLength: 1, maxLength: 4 }), (specs) => {
        const lines: DraftLine[] = [];
        for (const s of specs) {
          const netOnly = s.tax.startsWith("IGE") || s.tax.startsWith("RC");
          const extra: Partial<DraftLine> =
            s.tax === "auto" ? {} : { taxCode: s.tax === "none" ? null : s.tax, amountIs: netOnly || !s.gross ? "net" : "gross" };
          const account = s.tax === "auto" ? goods : interest;
          const amount = Money.fromCents(s.cents);
          lines.push({ account, side: "debit", amount, ...extra }, { account: s.tax === "auto" ? goods : bank, side: "credit", amount, ...extra });
        }
        const first = prepared(lines);
        const again = prepareEntry(draftFromPosted(first), ctx);
        expect(again.ok).toBe(true);
        if (again.ok) expect(again.value.lines).toEqual(first.lines);
      }),
      { numRuns: 400 },
    );
  });

  it("the cases where gross and net round differently (0,03 € at 19 %)", () => {
    for (const cents of [3n, 9n, 16n, 22n, 28n]) {
      const amount = Money.fromCents(cents);
      for (const amountIs of ["gross", "net"] as const) {
        const first = prepared([
          { account: interest, side: "debit", amount, taxCode: "VSt19", amountIs },
          { account: bank, side: "credit", amount, taxCode: "VSt19", amountIs },
        ]);
        const again = prepareEntry(draftFromPosted(first), ctx);
        expect(again.ok && again.value.lines).toEqual(first.lines);
      }
    }
  });
});

describe("draft from a posted entry: regressions", () => {
  it("a §13b line whose tax rounds to 0 stays net (found by the property test)", () => {
    const first = prepared([
      { account: interest, side: "debit", amount: Money.fromCents(1n), taxCode: "RC13b19", amountIs: "net" },
      { account: bank, side: "credit", amount: Money.fromCents(1n), taxCode: null },
    ]);
    const d = draftFromPosted(first);
    expect(d.lines[0]!.amountIs).toBe("net");
    const again = prepareEntry(d, ctx);
    expect(again.ok && again.value.lines).toEqual(first.lines);
  });

  it("an ordinary taxed line comes back gross, as on the Beleg", () => {
    const d = draftFromPosted(prepared([{ account: interest, side: "debit", amount: Money.parse("119,00"), taxCode: "VSt19" }, { account: bank, side: "credit", amount: Money.parse("119,00"), taxCode: null }]));
    expect(d.lines[0]).toMatchObject({ amountIs: "gross" });
    expect(d.lines[0]!.amount.cents).toBe(11900n);
  });
});

describe("batch changes", () => {
  const base = draftFromPosted(prepared([{ account: interest, side: "debit", amount: Money.parse("119,00"), taxCode: "VSt19" }, { account: bank, side: "credit", amount: Money.parse("119,00"), taxCode: null }]));

  it("date, text, account replacement and tax code", () => {
    const other = role(chart, "kasse");
    const d = applyBatchChange(base, { date: "2026-03-31", text: "Neu", replaceAccounts: [{ from: bank, to: other }], setTaxCode: { account: interest, code: null } });
    expect(d.date).toBe("2026-03-31");
    expect(d.text).toBe("Neu");
    expect(d.lines.map((l) => l.account)).toEqual([interest, other]);
    expect(d.lines[0]!.taxCode).toBeNull();
    expect(sameRecord(base, d)).toBe(false);
    expect(sameRecord(base, applyBatchChange(base, {}))).toBe(true);
    expect(sameRecord(base, applyBatchChange(base, { categories: { projekt: "A" } }))).toBe(true);
  });

  it("partner on the lines of one account, on all lines, or removed", () => {
    const one = applyBatchChange(base, { setParty: { account: bank, partyId: "p1" } });
    expect(one.lines.map((l) => l.partyId)).toEqual([undefined, "p1"]);
    expect(sameRecord(base, one)).toBe(false);
    const all = applyBatchChange(base, { setParty: { account: null, partyId: "p2" } });
    expect(all.lines.map((l) => l.partyId)).toEqual(["p2", "p2"]);
    const removed = applyBatchChange(all, { setParty: { account: null, partyId: null } });
    expect(removed.lines.every((l) => !("partyId" in l))).toBe(true);
    expect(sameRecord(base, removed)).toBe(true);
  });

  it("the whole booking replaced (drawer correction), other changes applied on top", () => {
    const lines = [
      { account: interest, side: "debit" as const, amount: Money.parse("50,00"), taxCode: null },
      { account: bank, side: "credit" as const, amount: Money.parse("50,00"), taxCode: null },
    ];
    const d = applyBatchChange(base, { replace: { date: "2026-02-02", text: "Korrigiert", lines } });
    expect(d.id).toBe(base.id);
    expect([d.date, d.text]).toEqual(["2026-02-02", "Korrigiert"]);
    expect(d.lines.map((l) => l.amount.format("de-DE"))).toEqual(["50,00", "50,00"]);
    expect(sameRecord(base, d)).toBe(false);
    expect(applyBatchChange(base, { replace: { date: base.date, text: "X", lines }, text: "Y" }).text).toBe("Y");
  });

  it("category changes list only what differs", () => {
    expect(categoriesChange({ projekt: "A", bereich: "B" }, { categories: { projekt: "A", bereich: "", foerderung: "KfW" } })).toEqual({ bereich: "", foerderung: "KfW" });
  });

  it("the action comes from GobdPolicy: strict → Storno + new, relaxed → in place, drafts in place", () => {
    const posted = { status: "posted" as const, posted: { date: "2026-03-10", fiscalYear: { start: "2026-01-01", end: "2026-12-31", label: "2026" }, number: 1 } };
    expect(batchAction(posted, true, false, { mode: "strict" })).toBe("storno_and_new");
    expect(batchAction({ status: "posted", posted: { ...posted.posted, hash: "h" } }, true, false, { mode: "relaxed" })).toBe("storno_and_new");
    expect(batchAction(posted, true, false, { mode: "relaxed" })).toBe("in_place");
    expect(batchAction(posted, true, false, { mode: "relaxed", lockedUntil: "2026-03-31" })).toBe("storno_and_new");
    expect(batchAction({ status: "draft" }, true, false, { mode: "strict" })).toBe("in_place");
    expect(batchAction(posted, false, true, { mode: "strict" })).toBe("categories");
    expect(batchAction(posted, false, false, { mode: "strict" })).toBe("unchanged");
  });
});
