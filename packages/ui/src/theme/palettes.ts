// Colour palettes of the PayDay theme ("Warm + Dicht": dense layout, sharp corners).
// Screens use only the token names (bg-surface, text-muted, bg-accent …), never raw colours,
// so a palette is just another set of values for the same tokens (lint rule in eslint.config.js).
// Every palette has a light and a dark variant; test/theme.test.ts checks the contrast of each.

export const TOKENS = [
  "bg", // page ground
  "surface", // panels, dialogs, tables
  "subtle", // previews, zebra rows, hover
  "border",
  "border-strong", // input borders
  "text",
  "muted", // secondary text, table headers
  "accent", // primary buttons, focus, links
  "accent-hover",
  "accent-soft", // selected rows, badges
  "on-accent", // text on accent
  "accent-2", // second accent (charts, highlights)
  "nav", // side menu ground
  "nav-text",
  "nav-muted",
  "nav-active", // active menu item ground
  "on-nav-active",
  "danger",
  "danger-soft",
  "success",
] as const;

export type Token = (typeof TOKENS)[number];
export type Tokens = Record<Token, string>;
export type Mode = "light" | "dark";

export interface Palette {
  id: string;
  name: { de: string; en: string };
  light: Tokens;
  dark: Tokens;
}

export const PALETTES: readonly Palette[] = [
  {
    id: "warm",
    name: { de: "Warm", en: "Warm" },
    light: {
      bg: "#FBF7F0", surface: "#FFFDF9", subtle: "#F5EEE3", border: "#EADFCF", "border-strong": "#CDBBA2",
      text: "#2B2118", muted: "#6E5E4C", accent: "#1F6F5C", "accent-hover": "#14503F", "accent-soft": "#E3F1EC",
      "on-accent": "#FFFFFF", "accent-2": "#B35F17", nav: "#2A211A", "nav-text": "#EADFCF", "nav-muted": "#B8A690",
      "nav-active": "#1F6F5C", "on-nav-active": "#FFFFFF", danger: "#B42318", "danger-soft": "#FDECEA", success: "#1F6F5C",
    },
    dark: {
      bg: "#1C1712", surface: "#262019", subtle: "#2F281F", border: "#3D342A", "border-strong": "#5A4D3E",
      text: "#F3EADC", muted: "#BFAE98", accent: "#5CC0A4", "accent-hover": "#7FD3BB", "accent-soft": "#1E3A32",
      "on-accent": "#10201B", "accent-2": "#E89A4F", nav: "#15110D", "nav-text": "#EADFCF", "nav-muted": "#A8977F",
      "nav-active": "#2E5C4F", "on-nav-active": "#FFFFFF", danger: "#F97066", "danger-soft": "#3D1D19", success: "#5CC0A4",
    },
  },
  {
    id: "klar",
    name: { de: "Klar", en: "Clear" },
    light: {
      bg: "#F6F7F9", surface: "#FFFFFF", subtle: "#F1F3F6", border: "#E2E6EC", "border-strong": "#C3CAD4",
      text: "#111827", muted: "#556070", accent: "#4F46E5", "accent-hover": "#3F37C9", "accent-soft": "#EEF0FF",
      "on-accent": "#FFFFFF", "accent-2": "#0E7490", nav: "#FFFFFF", "nav-text": "#1F2937", "nav-muted": "#5B6472",
      "nav-active": "#EEF0FF", "on-nav-active": "#3730A3", danger: "#B42318", "danger-soft": "#FDECEA", success: "#15803D",
    },
    dark: {
      bg: "#0F1117", surface: "#171A22", subtle: "#1E222C", border: "#2A2F3A", "border-strong": "#434A57",
      text: "#E8EBF0", muted: "#A3ABB8", accent: "#8B85FF", "accent-hover": "#A6A1FF", "accent-soft": "#24234A",
      "on-accent": "#0F1117", "accent-2": "#38BDF8", nav: "#12141B", "nav-text": "#E8EBF0", "nav-muted": "#9AA2AF",
      "nav-active": "#24234A", "on-nav-active": "#FFFFFF", danger: "#F97066", "danger-soft": "#3A1A1A", success: "#4ADE80",
    },
  },
  {
    id: "salbei",
    name: { de: "Salbei", en: "Sage" },
    light: {
      bg: "#F4F6F2", surface: "#FCFDFB", subtle: "#ECF0E8", border: "#DCE3D5", "border-strong": "#B9C4AE",
      text: "#1E2A1F", muted: "#566352", accent: "#4A6B3A", "accent-hover": "#38522B", "accent-soft": "#E5EEDD",
      "on-accent": "#FFFFFF", "accent-2": "#8A5A1F", nav: "#253023", "nav-text": "#E4EBDD", "nav-muted": "#A9B6A0",
      "nav-active": "#4A6B3A", "on-nav-active": "#FFFFFF", danger: "#B42318", "danger-soft": "#FDECEA", success: "#4A6B3A",
    },
    dark: {
      bg: "#151A14", surface: "#1D241B", subtle: "#252E22", border: "#323D2E", "border-strong": "#4C5B46",
      text: "#E6EDE0", muted: "#AAB8A2", accent: "#9CC488", "accent-hover": "#B5D6A5", "accent-soft": "#2A3A24",
      "on-accent": "#162012", "accent-2": "#E0A458", nav: "#10140F", "nav-text": "#E4EBDD", "nav-muted": "#98A690",
      "nav-active": "#3A5230", "on-nav-active": "#FFFFFF", danger: "#F97066", "danger-soft": "#3A1D19", success: "#9CC488",
    },
  },
  {
    id: "ozean",
    name: { de: "Ozean", en: "Ocean" },
    light: {
      bg: "#F3F6F8", surface: "#FCFDFE", subtle: "#EAF0F4", border: "#D6E0E7", "border-strong": "#AFC0CC",
      text: "#0E2233", muted: "#4C6172", accent: "#0B6E8A", "accent-hover": "#08566C", "accent-soft": "#E0F0F5",
      "on-accent": "#FFFFFF", "accent-2": "#B4531F", nav: "#0E2233", "nav-text": "#DCE8F0", "nav-muted": "#9DB3C3",
      "nav-active": "#0B6E8A", "on-nav-active": "#FFFFFF", danger: "#B42318", "danger-soft": "#FDECEA", success: "#0F7B5A",
    },
    dark: {
      bg: "#0B141C", surface: "#111D27", subtle: "#172633", border: "#223444", "border-strong": "#3A5164",
      text: "#E2ECF3", muted: "#9DB2C2", accent: "#4CC3E0", "accent-hover": "#79D4EA", "accent-soft": "#123446",
      "on-accent": "#06202A", "accent-2": "#F08A4B", nav: "#08111A", "nav-text": "#DCE8F0", "nav-muted": "#8EA5B6",
      "nav-active": "#14506A", "on-nav-active": "#FFFFFF", danger: "#F97066", "danger-soft": "#3A1A1A", success: "#4ADE9B",
    },
  },
  {
    id: "bordeaux",
    name: { de: "Bordeaux", en: "Bordeaux" },
    light: {
      bg: "#F9F5F3", surface: "#FFFCFB", subtle: "#F3EBE7", border: "#E7D9D2", "border-strong": "#C9B1A6",
      text: "#2A1A1C", muted: "#6B5458", accent: "#8C2F45", "accent-hover": "#6E2436", "accent-soft": "#F5E4E8",
      "on-accent": "#FFFFFF", "accent-2": "#5F6B2A", nav: "#2E1A1F", "nav-text": "#F0E2E2", "nav-muted": "#C0A6AA",
      "nav-active": "#8C2F45", "on-nav-active": "#FFFFFF", danger: "#B42318", "danger-soft": "#FDECEA", success: "#2F7A4F",
    },
    dark: {
      bg: "#1A1213", surface: "#24191B", subtle: "#2E2124", border: "#3E2D31", "border-strong": "#5C454A",
      text: "#F4E8E9", muted: "#C4ACB0", accent: "#E8839B", "accent-hover": "#F0A3B5", "accent-soft": "#45232C",
      "on-accent": "#2A1015", "accent-2": "#C2CE7A", nav: "#140D0E", "nav-text": "#F0E2E2", "nav-muted": "#AD9599",
      "nav-active": "#6B2637", "on-nav-active": "#FFFFFF", danger: "#FF8A80", "danger-soft": "#3F1C1A", success: "#6FD39A",
    },
  },
];

export const DEFAULT_PALETTE = "warm";

export function paletteById(id: string | null | undefined): Palette {
  return PALETTES.find((p) => p.id === id) ?? PALETTES.find((p) => p.id === DEFAULT_PALETTE)!;
}

/** CSS custom properties for one palette and mode, e.g. { "--pd-bg": "#FBF7F0", … }. */
export function cssVars(p: Palette, mode: Mode): Record<string, string> {
  const t = p[mode];
  return Object.fromEntries(TOKENS.map((k) => [`--pd-${k}`, t[k]]));
}

// ------------------------------------------------------------ contrast (WCAG 2.x)

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

/** Pairs that must be readable: [foreground, background, minimum ratio]. */
export const CONTRAST_PAIRS: readonly [Token, Token, number][] = [
  ["text", "bg", 4.5],
  ["text", "surface", 4.5],
  ["text", "subtle", 4.5],
  ["muted", "surface", 4.5],
  ["muted", "subtle", 4.5],
  ["on-accent", "accent", 4.5],
  ["on-accent", "accent-hover", 4.5],
  ["accent", "surface", 4.5], // links and accent text
  ["text", "accent-soft", 4.5],
  ["accent-2", "surface", 3],
  ["nav-text", "nav", 4.5],
  ["nav-muted", "nav", 4.5],
  ["on-nav-active", "nav-active", 4.5],
  ["danger", "surface", 4.5],
  ["danger", "danger-soft", 4.5],
  ["success", "surface", 4.5],
  ["border-strong", "surface", 1.5],
];
