// Adjustable list columns (C16): which columns are shown, in which order, how wide,
// the sort, and named views. Pure functions over a plain object; the list screens keep
// the state in the browser (per list) until logins arrive (M6), then in the user settings.

export interface ColumnDef {
  id: string;
  /** Shown when the list is used for the first time or after "Spalten zurücksetzen". */
  defaultVisible: boolean;
  /** Default width in px. */
  width: number;
}

export interface Layout {
  /** All known columns in display order; hidden ones keep their place. */
  order: string[];
  hidden: string[];
  widths: Record<string, number>;
  sort?: { id: string; dir: "asc" | "desc" } | undefined;
}

export interface LayoutStore {
  current: Layout;
  views: Record<string, Layout>;
}

export const MIN_WIDTH = 48;
export const MAX_WIDTH = 800;

export function defaultLayout(cols: ColumnDef[]): Layout {
  return {
    order: cols.map((c) => c.id),
    hidden: cols.filter((c) => !c.defaultVisible).map((c) => c.id),
    widths: {},
  };
}

/**
 * Makes a stored layout fit the current column list: unknown ids are dropped (a column was
 * removed), new columns are appended in their default visibility, bad widths are dropped.
 */
export function normalize(layout: Partial<Layout> | undefined, cols: ColumnDef[]): Layout {
  const known = new Map(cols.map((c) => [c.id, c]));
  const base = defaultLayout(cols);
  if (!layout || !Array.isArray(layout.order)) return base;
  const order = [...new Set(layout.order.filter((id) => known.has(id)))];
  const added = cols.filter((c) => !order.includes(c.id));
  order.push(...added.map((c) => c.id));
  const hidden = new Set((Array.isArray(layout.hidden) ? layout.hidden : []).filter((id) => known.has(id)));
  for (const c of added) if (!c.defaultVisible) hidden.add(c.id);
  const widths: Record<string, number> = {};
  for (const [id, w] of Object.entries(layout.widths ?? {}))
    if (known.has(id) && typeof w === "number" && Number.isFinite(w)) widths[id] = clampWidth(w);
  const sort = layout.sort && known.has(layout.sort.id) && (layout.sort.dir === "asc" || layout.sort.dir === "desc") ? layout.sort : undefined;
  const out: Layout = { order, hidden: order.filter((id) => hidden.has(id)), widths };
  if (sort) out.sort = { id: sort.id, dir: sort.dir };
  // never hide everything
  if (out.hidden.length === order.length) out.hidden = out.hidden.slice(1);
  return out;
}

export function visibleColumns(layout: Layout): string[] {
  const hidden = new Set(layout.hidden);
  return layout.order.filter((id) => !hidden.has(id));
}

export function setVisible(layout: Layout, id: string, visible: boolean): Layout {
  if (!layout.order.includes(id)) return layout;
  const hidden = new Set(layout.hidden);
  if (visible) hidden.delete(id);
  else {
    if (visibleColumns(layout).length <= 1 && !hidden.has(id)) return layout; // keep one column
    hidden.add(id);
  }
  return { ...layout, hidden: layout.order.filter((c) => hidden.has(c)) };
}

/** Moves column `id` to the place of `before` (or to the end when `before` is undefined). */
export function moveColumn(layout: Layout, id: string, before: string | undefined): Layout {
  if (!layout.order.includes(id) || id === before) return layout;
  const rest = layout.order.filter((c) => c !== id);
  const at = before === undefined ? rest.length : rest.indexOf(before);
  if (at < 0) return layout;
  rest.splice(at, 0, id);
  return { ...layout, order: rest };
}

/** Moves a column one step among the visible columns (keyboard reordering). */
export function stepColumn(layout: Layout, id: string, delta: -1 | 1): Layout {
  const vis = visibleColumns(layout);
  const i = vis.indexOf(id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= vis.length) return layout;
  const other = vis[j]!;
  if (delta < 0) return moveColumn(layout, id, other);
  // move after `other`: before the column that follows it in the full order
  const k = layout.order.indexOf(other);
  return moveColumn(layout, id, layout.order[k + 1]);
}

export function clampWidth(w: number): number {
  return Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, w)));
}

export function setWidth(layout: Layout, id: string, width: number): Layout {
  return { ...layout, widths: { ...layout.widths, [id]: clampWidth(width) } };
}

/** Header click: ascending → descending → unsorted. */
export function toggleSort(layout: Layout, id: string): Layout {
  const s = layout.sort;
  if (!s || s.id !== id) return { ...layout, sort: { id, dir: "asc" } };
  if (s.dir === "asc") return { ...layout, sort: { id, dir: "desc" } };
  const rest = { ...layout };
  delete rest.sort;
  return rest;
}

export function sortRows<R>(rows: R[], layout: Layout, value: (row: R, id: string) => string | number | bigint | undefined): R[] {
  const s = layout.sort;
  if (!s) return rows;
  const f = s.dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = value(a, s.id);
    const y = value(b, s.id);
    if (x === y) return 0;
    if (x === undefined) return 1; // empty values last in both directions
    if (y === undefined) return -1;
    if (typeof x === "string" && typeof y === "string") return f * x.localeCompare(y, "de");
    return f * (x < y ? -1 : 1);
  });
}

// ------------------------------------------------------------------ store with named views

export function saveView(store: LayoutStore, name: string): LayoutStore {
  const n = name.trim();
  if (!n) return store;
  return { ...store, views: { ...store.views, [n]: store.current } };
}

export function applyView(store: LayoutStore, name: string, cols: ColumnDef[]): LayoutStore {
  const v = store.views[name];
  return v ? { ...store, current: normalize(v, cols) } : store;
}

export function deleteView(store: LayoutStore, name: string): LayoutStore {
  const views = { ...store.views };
  delete views[name];
  return { ...store, views };
}

export function loadStore(raw: string | null, cols: ColumnDef[]): LayoutStore {
  try {
    const j = raw ? (JSON.parse(raw) as Partial<LayoutStore>) : {};
    const views: Record<string, Layout> = {};
    for (const [k, v] of Object.entries(j.views ?? {})) views[k] = normalize(v, cols);
    return { current: normalize(j.current, cols), views };
  } catch {
    return { current: defaultLayout(cols), views: {} };
  }
}
