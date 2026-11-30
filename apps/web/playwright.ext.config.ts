import { defineConfig } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const persist = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "paopass-e2e-ext-"));
const PORT = 8789;

export default defineConfig({
  testDir: "e2e-ext",
  timeout: 180_000,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure" },
  webServer: {
    command:
      // Test build of the extension: 3 s clipboard timer, output in .output/e2e (see wxt.config.ts).
      `pnpm build && WXT_CLIP_CLEAR_MS=3000 pnpm --filter @paopass/extension exec wxt build && ` +
      // The same test build made for this server (PAOPASS_SERVER, as provision-extension does): .output/e2e-baked.
      `PAOPASS_SERVER=http://localhost:${PORT} WXT_CLIP_CLEAR_MS=3000 pnpm --filter @paopass/extension exec wxt build && ` +
      `cd ../server && node scripts/vendor-opaque.mjs && ` +
      `npx wrangler d1 migrations apply paopass --local --persist-to ${persist} && ` +
      `npx wrangler dev --port ${PORT} --persist-to ${persist} --var BOOTSTRAP_TOKEN:e2e-bootstrap --var INSTANCE_ORIGIN:http://localhost:${PORT}`,
    url: `http://localhost:${PORT}/api/v1/health`,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
