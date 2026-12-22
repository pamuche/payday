import js from "@eslint/js";
import tseslint from "typescript-eslint";
import globals from "globals";

/** Rules that keep the bookkeeping core pure and free of float money (PLAN 1, CLAUDE.md). */
const coreRules = {
  "no-restricted-imports": [
    "error",
    {
      patterns: [
        { group: ["node:*", "fs", "path", "os", "child_process", "net", "http", "https"], message: "packages/core must stay pure: no I/O." },
        { group: ["pg", "fastify", "react", "react-*", "@payday/db", "@payday/server", "@payday/ui"], message: "packages/core must not depend on infrastructure or UI." },
      ],
    },
  ],
  "no-restricted-globals": [
    "error",
    { name: "parseFloat", message: "No floats for money: use Money.parse." },
    { name: "fetch", message: "packages/core must stay pure: no I/O." },
  ],
  "no-restricted-properties": [
    "error",
    { object: "Number", property: "parseFloat", message: "No floats for money: use Money.parse." },
    { object: "Math", property: "round", message: "Rounding must be explicit: use divRound / Money.multiply." },
    { object: "Math", property: "floor", message: "Rounding must be explicit: use divRound." },
    { object: "Math", property: "ceil", message: "Rounding must be explicit: use divRound." },
    { object: "Date", property: "now", message: "packages/core gets time from the caller." },
    { object: "Math", property: "random", message: "packages/core gets randomness from the caller." },
  ],
  "no-restricted-syntax": [
    "error",
    { selector: "NewExpression[callee.name='Date']", message: "packages/core gets time from the caller." },
    { selector: "Literal[raw=/^\\d+\\.\\d+$/]", message: "No decimal literals in core: use bigint cents or Rate.parse(\"0.19\")." },
  ],
};

/** Modules may only use the public API of other packages, never their internals. */
const moduleRules = {
  "no-restricted-imports": [
    "error",
    { patterns: [{ group: ["@payday/*/src/*", "../../packages/*"], message: "Modules use only the public package APIs." }, { group: ["pg", "node:sqlite"], message: "Modules write through the core/db APIs only." }] },
  ],
};

export default tseslint.config(
  { ignores: ["**/dist/**", "**/node_modules/**", ".pnpm-store/**", "playwright-report/**", "test-results/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { languageOptions: { globals: { ...globals.node, ...globals.browser } } },
  { files: ["packages/core/src/**/*.ts", "tests/lint-fixtures/core/**/*.ts"], rules: coreRules },
  { files: ["modules/*/src/**/*.ts", "tests/lint-fixtures/module/**/*.ts"], rules: moduleRules },
  { files: ["tests/lint-fixtures/**"], rules: { "@typescript-eslint/no-unused-vars": "off" } },
);
