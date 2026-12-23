import type { ChartAccountDto, TrialBalanceRowDto } from "../api/client";

// SuSa as a tree of all accounts (B2): groups from the chart's data (manifest `groups`, longest
// matching number prefix); a chart without groups is grouped by the first digit. Every account of
// the chart appears, with zeros when it has no bookings; group rows carry the sums of their accounts.

export interface Sums {
  opening: bigint;
  debit: bigint;
  credit: bigint;
  closing: bigint;
}
export interface AccountLeaf {
  kind: "account";
  account: ChartAccountDto;
  sums: Sums;
}
export interface GroupNode {
  kind: "group";
  prefix: string;
  name: string;
  children: TreeNode[];
  sums: Sums;
}
export type TreeNode = GroupNode | AccountLeaf;

const zero = (): Sums => ({ opening: 0n, debit: 0n, credit: 0n, closing: 0n });
const add = (a: Sums, b: Sums) => {
  a.opening += b.opening;
  a.debit += b.debit;
  a.credit += b.credit;
  a.closing += b.closing;
};

export function accountTree(
  accounts: readonly ChartAccountDto[],
  rows: readonly TrialBalanceRowDto[],
  groups: readonly { prefix: string; name: Record<string, string> }[],
  lang: "de" | "en",
  opts: { showInactive?: boolean } = {},
): GroupNode[] {
  const byNo = new Map(rows.map((r) => [r.account, r]));
  const defs = groups.length
    ? [...groups]
    : [...new Set(accounts.map((a) => a.number[0]!))].map((d) => ({ prefix: d, name: { de: `Klasse ${d}`, en: `Class ${d}` } }));
  defs.sort((a, b) => (a.prefix < b.prefix ? -1 : a.prefix > b.prefix ? 1 : 0));
  const nodes = new Map<string, GroupNode>(
    defs.map((g) => [g.prefix, { kind: "group", prefix: g.prefix, name: g.name[lang] ?? g.name.de ?? g.prefix, children: [], sums: zero() }]),
  );
  // Nest groups: the parent is the longest other prefix that starts this one.
  const roots: GroupNode[] = [];
  for (const g of nodes.values()) {
    const parent = longest(nodes, g.prefix, true);
    (parent ? parent.children : roots).push(g);
  }
  const rest: GroupNode = { kind: "group", prefix: "", name: lang === "en" ? "Other" : "Sonstige", children: [], sums: zero() };
  for (const a of accounts) {
    const r = byNo.get(a.number);
    const sums: Sums = r ? { opening: BigInt(r.opening), debit: BigInt(r.debit), credit: BigInt(r.credit), closing: BigInt(r.closing) } : zero();
    if (!a.active && !opts.showInactive && !r) continue;
    (longest(nodes, a.number, false) ?? rest).children.push({ kind: "account", account: a, sums });
  }
  if (rest.children.length) roots.push(rest);
  const total = (g: GroupNode): Sums => {
    for (const c of g.children) add(g.sums, c.kind === "group" ? total(c) : c.sums);
    return g.sums;
  };
  for (const g of roots) total(g);
  return prune(roots);
}

function longest(nodes: Map<string, GroupNode>, n: string, strict: boolean): GroupNode | undefined {
  for (let l = strict ? n.length - 1 : n.length; l > 0; l--) {
    const g = nodes.get(n.slice(0, l));
    if (g) return g;
  }
  return undefined;
}

/** Groups without any account are left out. */
function prune(gs: GroupNode[]): GroupNode[] {
  return gs.flatMap((g) => {
    g.children = g.children.flatMap((c): TreeNode[] => (c.kind === "group" ? prune([c]) : [c]));
    return g.children.length ? [g] : [];
  });
}
