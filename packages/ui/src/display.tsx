import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

// App-wide display choices for every list of bookings (journal, Kontoblatt, SuSa), set in
// Einstellungen › Darstellung. Stored in the browser until user settings move to the server (M6).

export interface DisplaySetting {
  /** One line per booking, or a second line with more information. */
  rows: "one" | "two";
  /** Soll and Haben in two columns (balances with S/H), or one amount column with + (Soll) and − (Haben). */
  amounts: "columns" | "signed";
}

const KEY = "payday.display";
export const DEFAULT_DISPLAY: DisplaySetting = { rows: "one", amounts: "columns" };

export function parseDisplay(raw: unknown): DisplaySetting {
  const r = (raw ?? {}) as Partial<DisplaySetting>;
  return {
    rows: r.rows === "two" ? "two" : "one",
    amounts: r.amounts === "signed" ? "signed" : "columns",
  };
}

function load(): DisplaySetting {
  try {
    return parseDisplay(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    return DEFAULT_DISPLAY;
  }
}

const Ctx = createContext<[DisplaySetting, (d: DisplaySetting) => void]>([DEFAULT_DISPLAY, () => undefined]);

export function DisplayProvider({ children }: { children: ReactNode }) {
  const [d, setD] = useState(load);
  useEffect(() => localStorage.setItem(KEY, JSON.stringify(d)), [d]);
  return <Ctx.Provider value={[d, setD]}>{children}</Ctx.Provider>;
}

export const useDisplay = () => useContext(Ctx);
