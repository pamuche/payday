import { describe, expect, it } from "vitest";
import { categoryId, rowsFrom, toRaw } from "../src/settings/categoryForm";

describe("category editor", () => {
  it("ids from names: umlauts, spaces, duplicates", () => {
    expect(categoryId("Förderung KfW", new Set())).toBe("foerderung-kfw");
    expect(categoryId("Projekt", new Set(["projekt"]))).toBe("projekt-2");
    expect(categoryId("!!", new Set())).toBe("kategorie");
  });

  it("existing ids stay; values one per line; empty fields are left out", () => {
    const rows = rowsFrom([{ id: "projekt", name: "Projekt (alt)", values: ["A", "B"] }]);
    rows.push({ key: "n", id: "", name: "Bereich", values: " \n", activeFrom: "2026-01-01", activeTo: "" });
    expect(toRaw(rows)).toEqual([
      { id: "projekt", name: "Projekt (alt)", values: ["A", "B"] },
      { id: "bereich", name: "Bereich", active_from: "2026-01-01" },
    ]);
  });
});
