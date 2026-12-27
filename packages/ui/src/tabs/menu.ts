// Side menu (C19): a fixed standard menu and a personal menu the user arranges.
import { isAppHref } from "./model";
// Pure: no React, no storage.

export interface MenuItem {
  id: string;
  /** Path and search; a standard screen ("/journal") or a saved view ("/accounts?account=1200"). */
  href: string;
  label: string;
}

export interface MenuState {
  mode: "standard" | "personal";
  personal: MenuItem[];
}

export const MAX_PERSONAL = 30;

export const emptyMenu = (): MenuState => ({ mode: "standard", personal: [] });

export function addItem(m: MenuState, item: MenuItem): MenuState {
  if (m.personal.length >= MAX_PERSONAL || m.personal.some((i) => i.href === item.href)) return m;
  const label = item.label.trim();
  if (!label) return m;
  return { ...m, personal: [...m.personal, { ...item, label }] };
}

export function removeItem(m: MenuState, id: string): MenuState {
  return { ...m, personal: m.personal.filter((i) => i.id !== id) };
}

/** Move an item one place up (-1) or down (+1). */
export function shiftItem(m: MenuState, id: string, by: -1 | 1): MenuState {
  const i = m.personal.findIndex((x) => x.id === id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= m.personal.length) return m;
  const personal = [...m.personal];
  [personal[i], personal[j]] = [personal[j]!, personal[i]!];
  return { ...m, personal };
}

export function renameItem(m: MenuState, id: string, label: string): MenuState {
  const v = label.trim();
  if (!v) return m;
  return { ...m, personal: m.personal.map((i) => (i.id === id ? { ...i, label: v } : i)) };
}

export function parseMenu(raw: string | null): MenuState {
  if (!raw) return emptyMenu();
  try {
    const v = JSON.parse(raw) as MenuState;
    const personal = Array.isArray(v.personal)
      ? v.personal.filter(
          (i): i is MenuItem =>
            !!i && typeof i.id === "string" && typeof i.label === "string" && isAppHref(i.href),
        )
      : [];
    return { mode: v.mode === "personal" ? "personal" : "standard", personal: personal.slice(0, MAX_PERSONAL) };
  } catch {
    return emptyMenu();
  }
}
