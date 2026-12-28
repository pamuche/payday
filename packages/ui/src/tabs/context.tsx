import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useCompany } from "../company";
import { newEntryId } from "../booking/format";
import * as M from "./model";
import { parseMenu, type MenuState } from "./menu";

// Work-area tabs and the personal menu (C19). Tabs are kept per company (account numbers
// differ between companies), the menu once per browser; both in localStorage until logins (M6).

interface TabsCtx {
  set: M.TabSet;
  open: (href: string, background?: boolean) => void;
  /** Switch to another company and show `href` there in a new tab. */
  openIn: (companyId: string, href: string) => void;
  close: (id: string) => void;
  duplicate: (id: string) => void;
  activate: (id: string) => void;
  rename: (id: string, title: string) => void;
  move: (id: string, to: number) => void;
  setTabState: (key: string, value: unknown) => void;
  menu: MenuState;
  setMenu: (f: (m: MenuState) => MenuState) => void;
}

const Ctx = createContext<TabsCtx | undefined>(undefined);
const tabsKey = (companyId: string) => `payday.tabs.${companyId}`;
const MENU_KEY = "payday.menu";

/** Navigate to an app href ("/accounts?account=1200"); search values stay plain strings. */
export function useGo() {
  const navigate = useNavigate();
  return useCallback(
    (href: string, replace = false) => {
      const [to, q] = href.split("?");
      void navigate({ to: to ?? "/", search: Object.fromEntries(new URLSearchParams(q ?? "")) as never, replace });
    },
    [navigate],
  );
}

export function TabsProvider({ children }: { children: ReactNode }) {
  const { current, select } = useCompany();
  const companyId = current?.id ?? "none";
  const href = useRouterState({ select: (s) => s.location.href });
  const go = useGo();
  const [menu, setMenu] = useMenuState();
  const [sets, setSets] = useState<Record<string, M.TabSet>>({});
  const set = sets[companyId] ?? M.parseTabs(localStorage.getItem(tabsKey(companyId))) ?? M.initialTabs(href, newEntryId());
  const setRef = useRef(set);
  setRef.current = set;

  const update = useCallback(
    (f: (s: M.TabSet) => M.TabSet) => {
      const next = f(setRef.current);
      if (next === setRef.current) return next;
      setRef.current = next;
      localStorage.setItem(tabsKey(companyId), JSON.stringify(next));
      setSets((o) => ({ ...o, [companyId]: next }));
      return next;
    },
    [companyId],
  );

  // First load: the URL wins (bookmark, reload). Company switch: show that company's active tab.
  const prevCompany = useRef<string | undefined>(undefined);
  useEffect(() => {
    const prev = prevCompany.current;
    prevCompany.current = companyId;
    if (prev === undefined || prev === "none") {
      update((s) => M.setHref(s, href));
      return;
    }
    if (prev !== companyId) {
      const tab = set.tabs.find((t) => t.id === set.active);
      if (tab && tab.href !== href) go(tab.href, true);
    }
  }, [companyId]);

  // Navigation inside the active tab moves that tab.
  useEffect(() => {
    if (prevCompany.current === companyId) update((s) => M.setHref(s, href));
  }, [href, companyId, update]);

  const value: TabsCtx = {
    set,
    open: (h, background = false) => {
      const next = update((s) => M.openTab(s, h, newEntryId(), background));
      if (!background && next.active !== set.active) go(h);
    },
    openIn: (id, h) => {
      const stored = sets[id] ?? M.parseTabs(localStorage.getItem(tabsKey(id)));
      const next = stored ? M.showTab(stored, h, newEntryId()) : M.initialTabs(h, newEntryId());
      localStorage.setItem(tabsKey(id), JSON.stringify(next));
      setSets((o) => ({ ...o, [id]: next }));
      select(id); // the switch below then goes to that company's active tab
    },
    duplicate: (id) => void update((s) => M.duplicateTab(s, id, newEntryId())),
    close: (id) => {
      const next = update((s) => M.closeTab(s, id));
      const tab = next.tabs.find((t) => t.id === next.active);
      if (tab && tab.href !== href) go(tab.href);
    },
    activate: (id) => {
      const next = update((s) => M.activate(s, id));
      const tab = next.tabs.find((t) => t.id === id);
      if (tab && tab.href !== href) go(tab.href);
    },
    rename: (id, title) => void update((s) => M.rename(s, id, title)),
    move: (id, to) => void update((s) => M.moveTab(s, id, to)),
    setTabState: (key, v) => void update((s) => M.setState(s, s.active, key, v)),
    menu,
    setMenu,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

let menuCache: MenuState | undefined;
const menuListeners = new Set<() => void>();
function useMenuState(): [MenuState, (f: (m: MenuState) => MenuState) => void] {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    menuListeners.add(l);
    return () => void menuListeners.delete(l);
  }, []);
  menuCache ??= parseMenu(localStorage.getItem(MENU_KEY));
  const setMenu = useCallback((f: (m: MenuState) => MenuState) => {
    menuCache = f(menuCache ?? parseMenu(localStorage.getItem(MENU_KEY)));
    localStorage.setItem(MENU_KEY, JSON.stringify(menuCache));
    menuListeners.forEach((l) => l());
  }, []);
  return [menuCache, setMenu];
}

export function useTabs(): TabsCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useTabs outside TabsProvider");
  return c;
}

/**
 * Like useState, but kept per work-area tab and restored after a reload: two journal tabs
 * keep their own filters. The value must be JSON-serialisable.
 */
export function useTabState<T>(key: string, initial: T): [T, (v: T | ((prev: T) => T)) => void] {
  const { set, setTabState } = useTabs();
  const tab = set.tabs.find((t) => t.id === set.active);
  const value = (tab?.state && key in tab.state ? tab.state[key] : initial) as T;
  const ref = useRef(value);
  ref.current = value;
  const setter = useCallback(
    (v: T | ((prev: T) => T)) => {
      const next = typeof v === "function" ? (v as (p: T) => T)(ref.current) : v;
      ref.current = next;
      setTabState(key, next);
    },
    [key, setTabState],
  );
  return [value, setter];
}
