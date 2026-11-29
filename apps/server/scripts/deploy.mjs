#!/usr/bin/env node
// Builds the web vault and deploys the instance (used by `run deploy` and by the setup script).
//
//   pnpm --filter @paopass/server run deploy
//
// With bot protection on (CHALLENGE_ORIGIN in wrangler.production.jsonc), the vault is built with
// PAOPASS_CHALLENGE_ORIGIN, so its CSP may frame the challenge page, and the challenge Worker
// (apps/challenge/wrangler.production.jsonc) is deployed first, so the page exists before the API
// starts asking for it. Without bot protection this is the plain build + deploy.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseJsonc } from "../../../scripts/jsonc.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const server = join(here, "..");
const repo = join(server, "../..");
const challengeDir = join(repo, "apps/challenge");
const prodPath = join(server, "wrangler.production.jsonc");
if (!existsSync(prodPath)) throw new Error("apps/server/wrangler.production.jsonc is missing: run the setup script first");

const prod = parseJsonc(readFileSync(prodPath, "utf8"));
const challengeOrigin = (prod.vars?.CHALLENGE_ORIGIN ?? "").trim();
const run = (cmd, args, cwd, env = {}) => {
  console.log(`\n$ ${cmd} ${args.join(" ")}`);
  execFileSync(cmd, args, { cwd, stdio: "inherit", env: { ...process.env, ...env } });
};

if (challengeOrigin) {
  const chProd = join(challengeDir, "wrangler.production.jsonc");
  if (!existsSync(chProd))
    throw new Error("bot protection is on but apps/challenge/wrangler.production.jsonc is missing: run the setup script again");
  const ch = parseJsonc(readFileSync(chProd, "utf8"));
  if (ch.vars?.CHALLENGE_ORIGIN !== challengeOrigin || ch.vars?.PARENT_ORIGIN !== prod.vars?.INSTANCE_ORIGIN)
    throw new Error(
      "the challenge Worker's config doesn't match the instance (CHALLENGE_ORIGIN / PARENT_ORIGIN): run the setup script again",
    );
  run("npx", ["wrangler", "deploy", "-c", "wrangler.production.jsonc"], challengeDir);
}
console.log(challengeOrigin ? `\nBuilding the web vault with bot protection (${challengeOrigin})` : "");
run("pnpm", ["--filter", "@paopass/web", "run", "build"], repo, { PAOPASS_CHALLENGE_ORIGIN: challengeOrigin });
run("node", [join(here, "vendor-opaque.mjs")], server);
run("npx", ["wrangler", "deploy", "-c", "wrangler.production.jsonc"], server);
