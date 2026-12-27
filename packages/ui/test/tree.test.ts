import { describe, expect, it } from "vitest";
import type { ChartAccountDto, TrialBalanceRowDto } from "../src/api/client";
import { accountTree, positionTree, type GroupNode } from "../src/reports/tree";

const acc = (number: string, over: Partial<ChartAccountDto> = {}): ChartAccountDto => ({
  number, name: `Konto ${number}`, type: "asset", taxCode: null, auto: false, reportPosition: null, active: true, color: null, used: false, roles: [], position: null, ...over,
});
const row = (account: string, debit: string, credit: string): TrialBalanceRowDto =>
  ({ account, opening: "0", debit, credit, closing: String(BigInt(debit) - BigInt(credit)) }) as TrialBalanceRowDto;
const groups = [
  { prefix: "1", name: { de: "Aktiva" } },
  { prefix: "12", name: { de: "Vorsteuer" } },
  { prefix: "4", name: { de: "Erlöse" } },
];

describe("SuSa tree of all accounts", () => {
  it("every account appears in the group with the longest prefix; groups nest and sum", () => {
    const tree = accountTree([acc("100"), acc("120"), acc("400"), acc("500")], [row("100", "1000", "0"), row("120", "190", "0"), row("400", "0", "1190")], groups, "de");
    expect(tree.map((g) => g.name)).toEqual(["Aktiva", "Erlöse", "Sonstige"]);
    const aktiva = tree[0]!;
    expect(aktiva.children.map((c) => (c.kind === "group" ? c.name : c.account.number))).toEqual(["100", "Vorsteuer"]); // number order: 100 before 12…
    expect(aktiva.sums.debit).toBe(1190n);
    expect((aktiva.children[1] as GroupNode).sums.closing).toBe(190n);
    expect(tree[2]!.children).toHaveLength(1); // 500 has no group
    expect(tree[2]!.sums.closing).toBe(0n); // shown with zeros
  });

  it("without groups in the chart, accounts are grouped by first digit; inactive unused accounts are hidden", () => {
    const tree = accountTree([acc("100"), acc("140", { active: false }), acc("200")], [], [], "en");
    expect(tree.map((g) => g.name)).toEqual(["Class 1", "Class 2"]);
    expect(tree[0]!.children).toHaveLength(1);
    expect(accountTree([acc("140", { active: false })], [], [], "en", { showInactive: true })[0]!.children).toHaveLength(1);
  });
});

describe("SuSa tree by Bilanz / GuV position", () => {
  const positions = [
    { id: "aktiva.A", label: { de: "A. Anlagevermögen" } },
    { id: "aktiva.B", label: { de: "B. Umlaufvermögen" } },
    { id: "aktiva.B.IV", label: { de: "IV. Kassenbestand, Guthaben" } },
    { id: "passiva.A", label: { de: "A. Eigenkapital" } },
    { id: "guv.1", label: { de: "1. Umsatzerlöse" } },
    { id: "guv.5", label: { de: "5. Materialaufwand" } },
  ];
  it("groups by side and position in layout order, nests sub-positions, sums; no position goes last", () => {
    const tree = positionTree(
      [acc("180", { position: "aktiva.B.IV" }), acc("120", { position: "aktiva.B" }), acc("110", { position: "aktiva.B" }), acc("400", { position: "guv.1" }), acc("900", { position: "none" }), acc("050")],
      [row("180", "1190", "0"), row("400", "0", "1190")],
      positions,
      "de",
    );
    expect(tree.map((g) => g.name)).toEqual(["Bilanz – Aktiva", "Gewinn- und Verlustrechnung", "Ohne Bilanz-/GuV-Position"]);
    const b = tree[0]!.children[0] as GroupNode;
    expect(b.name).toBe("B. Umlaufvermögen");
    expect(b.children.map((c) => (c.kind === "group" ? c.prefix : c.account.number))).toEqual(["aktiva.B.IV", "110", "120"]);
    expect(b.sums.debit).toBe(1190n);
    expect(tree[1]!.sums.credit).toBe(1190n);
    expect(tree[2]!.children.map((c) => (c.kind === "account" ? c.account.number : ""))).toEqual(["050", "900"]);
  });
});
