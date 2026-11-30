import { defineConfig } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeExtFixture } from "./e2e/ext-fixture.ts";

// Fresh local D1/DO state for every run.
const persist = process.env.E2E_PERSIST ?? mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "paopass-e2e-"));
// E2E_PORT lets parallel checkouts run the suite side by side.
const PORT = Number(process.env.E2E_PORT ?? 8788);
// Extension packages published at /ext/, as provision-extension leaves them (e2e/ext-fixture.ts).
const extDir = writeExtFixture();

export default defineConfig({
  testDir: "e2e",
  timeout: 120_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    // The Chromium build Playwright installs (CONTRIBUTING, CI); PW_CHANNEL=chrome uses Google Chrome.
    channel: process.env.PW_CHANNEL ?? "chromium",
    headless: true,
    permissions: ["clipboard-read", "clipboard-write"],
    trace: "retain-on-failure",
  },
  webServer: {
    command:
      `PAOPASS_EXT_DIR=${extDir} pnpm build && cd ../server && node scripts/vendor-opaque.mjs && ` +
      `npx wrangler d1 migrations apply paopass --local --persist-to ${persist} && ` +
      `npx wrangler dev --port ${PORT} --persist-to ${persist} --var BOOTSTRAP_TOKEN:e2e-bootstrap --var INSTANCE_ORIGIN:http://localhost:${PORT} --var ALIAS_DOMAIN:alias.localhost`,
    url: `http://localhost:${PORT}/api/v1/health`,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
