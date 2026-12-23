import { describe, expect, it } from "vitest";
import type { ChartAccountDto, TrialBalanceRowDto } from "../src/api/client";
import { accountTree, type GroupNode } from "../src/reports/tree";

const acc = (number: string, over: Partial<ChartAccountDto> = {}): ChartAccountDto => ({
  number, name: `Konto ${number}`, type: "asset", taxCode: null, auto: false, reportPosition: null, active: true, color: null, used: false, roles: [], ...over,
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
    expect(aktiva.children.map((c) => (c.kind === "group" ? c.name : c.account.number))).toEqual(["Vorsteuer", "100"]);
    expect(aktiva.sums.debit).toBe(1190n);
    expect((aktiva.children[0] as GroupNode).sums.closing).toBe(190n);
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
