import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 30000,
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // Browser-only IndexedDB adapter and the wordlist data file are exercised by the e2e suites.
      exclude: ["src/client/idb.ts", "src/items/wordlist-en.ts", "src/index.ts", "src/**/index.ts"],
      reporter: ["text-summary", "json-summary", "lcov"],
      reportsDirectory: "coverage",
      thresholds: {
        "src/crypto/**": { lines: 90, functions: 90, branches: 80, statements: 90 },
      },
    },
  },
});
