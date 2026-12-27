import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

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
      expect(
        m.some((x) => x.includes(expected)),
        expected,
      ).toBe(true);
    }
  });

  it("core: the Money API passes", async () => {
    expect(await messages("tests/lint-fixtures/core/good.ts")).toEqual([]);
  });

  it("modules: direct database access and package internals are rejected", async () => {
    const m = await messages("tests/lint-fixtures/module/bad.ts");
    expect(
      m.some((x) => x.includes("Modules write through the core/db APIs only.")),
    ).toBe(true);
    expect(
      m.some((x) => x.includes("Modules use only the public package APIs.")),
    ).toBe(true);
  });
});

describe("UI uses theme tokens only", () => {
  it("raw colours and Tailwind colour classes are rejected", async () => {
    const m = await messages("tests/lint-fixtures/ui/bad.tsx");
    expect(m.filter((x) => x.includes("not Tailwind colour classes"))).toHaveLength(4);
    expect(m.filter((x) => x.includes("No raw colours in screens"))).toHaveLength(1);
  });

  it("theme tokens pass", async () => {
    expect(await messages("tests/lint-fixtures/ui/good.tsx")).toEqual([]);
  });
});

describe("no account numbers in code (CLAUDE.md, PLAN 3.1)", () => {
  // Special accounts are found by role. A quoted 3–5 digit string in core or module code is
  // almost certainly an account number (e.g. "1800", "4400").
  const ACCOUNT_LIKE = /["'`]\d{3,5}["'`]/;
  const roots = ["packages/core/src", "modules"];
  const files = (dir: string): string[] =>
    existsSync(dir)
      ? readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
          e.isDirectory()
            ? e.name === "node_modules" || e.name === "test"
              ? []
              : files(join(dir, e.name))
            : e.name.endsWith(".ts")
              ? [join(dir, e.name)]
              : [],
        )
      : [];

  it.each(roots)("%s contains no account numbers", (root) => {
    const hits = files(root).flatMap((f) =>
      readFileSync(f, "utf8")
        .split("\n")
        .map((line, i) => [f, i + 1, line] as const)
        .filter(
          ([, , line]) =>
            ACCOUNT_LIKE.test(line) &&
            !/^\s*(\/\/|\/\*|\*)/.test(line) &&
            !line.trimStart().startsWith("*"),
        ),
    );
    expect(hits.map(([f, n, l]) => `${f}:${n}: ${l.trim()}`)).toEqual([]);
  });

  it("the check finds an account number", () => {
    expect(ACCOUNT_LIKE.test('const bank = "1800";')).toBe(true);
    expect(ACCOUNT_LIKE.test('chart.roles["bank_default"]')).toBe(false);
  });
});
