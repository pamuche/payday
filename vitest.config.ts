import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "packages/*/test/**/*.test.ts",
      "modules/*/test/**/*.test.ts",
      "tests/lint/**/*.test.ts",
      "tests/ledger/**/*.test.ts",
    ],
  },
});
