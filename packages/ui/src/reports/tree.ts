import type { ChartAccountDto, TrialBalanceRowDto } from "../api/client";

// SuSa as a tree of all accounts (B2): groups from the chart's data (manifest `groups`, longest
// matching number prefix, any depth: Klasse, Gruppe, Untergruppe); a chart without groups is grouped by the first digit. Every account of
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
    const sums = sumsOf(r);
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

/** Groups without any account are left out; children in number order (subgroups and accounts mixed). */
function prune(gs: GroupNode[], sort = true): GroupNode[] {
  const key = (c: TreeNode) => (c.kind === "group" ? c.prefix : c.account.number);
  return gs.flatMap((g) => {
    g.children = g.children.flatMap((c): TreeNode[] => (c.kind === "group" ? prune([c], sort) : [c]));
    if (sort) g.children.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
    return g.children.length ? [g] : [];
  });
}

const sumsOf = (r: TrialBalanceRowDto | undefined): Sums =>
  r ? { opening: BigInt(r.opening), debit: BigInt(r.debit), credit: BigInt(r.credit), closing: BigInt(r.closing) } : zero();

const SIDES = [
  { id: "aktiva", de: "Bilanz – Aktiva", en: "Balance sheet – assets" },
  { id: "passiva", de: "Bilanz – Passiva", en: "Balance sheet – equity and liabilities" },
  { id: "guv", de: "Gewinn- und Verlustrechnung", en: "Profit and loss" },
] as const;

/**
 * The same accounts grouped like the Bilanz and GuV (HGB § 266 / § 275): side, then the
 * positions of the company's layouts in layout order (a position "aktiva.B.II" nests under
 * "aktiva.B"), then the accounts. The position is the account's own, else from the chart's
 * number ranges; accounts without one go to "Ohne Bilanz-/GuV-Position".
 */
export function positionTree(
  accounts: readonly ChartAccountDto[],
  rows: readonly TrialBalanceRowDto[],
  positions: readonly { id: string; label: Record<string, string> }[],
  lang: "de" | "en",
  opts: { showInactive?: boolean } = {},
): GroupNode[] {
  const byNo = new Map(rows.map((r) => [r.account, r]));
  const group = (prefix: string, name: string): GroupNode => ({ kind: "group", prefix, name, children: [], sums: zero() });
  const sides = new Map(SIDES.map((x) => [x.id as string, group(x.id, x[lang])]));
  const nodes = new Map<string, GroupNode>();
  for (const p of positions) {
    const node = group(p.id, p.label[lang] ?? p.label.de ?? p.id);
    nodes.set(p.id, node);
    const parts = p.id.split(".");
    let parent: GroupNode | undefined;
    for (let l = parts.length - 1; l > 1 && !parent; l--) parent = nodes.get(parts.slice(0, l).join("."));
    (parent ?? sides.get(parts[0]!) ?? sides.get("guv")!).children.push(node);
  }
  const none = group("none", lang === "en" ? "Without balance sheet / P&L position" : "Ohne Bilanz-/GuV-Position");
  for (const a of accounts) {
    const r = byNo.get(a.number);
    if (!a.active && !opts.showInactive && !r) continue;
    const at = a.position ? nodes.get(a.position) : undefined;
    (at ?? none).children.push({ kind: "account", account: a, sums: sumsOf(r) });
  }
  const roots = [...sides.values(), none];
  const total = (g: GroupNode): Sums => {
    for (const c of g.children) add(g.sums, c.kind === "group" ? total(c) : c.sums);
    return g.sums;
  };
  for (const g of roots) total(g);
  // Positions keep their legal order; only the accounts inside a position are sorted.
  const sortAccounts = (g: GroupNode) => {
    const accs = g.children.filter((c): c is AccountLeaf => c.kind === "account").sort((a, b) => (a.account.number < b.account.number ? -1 : 1));
    g.children = [...g.children.filter((c) => c.kind === "group"), ...accs];
    g.children.forEach((c) => c.kind === "group" && sortAccounts(c));
  };
  roots.forEach(sortAccounts);
  return prune(roots, false);
}
