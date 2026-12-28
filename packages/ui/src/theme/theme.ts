import { markVars } from "./marks";
import { useEffect } from "react";
import { DEFAULT_PALETTE, PALETTES, cssVars, paletteById, type Mode } from "./palettes";

// Theme: palette + light/dark/system. Each company has its own (appearance.tsx); the one stored in
// the browser is used for a company without one, and without a company.

export type ModeSetting = Mode | "system";
export interface ThemeSetting {
  palette: string;
  mode: ModeSetting;
}

const KEY = "payday.theme";

export function loadTheme(): ThemeSetting {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<ThemeSetting> | null;
    // Older versions stored only the dark switch.
    const legacyDark = localStorage.getItem("payday.dark");
    const mode =
      raw?.mode === "light" || raw?.mode === "dark" || raw?.mode === "system"
        ? raw.mode
        : legacyDark === "1" ? "dark" : legacyDark === "0" ? "light" : "system";
    return { palette: paletteById(raw?.palette).id, mode };
  } catch {
    return { palette: DEFAULT_PALETTE, mode: "system" };
  }
}

export function resolveMode(mode: ModeSetting): Mode {
  if (mode !== "system") return mode;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** Put the palette's variables on <html> and toggle the dark class. */
export function applyTheme(t: ThemeSetting): void {
  const root = document.documentElement;
  const mode = resolveMode(t.mode);
  for (const [k, v] of Object.entries({ ...cssVars(paletteById(t.palette), mode), ...markVars(mode) })) root.style.setProperty(k, v);
  root.classList.toggle("dark", mode === "dark");
  root.dataset.palette = t.palette;
  root.style.colorScheme = mode;
}

export function saveTheme(t: ThemeSetting): void {
  localStorage.setItem(KEY, JSON.stringify(t));
}

/** Applies the theme and follows the system when it is set to "system". */
export function useApplyTheme({ palette, mode }: ThemeSetting): void {
  useEffect(() => {
    applyTheme({ palette, mode });
    if (mode !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => applyTheme({ palette, mode });
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [palette, mode]);
}

export { PALETTES };
