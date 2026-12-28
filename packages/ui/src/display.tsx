import { createContext, useContext } from "react";

// App-wide display choices for every list of bookings (journal, Kontoblatt, SuSa), set in
// Einstellungen › Darstellung, per company (appearance.tsx).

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

export function loadDisplay(): DisplaySetting {
  try {
    return parseDisplay(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    return DEFAULT_DISPLAY;
  }
}

export function saveDisplay(d: DisplaySetting): void {
  localStorage.setItem(KEY, JSON.stringify(d));
}

export const DisplayContext = createContext<DisplaySetting>(DEFAULT_DISPLAY);
export const useDisplay = () => useContext(DisplayContext);
