// Work-area tabs (C19), pure: no React, no storage. A tab is a place in the app (its URL)
// plus the state its screen keeps outside the URL (filters), so that e.g. three
// Kontoblätter for different accounts can sit side by side.

export interface Tab {
  id: string;
  /** Path and search, e.g. "/accounts?account=1200&from=2026-01-01&to=2026-12-31". */
  href: string;
  /** Name given by the user; otherwise the title comes from the screen. */
  title?: string | undefined;
  /** Screen state kept per tab (e.g. journal filters), JSON-serialisable. */
  state?: Record<string, unknown> | undefined;
}

export interface TabSet {
  tabs: Tab[];
  active: string;
}

export const MAX_TABS = 20;

export function initialTabs(href: string, id: string): TabSet {
  return { tabs: [{ id, href }], active: id };
}

/** Open `href` in a new tab after the active one and make it active (unless `background`). */
export function openTab(s: TabSet, href: string, id: string, background = false): TabSet {
  if (s.tabs.length >= MAX_TABS) return s;
  const i = s.tabs.findIndex((t) => t.id === s.active);
  const tabs = [...s.tabs];
  tabs.splice(i + 1, 0, { id, href });
  return { tabs, active: background ? s.active : id };
}

/** Show `href`: the tab that already shows this screen, else a new one, else (no room) the active tab. */
export function showTab(s: TabSet, href: string, id: string): TabSet {
  const path = (h: string) => h.split("?")[0];
  const there = s.tabs.find((t) => t.href === href) ?? s.tabs.find((t) => path(t.href) === path(href));
  if (there) return setHref({ ...s, active: there.id }, href);
  return s.tabs.length >= MAX_TABS ? setHref(s, href) : openTab(s, href, id);
}

/** A copy of tab `id` (same view and settings) right after it, active. */
export function duplicateTab(s: TabSet, id: string, newId: string): TabSet {
  const i = s.tabs.findIndex((t) => t.id === id);
  if (i < 0 || s.tabs.length >= MAX_TABS) return s;
  const src = s.tabs[i]!;
  const copy: Tab = { id: newId, href: src.href, ...(src.title ? { title: src.title } : {}), ...(src.state ? { state: structuredClone(src.state) } : {}) };
  const tabs = [...s.tabs];
  tabs.splice(i + 1, 0, copy);
  return { tabs, active: newId };
}

/** Close a tab; the neighbour to the right (or left) becomes active. The last tab stays. */
export function closeTab(s: TabSet, id: string): TabSet {
  if (s.tabs.length <= 1) return s;
  const i = s.tabs.findIndex((t) => t.id === id);
  if (i < 0) return s;
  const tabs = s.tabs.filter((t) => t.id !== id);
  const active = s.active === id ? tabs[Math.min(i, tabs.length - 1)]!.id : s.active;
  return { tabs, active };
}

export function activate(s: TabSet, id: string): TabSet {
  return s.tabs.some((t) => t.id === id) ? { ...s, active: id } : s;
}

/** The active tab follows navigation inside it. */
export function setHref(s: TabSet, href: string): TabSet {
  return { ...s, tabs: s.tabs.map((t) => (t.id === s.active && t.href !== href ? { ...t, href } : t)) };
}

export function rename(s: TabSet, id: string, title: string): TabSet {
  const v = title.trim();
  return { ...s, tabs: s.tabs.map((t) => (t.id === id ? { ...t, title: v || undefined } : t)) };
}

/** Move tab `id` to position `to` (0-based, clamped). */
export function moveTab(s: TabSet, id: string, to: number): TabSet {
  const i = s.tabs.findIndex((t) => t.id === id);
  if (i < 0) return s;
  const tabs = [...s.tabs];
  const [t] = tabs.splice(i, 1);
  tabs.splice(Math.max(0, Math.min(to, tabs.length)), 0, t!);
  return { ...s, tabs };
}

export function setState(s: TabSet, id: string, key: string, value: unknown): TabSet {
  return { ...s, tabs: s.tabs.map((t) => (t.id === id ? { ...t, state: { ...t.state, [key]: value } } : t)) };
}

/** Read stored tabs; anything malformed gives `undefined` (start fresh). */
export function parseTabs(raw: string | null): TabSet | undefined {
  if (!raw) return undefined;
  try {
    const v = JSON.parse(raw) as TabSet;
    if (!Array.isArray(v.tabs) || !v.tabs.length) return undefined;
    const tabs = v.tabs.filter(
      (t): t is Tab => !!t && typeof t.id === "string" && isAppHref(t.href),
    );
    if (!tabs.length) return undefined;
    return { tabs: tabs.slice(0, MAX_TABS), active: tabs.some((t) => t.id === v.active) ? v.active : tabs[0]!.id };
  } catch {
    return undefined;
  }
}

/** Default title from the URL: the screen name, plus the account for a Kontoblatt. */
export function hrefTitle(href: string, screen: (path: string) => string, accountLabel: (no: string) => string): string {
  const [path, query] = href.split("?");
  const account = new URLSearchParams(query ?? "").get("account");
  if (path === "/accounts" && account) return accountLabel(account);
  return screen(path ?? "/");
}

/** Only paths inside the app: "/…", never "//host" or "https://…". */
export const isAppHref = (h: unknown): h is string => typeof h === "string" && h.startsWith("/") && !h.startsWith("//");
