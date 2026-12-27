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
  include: (a: ChartAccountDto, s: Sums) => boolean = (a, s) => a.active || s.debit !== 0n || s.credit !== 0n || s.opening !== 0n,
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
    const sums = sumsOf(byNo.get(a.number));
    if (!include(a, sums)) continue;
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

export interface StatementInfo {
  statement: string;
  name: string;
  title: Record<string, string> | null;
  sides: Record<string, Record<string, string>>;
}

/**
 * Accounts grouped by a report layout (Bilanz + GuV, or EÜR): one top node per side of each
 * statement (headings from the layout files, e.g. "Bilanz – Aktiva"), then the positions in
 * layout order (a position "aktiva.B.II" nests under "aktiva.B"), then the accounts. `pick`
 * gives an account's position; accounts without one (or "none") go to a last group.
 * `include` decides which accounts are shown (all of the chart, with bookings, with a balance).
 */
export function positionTree(
  accounts: readonly ChartAccountDto[],
  rows: readonly TrialBalanceRowDto[],
  statements: readonly StatementInfo[],
  positions: readonly { id: string; label: Record<string, string>; statement: string; side?: string }[],
  pick: (a: ChartAccountDto) => string | null,
  lang: "de" | "en",
  include: (a: ChartAccountDto, s: Sums) => boolean = () => true,
): GroupNode[] {
  const byNo = new Map(rows.map((r) => [r.account, r]));
  const label = (l: Record<string, string> | null | undefined, fallback: string) => l?.[lang] ?? l?.de ?? fallback;
  const group = (prefix: string, name: string): GroupNode => ({ kind: "group", prefix, name, children: [], sums: zero() });
  const roots: GroupNode[] = [];
  const top = new Map<string, GroupNode>();
  for (const st of statements) {
    const sides = Object.entries(st.sides);
    if (sides.length)
      for (const [side, l] of sides) {
        const g = group(side, label(l, side));
        top.set(`${st.statement}/${side}`, g);
        roots.push(g);
      }
    else {
      const g = group(st.statement, label(st.title, st.name));
      top.set(`${st.statement}/`, g);
      roots.push(g);
    }
  }
  const nodes = new Map<string, GroupNode>();
  for (const p of positions) {
    const root = top.get(`${p.statement}/${p.side ?? ""}`) ?? top.get(`${p.statement}/`);
    if (!root) continue;
    const node = group(p.id, label(p.label, p.id));
    nodes.set(p.id, node);
    const parts = p.id.split(".");
    let parent: GroupNode | undefined;
    for (let l = parts.length - 1; l > 1 && !parent; l--) parent = nodes.get(parts.slice(0, l).join("."));
    (parent ?? root).children.push(node);
  }
  const none = group("none", lang === "en" ? "Without a position" : "Ohne Zuordnung");
  for (const a of accounts) {
    const sums = sumsOf(byNo.get(a.number));
    if (!include(a, sums)) continue;
    const id = pick(a);
    ((id ? nodes.get(id) : undefined) ?? none).children.push({ kind: "account", account: a, sums });
  }
  roots.push(none);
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
