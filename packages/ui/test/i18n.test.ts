import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const dir = new URL("../src/locales/", import.meta.url);
const load = (file: string) => JSON.parse(readFileSync(new URL(file, dir), "utf8")) as Record<string, unknown>;

function keys(obj: Record<string, unknown>, prefix = ""): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === "object" ? keys(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

function placeholders(obj: Record<string, unknown>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const walk = (o: Record<string, unknown>, p: string) => {
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === "string") out[p + k] = [...v.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]!).sort();
      else if (v && typeof v === "object") walk(v as Record<string, unknown>, `${p}${k}.`);
    }
  };
  walk(obj, "");
  return out;
}

describe("translations", () => {
  const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  const base = load("de.json");

  it("German and English exist", () => {
    expect(files.sort()).toEqual(expect.arrayContaining(["de.json", "en.json"]));
  });

  for (const file of files.filter((f) => f !== "de.json")) {
    it(`${file} has exactly the same keys as de.json`, () => {
      expect(keys(load(file)).sort()).toEqual(keys(base).sort());
    });

    it(`${file} uses the same placeholders as de.json`, () => {
      expect(placeholders(load(file))).toEqual(placeholders(base));
    });
  }

  it("no translation is empty", () => {
    for (const file of files) {
      const p = placeholders(load(file));
      const empty = keys(load(file)).filter((k) => {
        const v = k.split(".").reduce<unknown>((o, part) => (o as Record<string, unknown>)[part], load(file));
        return typeof v === "string" && v.trim() === "";
      });
      expect(empty, file).toEqual([]);
      expect(p).toBeTruthy();
    }
  });
});
