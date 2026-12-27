import { isIsoDate, type IsoDate } from "./dates.js";

// Booking categories (C14): up to 5 per company, defined in the company config. Each booking
// carries at most one value per category. Categories are annotations, not part of the posted
// record: they are stored outside the hashed entry and can be changed at any time.

export const MAX_CATEGORIES = 5;
export const MAX_CATEGORY_VALUE_LENGTH = 100;

export interface CategorySetting {
  /** Stable key, lower case letters, digits and -. */
  id: string;
  name: string;
  /** Allowed values; absent means free text. */
  values?: string[];
  activeFrom?: IsoDate;
  activeTo?: IsoDate;
}

export const CATEGORY_KEYS = ["id", "name", "values", "active_from", "active_to"] as const;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Reads `categories` from a raw company config; reports problems through `bad`. */
export function readCategories(raw: unknown, bad: (path: string, message: string) => void): CategorySetting[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return (bad("categories", "expected a list"), []);
  if (raw.length > MAX_CATEGORIES) bad("categories", `at most ${MAX_CATEGORIES} categories`);
  const out: CategorySetting[] = [];
  const ids = new Set<string>();
  raw.forEach((c: unknown, i) => {
    const p = `categories[${i}]`;
    if (!isObj(c)) return bad(p, "expected a mapping");
    for (const k of Object.keys(c)) if (!(CATEGORY_KEYS as readonly string[]).includes(k)) bad(`${p}.${k}`, "unknown setting");
    if (typeof c.id !== "string" || !/^[a-z0-9-]+$/.test(c.id)) bad(`${p}.id`, "lower case letters, digits and -");
    else if (ids.has(c.id)) bad(`${p}.id`, `duplicate category id ${c.id}`);
    ids.add(String(c.id));
    if (typeof c.name !== "string" || !c.name.trim()) bad(`${p}.name`, "required text");
    const s: CategorySetting = { id: String(c.id), name: String(c.name ?? "").trim() };
    if (c.values !== undefined) {
      if (!Array.isArray(c.values) || c.values.length === 0) bad(`${p}.values`, "expected a non-empty list (or leave it out for free text)");
      else {
        const vals = c.values.map((v) => (typeof v === "string" ? v.trim() : ""));
        vals.forEach((v, j) => {
          if (!v) bad(`${p}.values[${j}]`, "required text");
          else if (v.length > MAX_CATEGORY_VALUE_LENGTH) bad(`${p}.values[${j}]`, `at most ${MAX_CATEGORY_VALUE_LENGTH} characters`);
        });
        if (new Set(vals).size !== vals.length) bad(`${p}.values`, "duplicate value");
        s.values = vals;
      }
    }
    for (const [key, prop] of [
      ["active_from", "activeFrom"],
      ["active_to", "activeTo"],
    ] as const) {
      const v = c[key];
      if (v === undefined) continue;
      if (!isIsoDate(v)) bad(`${p}.${key}`, "date YYYY-MM-DD");
      else s[prop] = v;
    }
    if (s.activeFrom && s.activeTo && s.activeTo < s.activeFrom) bad(`${p}.active_to`, "before active_from");
    out.push(s);
  });
  return out;
}

/** The categories that can be used on a booking dated `date`. */
export function activeCategories(categories: readonly CategorySetting[], date: IsoDate): CategorySetting[] {
  return categories.filter((c) => (!c.activeFrom || c.activeFrom <= date) && (!c.activeTo || date <= c.activeTo));
}

export interface CategoryIssue {
  category: string;
  message: string;
}

/**
 * Checks the category values of one booking. An empty value removes the category from the
 * booking and is always allowed (also for a category no longer active).
 */
export function checkCategoryValues(
  categories: readonly CategorySetting[],
  date: IsoDate,
  values: Readonly<Record<string, string>>,
): CategoryIssue[] {
  const issues: CategoryIssue[] = [];
  const byId = new Map(categories.map((c) => [c.id, c]));
  const active = new Set(activeCategories(categories, date).map((c) => c.id));
  for (const [id, raw] of Object.entries(values)) {
    const v = raw.trim();
    const c = byId.get(id);
    if (!c) {
      issues.push({ category: id, message: `unknown category ${id}` });
      continue;
    }
    if (!v) continue;
    if (!active.has(id)) issues.push({ category: id, message: `category ${c.name} is not active on ${date}` });
    else if (v.length > MAX_CATEGORY_VALUE_LENGTH) issues.push({ category: id, message: `at most ${MAX_CATEGORY_VALUE_LENGTH} characters` });
    else if (c.values && !c.values.includes(v)) issues.push({ category: id, message: `${v} is not an allowed value of ${c.name}` });
  }
  return issues;
}
