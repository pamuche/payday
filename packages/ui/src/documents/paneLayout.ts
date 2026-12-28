// The panes of the document screen: order, width and which are shown. Kept in the browser
// (like the column layouts) until user settings arrive (M6).

export const PANES = ["tree", "preview", "details"] as const;
export type PaneId = (typeof PANES)[number];

export interface PaneLayout {
  order: PaneId[];
  hidden: PaneId[];
  /** Shares of the width. */
  sizes: Record<PaneId, number>;
}

export const MIN_SIZE = 15;
export const DEFAULT_PANES: PaneLayout = { order: [...PANES], hidden: [], sizes: { tree: 30, preview: 40, details: 30 } };

/** A stored layout; whatever doesn't fit falls back to the default. */
export function parsePanes(json: string | null): PaneLayout {
  let v: Partial<PaneLayout> | null = null;
  try {
    v = JSON.parse(json ?? "null") as Partial<PaneLayout> | null;
  } catch {
    // damaged: default
  }
  const known = (x: unknown): PaneId[] => (Array.isArray(x) ? PANES.filter((p) => x.includes(p)).sort((a, b) => x.indexOf(a) - x.indexOf(b)) : []);
  const order = known(v?.order);
  const hidden = known(v?.hidden);
  const size = (p: PaneId) => {
    const n: unknown = v?.sizes?.[p];
    return typeof n === "number" && n >= MIN_SIZE && n <= 100 ? n : DEFAULT_PANES.sizes[p];
  };
  return {
    order: [...order, ...PANES.filter((p) => !order.includes(p))],
    hidden: hidden.length < PANES.length ? hidden : [],
    sizes: { tree: size("tree"), preview: size("preview"), details: size("details") },
  };
}

export const shownPanes = (l: PaneLayout): PaneId[] => l.order.filter((p) => !l.hidden.includes(p));

/** Shows or hides a pane; the last one stays. */
export function togglePane(l: PaneLayout, id: PaneId): PaneLayout {
  if (l.hidden.includes(id)) return { ...l, hidden: l.hidden.filter((p) => p !== id) };
  return shownPanes(l).length > 1 ? { ...l, hidden: [...l.hidden, id] } : l;
}

/** Puts a pane at the place of another one. */
export function movePane(l: PaneLayout, id: PaneId, target: PaneId): PaneLayout {
  const order = l.order.filter((p) => p !== id);
  if (id !== target) order.splice(l.order.indexOf(target), 0, id);
  return id === target ? l : { ...l, order };
}

/** One step to the left or right among the shown panes. */
export function stepPane(l: PaneLayout, id: PaneId, delta: -1 | 1): PaneLayout {
  const shown = shownPanes(l);
  const target = shown[shown.indexOf(id) + delta];
  return target ? movePane(l, id, target) : l;
}

/** Moves the border between two neighbours; `delta` is a part of the whole width (0 to 1). */
export function resizePanes(l: PaneLayout, left: PaneId, right: PaneId, delta: number): PaneLayout {
  const total = shownPanes(l).reduce((s, p) => s + l.sizes[p], 0);
  const both = l.sizes[left] + l.sizes[right];
  const size = Math.min(both - MIN_SIZE, Math.max(MIN_SIZE, l.sizes[left] + delta * total));
  return { ...l, sizes: { ...l.sizes, [left]: size, [right]: both - size } };
}
