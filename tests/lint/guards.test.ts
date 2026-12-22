import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const eslint = new ESLint({ cwd: new URL("../../", import.meta.url).pathname });

async function messages(file: string): Promise<string[]> {
  const [result] = await eslint.lintFiles([file]);
  return result!.messages.map((m) => m.message);
}

describe("lint guards", () => {
  it("core: float money, implicit rounding, time, randomness and I/O are rejected", async () => {
    const m = await messages("tests/lint-fixtures/core/bad.ts");
    for (const expected of [
      "packages/core must stay pure: no I/O.",
      "packages/core must not depend on infrastructure or UI.",
      "No decimal literals in core",
      "Rounding must be explicit",
      "No floats for money",
      "packages/core gets time from the caller.",
    ]) {
      expect(m.some((x) => x.includes(expected)), expected).toBe(true);
    }
  });

  it("core: the Money API passes", async () => {
    expect(await messages("tests/lint-fixtures/core/good.ts")).toEqual([]);
  });

  it("modules: direct database access and package internals are rejected", async () => {
    const m = await messages("tests/lint-fixtures/module/bad.ts");
    expect(m.some((x) => x.includes("Modules write through the core/db APIs only."))).toBe(true);
    expect(m.some((x) => x.includes("Modules use only the public package APIs."))).toBe(true);
  });
});
