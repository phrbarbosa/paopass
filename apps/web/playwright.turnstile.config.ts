// Bot protection end to end, against the real Cloudflare Turnstile (test keys: always pass).
// Needs internet access to challenges.cloudflare.com, so it only runs with PW_TURNSTILE=1:
//
//   PW_TURNSTILE=1 pnpm --filter @paopass/web exec playwright test -c playwright.turnstile.config.ts
//
// Starts the instance (8794) with CHALLENGE_ORIGIN + the test secret, the challenge Worker
// (8795) with the test site key, builds the vault with PAOPASS_CHALLENGE_ORIGIN and the extension
// test build. Secrets for this throwaway instance are generated into a temporary env file (no
// .dev.vars needed).
import { defineConfig } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const PORT = 8794;
const CHALLENGE_PORT = 8795;
const server = resolve(import.meta.dirname, "../server");
const enabled = process.env.PW_TURNSTILE === "1";

// Created once by the main process; workers inherit the variable.
if (enabled && !process.env.PP_TURNSTILE_DIR) {
  const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "paopass-e2e-turnstile-"));
  const secrets = JSON.parse(execFileSync("node", ["scripts/gen-secrets.mjs", "--json"], { cwd: server, encoding: "utf8" })) as Record<
    string,
    string
  >;
  const env = {
    OPAQUE_SERVER_SETUP: secrets.OPAQUE_SERVER_SETUP,
    TOKEN_KEY: secrets.TOKEN_KEY,
    BOOTSTRAP_TOKEN: "e2e-bootstrap",
    // Cloudflare's public test secret: Siteverify always answers success.
    TURNSTILE_SECRET: "1x0000000000000000000000000000000AA", // gitleaks:allow (documented test key)
  };
  writeFileSync(
    join(dir, "instance.env"),
    Object.entries(env)
      .map(([k, v]) => `${k}=${v}\n`)
      .join(""),
    { mode: 0o600 },
  );
  process.env.PP_TURNSTILE_DIR = dir;
}
const dir = process.env.PP_TURNSTILE_DIR ?? "";

export default defineConfig({
  testDir: "e2e-turnstile",
  timeout: 180_000,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure", headless: true },
  projects: [
    { name: "chromium", use: { browserName: "chromium", channel: "chromium" } },
    { name: "firefox", use: { browserName: "firefox" }, dependencies: ["chromium"] },
  ],
  webServer: enabled
    ? [
        {
          command:
            `PAOPASS_CHALLENGE_ORIGIN=http://localhost:${CHALLENGE_PORT} pnpm build && ` +
            `WXT_CLIP_CLEAR_MS=3000 pnpm --filter @paopass/extension exec wxt build && cd ../server && node scripts/vendor-opaque.mjs && ` +
            `npx wrangler d1 migrations apply paopass --local --persist-to ${dir}/state && ` +
            `npx wrangler dev --port ${PORT} --persist-to ${dir}/state --env-file ${dir}/instance.env ` +
            `--var INSTANCE_ORIGIN:http://localhost:${PORT} --var CHALLENGE_ORIGIN:http://localhost:${CHALLENGE_PORT}`,
          url: `http://localhost:${PORT}/api/v1/health`,
          reuseExistingServer: false,
          timeout: 240_000,
        },
        {
          command:
            `cd ../challenge && npx wrangler dev --port ${CHALLENGE_PORT} --persist-to ${dir}/challenge ` +
            `--var CHALLENGE_ORIGIN:http://localhost:${CHALLENGE_PORT} --var PARENT_ORIGIN:http://localhost:${PORT}`,
          url: `http://localhost:${CHALLENGE_PORT}/challenge.css`,
          reuseExistingServer: false,
          timeout: 120_000,
        },
      ]
    : undefined,
});
