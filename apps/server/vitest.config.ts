import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import * as opaque from "@serenity-kit/opaque";
import { randomBytes } from "node:crypto";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  await opaque.ready;
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: await readD1Migrations("./migrations"),
            OPAQUE_SERVER_SETUP: opaque.server.createSetup(),
            TOKEN_KEY: randomBytes(32).toString("base64url"),
            BOOTSTRAP_TOKEN: "test-bootstrap-token",
          },
        },
      }),
    ],
    test: { include: ["test/**/*.test.ts"], setupFiles: ["./test/setup.ts"], testTimeout: 60000 },
  };
});
