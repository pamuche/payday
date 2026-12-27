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

/**
 * Screens use only theme tokens (src/theme): no raw colours, no Tailwind default colour classes.
 * Tailwind's default palette is switched off in index.css, so such classes would silently do nothing.
 */
const COLOUR_NAMES = "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|black|white";
const COLOUR_CLASS = `(^|\\s|:)(bg|text|border|ring|fill|stroke|outline|divide|from|to|via|placeholder|caret|decoration|shadow|accent)-(${COLOUR_NAMES})(-\\d{2,3})?(\\/\\d+)?($|\\s)`;
const HEX = "#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?([0-9a-fA-F]{2})?\\b";
const uiRules = {
  "no-restricted-syntax": [
    "error",
    { selector: `Literal[value=/${COLOUR_CLASS}/]`, message: "Use theme tokens (bg-surface, text-muted, bg-accent …), not Tailwind colour classes." },
    { selector: `TemplateElement[value.raw=/${COLOUR_CLASS}/]`, message: "Use theme tokens (bg-surface, text-muted, bg-accent …), not Tailwind colour classes." },
    { selector: `Literal[value=/${HEX}/]`, message: "No raw colours in screens: add a token in src/theme/palettes.ts." },
    { selector: `TemplateElement[value.raw=/${HEX}/]`, message: "No raw colours in screens: add a token in src/theme/palettes.ts." },
  ],
};

export default tseslint.config(
  { ignores: ["**/dist/**", "**/node_modules/**", ".pnpm-store/**", "playwright-report/**", "test-results/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { languageOptions: { globals: { ...globals.node, ...globals.browser } } },
  { files: ["packages/core/src/**/*.ts", "tests/lint-fixtures/core/**/*.ts"], rules: coreRules },
  { files: ["modules/*/src/**/*.ts", "tests/lint-fixtures/module/**/*.ts"], rules: moduleRules },
  {
    files: ["packages/ui/src/**/*.{ts,tsx}", "tests/lint-fixtures/ui/**/*.{ts,tsx}"],
    ignores: ["packages/ui/src/theme/palettes.ts", "packages/ui/src/theme/marks.ts"],
    rules: uiRules,
  },
  { files: ["tests/lint-fixtures/**"], rules: { "@typescript-eslint/no-unused-vars": "off" } },
);
