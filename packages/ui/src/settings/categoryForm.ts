import type { CategorySetting } from "@payday/core";

// The category editor's rows and their conversion to the config's `categories` list.

export interface CategoryRow {
  key: string;
  /** Kept for existing categories so stored values stay linked; new rows get one from the name. */
  id: string;
  name: string;
  /** One allowed value per line; empty means free text. */
  values: string;
  activeFrom: string;
  activeTo: string;
}

export function categoryId(name: string, taken: ReadonlySet<string>): string {
  const base =
    name
      .toLowerCase()
      .replace(/ä/g, "ae")
      .replace(/ö/g, "oe")
      .replace(/ü/g, "ue")
      .replace(/ß/g, "ss")
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "kategorie";
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

export function rowsFrom(categories: readonly CategorySetting[]): CategoryRow[] {
  return categories.map((c) => ({
    key: c.id,
    id: c.id,
    name: c.name,
    values: (c.values ?? []).join("\n"),
    activeFrom: c.activeFrom ?? "",
    activeTo: c.activeTo ?? "",
  }));
}

/** The raw config list (snake_case keys, as in the config files). */
export function toRaw(rows: readonly CategoryRow[]): Record<string, unknown>[] {
  const taken = new Set(rows.map((r) => r.id).filter(Boolean));
  return rows.map((r) => {
    const id = r.id || categoryId(r.name, taken);
    taken.add(id);
    const values = r.values
      .split("\n")
      .map((v) => v.trim())
      .filter(Boolean);
    return {
      id,
      name: r.name.trim(),
      ...(values.length ? { values } : {}),
      ...(r.activeFrom ? { active_from: r.activeFrom } : {}),
      ...(r.activeTo ? { active_to: r.activeTo } : {}),
    };
  });
}
