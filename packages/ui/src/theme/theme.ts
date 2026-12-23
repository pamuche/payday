import { markVars } from "./marks";
import { createContext, useContext, useEffect, useState } from "react";
import { DEFAULT_PALETTE, PALETTES, cssVars, paletteById, type Mode } from "./palettes";

// The user's theme choice: palette + light/dark/system. Stored in the browser until
// user settings are stored on the server (logins, M6).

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

export function useTheme(): [ThemeSetting, (t: ThemeSetting) => void] {
  const [theme, setTheme] = useState(loadTheme);
  useEffect(() => {
    applyTheme(theme);
    localStorage.setItem(KEY, JSON.stringify(theme));
    localStorage.setItem("payday.dark", resolveMode(theme.mode) === "dark" ? "1" : "0");
    if (theme.mode !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => applyTheme(theme);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [theme]);
  return [theme, setTheme];
}

export { PALETTES };

export const ThemeContext = createContext<[ThemeSetting, (t: ThemeSetting) => void] | undefined>(undefined);

/** The current theme setting and its setter (provided by App). */
export function useThemeSetting(): [ThemeSetting, (t: ThemeSetting) => void] {
  const c = useContext(ThemeContext);
  if (!c) throw new Error("useThemeSetting outside ThemeContext");
  return c;
}
