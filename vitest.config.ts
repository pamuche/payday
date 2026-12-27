import { defineConfig } from "vitest/config";

export default defineConfig({
  // UI component tests (.tsx) use the React automatic JSX runtime.
  esbuild: { jsx: "automatic" },
  test: {
    include: [
      "packages/*/test/**/*.test.ts",
      "packages/*/test/**/*.test.tsx",
      "modules/*/test/**/*.test.ts",
      "tests/lint/**/*.test.ts",
      "tests/ledger/**/*.test.ts",
    ],
  },
});
