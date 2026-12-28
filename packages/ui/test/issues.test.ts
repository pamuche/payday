import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import de from "../src/locales/de.json";
import en from "../src/locales/en.json";

// Every issue code the core and the bank import and the documents can report has a German and an English text (screens show `issue.<code>`).
const coreDir = join(__dirname, "../../core/src");
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []));
const codes = new Set<string>(["file_too_large", "folder_file_refused"]); // every upload can report it (ledger-routes.ts)
const bankSources = [...files(join(__dirname, "../../bank/src")), join(__dirname, "../../db/src/bank-import.ts"), join(__dirname, "../../db/src/bank-inbox.ts"), join(__dirname, "../../server/src/bank-routes.ts"), join(__dirname, "../../db/src/documents.ts"), join(__dirname, "../../db/src/folders.ts"), join(__dirname, "../../db/src/config-bundle.ts"), join(__dirname, "../../server/src/document-routes.ts")];
for (const f of bankSources)
  for (const m of readFileSync(f, "utf8").matchAll(/(?:fail|refuse|new DocumentError|issue\([^,]*(?:\[0\]!)?,)\(\s*"([a-z_]+)"|code: "([a-z_]+)"/g)) codes.add((m[1] ?? m[2])!);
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
