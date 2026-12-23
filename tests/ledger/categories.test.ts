import { describe, expect, it } from "vitest";
import { activeCategories, checkCategoryValues, readCategories, type CategorySetting } from "../../packages/core/src/categories.js";

// Booking categories (C14): definitions in the company config and the check of values.

const read = (raw: unknown) => {
  const issues: string[] = [];
  const value = readCategories(raw, (p, m) => issues.push(`${p}: ${m}`));
  return { value, issues };
};

const CATS: CategorySetting[] = [
  { id: "projekt", name: "Projekt", values: ["Neubau", "Sanierung"] },
  { id: "bereich", name: "Bereich" },
  { id: "foerderung", name: "Förderung", activeFrom: "2026-03-01", activeTo: "2026-12-31" },
];

describe("category definitions", () => {
  it("reads lists, free text and active dates", () => {
    const r = read([
      { id: "projekt", name: "Projekt", values: [" Neubau ", "Sanierung"] },
      { id: "bereich", name: "Bereich" },
      { id: "foerderung", name: "Förderung", active_from: "2026-03-01", active_to: "2026-12-31" },
    ]);
    expect(r.issues).toEqual([]);
    expect(r.value).toEqual(CATS);
  });

  it("at most 5; ids unique and simple; values unique and not empty; dates in order", () => {
    const six = Array.from({ length: 6 }, (_, i) => ({ id: `k${i}`, name: `K${i}` }));
    expect(read(six).issues).toEqual(["categories: at most 5 categories"]);
    expect(read([{ id: "a", name: "A" }, { id: "a", name: "B" }]).issues).toEqual(["categories[1].id: duplicate category id a"]);
    expect(read([{ id: "Groß", name: "A" }]).issues).toEqual(["categories[0].id: lower case letters, digits and -"]);
    expect(read([{ id: "a", name: "A", values: ["x", "x", ""] }]).issues).toEqual([
      "categories[0].values[2]: required text",
      "categories[0].values: duplicate value",
    ]);
    expect(read([{ id: "a", name: "A", values: [] }]).issues).toHaveLength(1);
    expect(read([{ id: "a", name: "A", active_from: "2026-05-01", active_to: "2026-04-01" }]).issues).toEqual(["categories[0].active_to: before active_from"]);
    expect(read([{ id: "a", name: "A", colour: "red" }]).issues).toEqual(["categories[0].colour: unknown setting"]);
  });
});

describe("category values on a booking", () => {
  it("allowed values, free text and active period", () => {
    expect(checkCategoryValues(CATS, "2026-04-01", { projekt: "Neubau", bereich: "Vertrieb", foerderung: "KfW" })).toEqual([]);
    expect(checkCategoryValues(CATS, "2026-04-01", { projekt: "Garten" }).map((i) => i.message)).toEqual(["Garten is not an allowed value of Projekt"]);
    expect(checkCategoryValues(CATS, "2026-02-01", { foerderung: "KfW" }).map((i) => i.message)).toEqual(["category Förderung is not active on 2026-02-01"]);
    expect(checkCategoryValues(CATS, "2026-04-01", { farbe: "rot" }).map((i) => i.message)).toEqual(["unknown category farbe"]);
  });

  it("an empty value removes a category and is always allowed", () => {
    expect(checkCategoryValues(CATS, "2026-02-01", { foerderung: "", projekt: " " })).toEqual([]);
  });

  it("active categories on a date", () => {
    expect(activeCategories(CATS, "2026-02-28").map((c) => c.id)).toEqual(["projekt", "bereich"]);
    expect(activeCategories(CATS, "2026-03-01").map((c) => c.id)).toEqual(["projekt", "bereich", "foerderung"]);
  });
});
