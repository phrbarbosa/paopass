import { defineConfig } from "vitest/config";

// Unit tests for the pure parts of the extension (message guards, fill policy, field
// classification, geometry, i18n, theme contrast). DOM behaviour is covered by the
// Playwright extension e2e (apps/web/e2e-ext), so no DOM emulation is needed here.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    // tokens.test.ts reads lib/tokens.css as text (?raw); keep Vite from stubbing CSS out.
    css: { include: [/tokens\.css/] },
  },
});
