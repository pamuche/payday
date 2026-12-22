import { describe, expect, it } from "vitest";
import {
  GENESIS_HASH,
  GobdPolicy,
  Money,
  postEntry,
  prepareEntry,
  reverseEntry,
  sumSide,
  verifyChain,
  type GobdMode,
  type PostedEntry,
  type PostingContext,
} from "../../packages/core/src/index.js";
import {
  charts,
  credit,
  ctxFor,
  debit,
  draft,
  eur,
  newId,
  role,
  sha256,
} from "./setup.js";

const [, chart] = charts[0]!; // the invented test frame
const bank = role(chart, "bank_default");
const expense = role(chart, "zinsaufwand");
const ctx = ctxFor(chart);

/** Post a list of entries like the database will: numbers per fiscal year, chain head carried along. */
function postAll(
  amounts: string[],
  mode: GobdMode = "strict",
  c: PostingContext = ctx,
  startHash = GENESIS_HASH,
): PostedEntry[] {
  let head = startHash;
  return amounts.map((a, i) => {
    const r = prepareEntry(
      draft("2026-03-10", [
        debit(expense, a, { taxCode: "VSt19" }),
        credit(bank, a),
      ]),
      c,
    );
    if (!r.ok) throw new Error(JSON.stringify(r.issues));
    const p = postEntry(
      r.value,
      {
        number: i + 1,
        postedAt: `2026-03-10T10:00:0${i}Z`,
        mode,
        prevHash: head,
      },
      sha256,
    );
    if (p.hash) head = p.hash;
    return p;
  });
}

describe("Storno", () => {
  const [orig] = postAll(["119,00"]);
  it("mirrors every line (tax lines too) and links to the original", () => {
    const r = reverseEntry(
      orig!,
      { id: newId(), date: "2026-04-02", alreadyReversed: false },
      ctx,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.reverses).toBe(orig!.id);
    expect(r.value.text).toMatch(/^Storno 2026\/1:/);
    expect(
      r.value.lines.map((l) => [l.account, l.side, l.amount.format(), l.kind]),
    ).toEqual(
      orig!.lines.map((l) => [
        l.account,
        l.side === "debit" ? "credit" : "debit",
        l.amount.format(),
        l.kind,
      ]),
    );
  });
  it("original + Storno bring every account back to zero", () => {
    const r = reverseEntry(
      orig!,
      { id: newId(), date: "2026-04-02", alreadyReversed: false },
      ctx,
    );
    if (!r.ok) throw new Error();
    const all = [...orig!.lines, ...r.value.lines];
    for (const acc of new Set(all.map((l) => l.account))) {
      const lines = all.filter((l) => l.account === acc);
      expect(
        sumSide(lines, "debit")
          .subtract(sumSide(lines, "credit"))
          .equals(Money.zero),
        acc,
      ).toBe(true);
    }
  });
  it("can't reverse an entry twice", () => {
    const r = reverseEntry(
      orig!,
      { id: newId(), date: "2026-04-02", alreadyReversed: true },
      ctx,
    );
    expect(!r.ok && r.issues.map((i) => i.code)).toContain("already_reversed");
  });
  it("a Storno into a closed year or locked period is refused", () => {
    const c = ctxFor(chart, { lockedUntil: "2026-04-30" });
    const r = reverseEntry(
      orig!,
      { id: newId(), date: "2026-04-02", alreadyReversed: false },
      c,
    );
    expect(!r.ok && r.issues.map((i) => i.code)).toContain("locked_period");
  });
});

describe("GobdPolicy", () => {
  const [strictEntry] = postAll(["10,00"], "strict");
  const [relaxedEntry] = postAll(["10,00"], "relaxed");

  it("strict: posted entries can't be changed or deleted", () => {
    expect(
      GobdPolicy.canChange(strictEntry!, { mode: "strict" }),
    ).toMatchObject({ allowed: false });
  });
  it("relaxed: entries posted in relaxed mode can be changed", () => {
    expect(GobdPolicy.canChange(relaxedEntry!, { mode: "relaxed" })).toEqual({
      allowed: true,
    });
  });
  it("entries posted in strict mode stay immutable after switching to relaxed", () => {
    expect(
      GobdPolicy.canChange(strictEntry!, { mode: "relaxed" }),
    ).toMatchObject({
      allowed: false,
      reason: expect.stringMatching(/strict/),
    });
  });
  it("relaxed: closed years and locked periods still protect entries", () => {
    expect(
      GobdPolicy.canChange(relaxedEntry!, {
        mode: "relaxed",
        closedYears: new Set(["2026-01-01"]),
      }),
    ).toMatchObject({ allowed: false });
    expect(
      GobdPolicy.canChange(relaxedEntry!, {
        mode: "relaxed",
        lockedUntil: "2026-03-31",
      }),
    ).toMatchObject({ allowed: false });
  });
  it("gaps in numbering only in relaxed mode; only strict entries join the chain", () => {
    expect(GobdPolicy.numbersMayHaveGaps("strict")).toBe(false);
    expect(GobdPolicy.numbersMayHaveGaps("relaxed")).toBe(true);
    expect(strictEntry!.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(relaxedEntry!.hash).toBeUndefined();
  });
  it("switching to relaxed is refused while the current year is closed", () => {
    expect(GobdPolicy.canSwitchMode("strict", "relaxed", true)).toMatchObject({
      allowed: false,
    });
    expect(GobdPolicy.canSwitchMode("strict", "relaxed", false)).toEqual({
      allowed: true,
    });
    expect(GobdPolicy.canSwitchMode("relaxed", "strict", true)).toEqual({
      allowed: true,
    });
  });
  it("an edit in relaxed mode is still checked for double entry", () => {
    // GobdPolicy allows the change, but the new version must balance like any entry
    expect(
      GobdPolicy.canChange(relaxedEntry!, { mode: "relaxed" }).allowed,
    ).toBe(true);
    const r = prepareEntry(
      draft("2026-03-10", [debit(expense, "10,00"), credit(bank, "9,00")]),
      ctxFor(chart, {}, { gobd_mode: "relaxed" }),
    );
    expect(!r.ok && r.issues.map((i) => i.code)).toContain("unbalanced");
  });
});

describe("hash chain", () => {
  it("verifies an untouched chain", () => {
    expect(
      verifyChain(postAll(["1,00", "2,00", "3,00", "4,00"]), sha256),
    ).toEqual({ ok: true, checked: 4 });
  });
  it("a changed amount is found at the right entry", () => {
    const es = postAll(["1,00", "2,00", "3,00", "4,00"]);
    es[2] = {
      ...es[2]!,
      lines: es[2]!.lines.map((l, i) =>
        i === 0 ? { ...l, amount: eur("2,53") } : l,
      ),
    };
    expect(verifyChain(es, sha256)).toEqual({
      ok: false,
      entryId: es[2]!.id,
      number: 3,
      reason: "hash",
    });
  });
  it("a changed text, date or number is found", () => {
    for (const change of [
      { text: "x" },
      { date: "2026-03-11" },
      { number: 7 },
    ]) {
      const es = postAll(["1,00", "2,00"]);
      es[1] = { ...es[1]!, ...change };
      expect(verifyChain(es, sha256)).toMatchObject({
        ok: false,
        number: es[1]!.number,
        reason: "hash",
      });
    }
  });
  it("a deleted entry breaks the link of the next one", () => {
    const es = postAll(["1,00", "2,00", "3,00"]);
    expect(verifyChain([es[0]!, es[2]!], sha256)).toMatchObject({
      ok: false,
      number: 3,
      reason: "link",
    });
  });
  it("a re-hashed forgery still breaks the link to the next entry", () => {
    const es = postAll(["1,00", "2,00", "3,00"]);
    const rest = { ...es[1]! };
    delete rest.hash;
    const forged = postEntry(
      { ...rest, text: "forged" },
      {
        number: 2,
        postedAt: rest.postedAt,
        mode: "strict",
        prevHash: rest.prevHash!,
      },
      sha256,
    );
    expect(verifyChain([es[0]!, forged, es[2]!], sha256)).toMatchObject({
      ok: false,
      number: 3,
      reason: "link",
    });
  });
  it("the chain starts when the company switches to strict; relaxed entries are outside it", () => {
    const relaxed = postAll(["1,00", "2,00"], "relaxed");
    const strict = postAll(["3,00", "4,00"], "strict");
    expect(strict[0]!.prevHash).toBe(GENESIS_HASH);
    expect(verifyChain([...relaxed, ...strict], sha256)).toEqual({
      ok: true,
      checked: 2,
    });
  });
});
