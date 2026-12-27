import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import de from "../src/locales/de.json";
import en from "../src/locales/en.json";

// Every issue code the core can report has a German and an English text (screens show `issue.<code>`).
const coreDir = join(__dirname, "../../core/src");
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []));
const codes = new Set<string>();
for (const f of files(coreDir)) {
  const src = readFileSync(f, "utf8");
  for (const m of src.matchAll(/code: "([a-z_]+)"/g)) codes.add(m[1]!);
  // bad(path, message, "code", …): codes always contain an underscore
  for (const m of src.matchAll(/bad\([^;]*?, "([a-z]+_[a-z_]+)"[,)]/g)) codes.add(m[1]!);
}

describe("issue texts", () => {
  it("finds the core's codes", () => expect(codes.size).toBeGreaterThan(40));
  for (const [lang, texts] of [["de", de.issue], ["en", en.issue]] as const)
    it(`${lang}: every code has a text`, () => {
      const missing = [...codes].filter((c) => !(c in texts));
      expect(missing).toEqual([]);
    });
});
