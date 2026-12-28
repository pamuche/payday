import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { companiesApi, type CompanyAppearance } from "./api/client";
import { useCompany } from "./company";
import { DisplayContext, loadDisplay, parseDisplay, saveDisplay, type DisplaySetting } from "./display";
import { applyLanguage, browserLanguage, saveLanguage, type Language } from "./i18n";
import { paletteById } from "./theme/palettes";
import { loadTheme, saveTheme, useApplyTheme, type ThemeSetting } from "./theme/theme";

// Colours, light/dark, booking lists and language of the company in use. Stored in its
// configuration (company.yaml: `appearance`, `locale`), so it is part of the config export. What a
// company hasn't set comes from this browser's own setting, which also applies without a company.

export type Appearance = ThemeSetting & DisplaySetting & { language: Language };

const SHOWN_KEY = "payday.appearance";

export function browserAppearance(): Appearance {
  return { ...loadTheme(), ...loadDisplay(), language: browserLanguage() };
}

/** The company's own values, the browser's where it has none. */
export function resolveAppearance(own: CompanyAppearance | undefined, browser: Appearance): Appearance {
  const { locale, ...rest } = own ?? {};
  const a = { ...browser, ...rest };
  return {
    palette: paletteById(a.palette).id,
    mode: a.mode === "light" || a.mode === "dark" ? a.mode : "system",
    ...parseDisplay(a),
    language: locale ? (locale === "en" ? "en" : "de") : browser.language,
  };
}

const toCompany = ({ language, ...a }: Appearance): CompanyAppearance => ({ ...a, locale: language === "en" ? "en" : "de-DE" });

/** What was shown last in this browser: used until the company is loaded, so nothing flashes. */
export function lastAppearance(): Appearance {
  const browser = browserAppearance();
  try {
    return resolveAppearance((JSON.parse(localStorage.getItem(SHOWN_KEY) ?? "null") ?? undefined) as CompanyAppearance | undefined, browser);
  } catch {
    return browser;
  }
}

interface AppearanceState {
  shown: Appearance;
  /** False until it is known which company's appearance would be changed. */
  ready: boolean;
  change: (patch: Partial<Appearance>) => void;
  error: Error | null;
}
const Ctx = createContext<AppearanceState | undefined>(undefined);

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const { current, loading } = useCompany();
  const qc = useQueryClient();
  const [browser, setBrowser] = useState(browserAppearance);
  const [last] = useState(lastAppearance);
  // The latest choice, shown at once and until the stored one is reloaded.
  const [pending, setPending] = useState<{ id: string; appearance: CompanyAppearance }>();
  const latest = useRef(pending);
  const own = pending && pending.id === current?.id ? pending.appearance : current?.appearance;
  const shown = useMemo(() => (current ? resolveAppearance(own, browser) : loading ? last : browser), [current, own, loading, last, browser]);
  const { rows, amounts, language } = shown;

  useApplyTheme(shown);
  useEffect(() => applyLanguage(language), [language]);
  useEffect(() => {
    if (!loading) localStorage.setItem(SHOWN_KEY, JSON.stringify(toCompany(shown)));
  }, [shown, loading]);
  const display = useMemo(() => ({ rows, amounts }), [rows, amounts]);

  const { mutate, error } = useMutation({
    scope: { id: "appearance" }, // one after the other: the last choice wins
    mutationFn: (v: { id: string; appearance: CompanyAppearance }) => companiesApi.setAppearance(v.id, v.appearance),
    onSettled: async (_r, _e, v) => {
      await qc.invalidateQueries({ queryKey: ["companies"] });
      await qc.invalidateQueries({ queryKey: ["config", v.id] });
      await qc.invalidateQueries({ queryKey: ["config-raw", v.id] });
      if (latest.current === v) setPending((latest.current = undefined));
    },
  });
  const change = (patch: Partial<Appearance>) => {
    if (current) {
      const now = latest.current?.id === current.id ? latest.current.appearance : current.appearance;
      const v = { id: current.id, appearance: toCompany({ ...resolveAppearance(now, browser), ...patch }) };
      latest.current = v;
      setPending(v);
      return mutate(v);
    }
    const next = { ...browserAppearance(), ...patch };
    saveTheme({ palette: next.palette, mode: next.mode });
    saveDisplay({ rows: next.rows, amounts: next.amounts });
    saveLanguage(next.language);
    setBrowser(next);
  };

  return (
    <Ctx.Provider value={{ shown, ready: !loading, change, error }}>
      <DisplayContext.Provider value={display}>{children}</DisplayContext.Provider>
    </Ctx.Provider>
  );
}

export function useAppearance(): AppearanceState {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAppearance outside AppearanceProvider");
  return c;
}
