import type { Mode } from "./palettes";
import type { CSSProperties } from "react";

// Account colours (B2): a user marks accounts with one of these colours; SuSa, Kontoblatt and
// journal rows show a stripe ("strong") and a light tint ("soft") of it. The same set in every
// palette; light and dark values so text stays readable (test/theme.test.ts).
// The names are stored on the account (core ACCOUNT_COLORS); the values live only here.

export const MARKS = {
  red: { light: { soft: "#FBE4E1", strong: "#C0392B" }, dark: { soft: "#4A2320", strong: "#F08A7E" } },
  orange: { light: { soft: "#FDEBD8", strong: "#D9731A" }, dark: { soft: "#4A3018", strong: "#F4A85E" } },
  yellow: { light: { soft: "#FBF3CC", strong: "#B8920A" }, dark: { soft: "#433A14", strong: "#E8CB55" } },
  green: { light: { soft: "#E2F2DF", strong: "#3E8E41" }, dark: { soft: "#203A22", strong: "#86C98A" } },
  teal: { light: { soft: "#DDF1EF", strong: "#1F8A80" }, dark: { soft: "#183936", strong: "#6FCFC4" } },
  blue: { light: { soft: "#E0EBFA", strong: "#2F6FC2" }, dark: { soft: "#1C2C45", strong: "#8AB4F0" } },
  violet: { light: { soft: "#ECE4F8", strong: "#7A4FC0" }, dark: { soft: "#30244A", strong: "#B9A0EC" } },
  grey: { light: { soft: "#ECEAE6", strong: "#77716A" }, dark: { soft: "#33312E", strong: "#B3ADA5" } },
} as const;

export type MarkName = keyof typeof MARKS;
export const MARK_NAMES = Object.keys(MARKS) as MarkName[];

export function markVars(mode: Mode): Record<string, string> {
  const out: Record<string, string> = {};
  for (const n of MARK_NAMES) {
    out[`--pd-mark-${n}-soft`] = MARKS[n][mode].soft;
    out[`--pd-mark-${n}-strong`] = MARKS[n][mode].strong;
  }
  return out;
}

/** Inline style of a coloured row: tint and a left stripe. Nothing for no or unknown colours. */
export function markStyle(color: string | null | undefined): CSSProperties | undefined {
  if (!color || !(color in MARKS)) return undefined;
  return { backgroundColor: `var(--pd-mark-${color}-soft)`, boxShadow: `inset 3px 0 0 var(--pd-mark-${color}-strong)` };
}
