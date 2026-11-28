// Prints fresh secrets in .dev.vars format. For production use:
//   node scripts/gen-secrets.mjs --json > secrets.json && wrangler secret bulk secrets.json && rm secrets.json
import * as opaque from "@serenity-kit/opaque";
import { randomBytes } from "node:crypto";

await opaque.ready;
const secrets = {
  OPAQUE_SERVER_SETUP: opaque.server.createSetup(),
  TOKEN_KEY: randomBytes(32).toString("base64url"),
  BOOTSTRAP_TOKEN: randomBytes(18).toString("base64url"),
};
if (process.argv.includes("--json")) console.log(JSON.stringify(secrets));
else for (const [k, v] of Object.entries(secrets)) console.log(`${k}=${v}`);
