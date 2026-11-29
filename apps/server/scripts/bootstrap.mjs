#!/usr/bin/env node
// The one-time setup token that creates the owner account (secret BOOTSTRAP_TOKEN).
//
//   pnpm --filter @paopass/server run bootstrap          # lost the token? get a new one
//   pnpm --filter @paopass/server run bootstrap --done   # after signing up: delete it
//
// Without --done: if the instance has no account yet, generates a new token, uploads it (stdin,
// never on the command line) and saves it to ~/paopass-setup-token-<host>.txt (readable only by
// you). It is not printed. If the instance already has accounts, or with --done, it deletes the
// secret and that file instead: once the owner exists the token can't be used anyway.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseJsonc } from "../../../scripts/jsonc.mjs";
import { parseSecretNames } from "./lib/secrets-plan.mjs";
import { newSetupToken, removeSetupToken, saveSetupToken, setupTokenPath, signUpSteps } from "./lib/setup-token.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const prodPath = join(root, "wrangler.production.jsonc");
if (!existsSync(prodPath)) throw new Error("apps/server/wrangler.production.jsonc is missing: run the setup script first");
const prod = parseJsonc(readFileSync(prodPath, "utf8"));
const host = new URL(prod.vars?.INSTANCE_ORIGIN ?? "").host;
const dbName = prod.d1_databases?.[0]?.database_name;
if (!host || !dbName) throw new Error("wrangler.production.jsonc has no INSTANCE_ORIGIN or D1 database: run the setup script again");
const done = process.argv.includes("--done");

/** Runs wrangler. `input` goes to its stdin (secrets never go in argv and are never printed). */
function wr(args, { input, capture = false, allowFail = false } = {}) {
  console.log(`\n$ wrangler ${args.join(" ")}`);
  const r = spawnSync("npx", ["wrangler", ...args], {
    cwd: root,
    stdio: [input !== undefined ? "pipe" : "inherit", capture ? "pipe" : "inherit", "inherit"],
    encoding: "utf8",
    ...(input !== undefined ? { input } : {}),
  });
  if (r.status !== 0 && !allowFail) throw new Error(`wrangler ${args.slice(0, 2).join(" ")} failed`);
  return r.stdout ?? "";
}

/** Accounts on the deployed instance (D1, remote). */
function countUsers() {
  const out = wr(
    ["d1", "execute", dbName, "--remote", "--json", "--command", "SELECT COUNT(*) AS n FROM users", "-c", "wrangler.production.jsonc"],
    {
      capture: true,
    },
  );
  let n;
  try {
    n = JSON.parse(out.slice(out.indexOf("[")))?.[0]?.results?.[0]?.n;
  } catch {
    n = undefined;
  }
  if (typeof n !== "number") throw new Error("could not read the number of accounts from D1");
  return n;
}

/** Whether the BOOTSTRAP_TOKEN secret exists. A listing that fails or can't be read stops here. */
function hasSecret() {
  const names = parseSecretNames(wr(["secret", "list", "--format", "json", "-c", "wrangler.production.jsonc"], { capture: true }));
  if (!names) throw new Error("could not read the Worker's secret list; nothing was deleted");
  return names.includes("BOOTSTRAP_TOKEN");
}

function deleteToken() {
  if (hasSecret()) {
    // `secret delete` asks "Are you sure? (y/N)" and has no --force flag: answer on stdin.
    wr(["secret", "delete", "BOOTSTRAP_TOKEN", "-c", "wrangler.production.jsonc"], { input: "y\n" });
    console.log("\n✔ Deleted the BOOTSTRAP_TOKEN secret.");
  } else console.log("\nThe BOOTSTRAP_TOKEN secret is already gone.");
  if (removeSetupToken(host)) console.log(`✔ Removed ${setupTokenPath(host)}.`);
}

const users = countUsers();
if (users > 0) {
  console.log(`\nhttps://${host} already has ${users} account(s): the setup token is no longer needed.`);
  console.log("New people join with an invite (Settings → Family & invites → Create invite).");
  deleteToken();
} else if (done) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const yes = (await rl.question("\nNobody has signed up yet. Delete the setup token anyway? (y/N): "))
    .trim()
    .toLowerCase()
    .startsWith("y");
  rl.close();
  if (yes) deleteToken();
  else console.log("Kept it.");
} else {
  const token = newSetupToken();
  wr(["secret", "put", "BOOTSTRAP_TOKEN", "-c", "wrangler.production.jsonc"], { input: token });
  const path = saveSetupToken(host, token);
  console.log(`\n✔ New setup token saved to ${path} (readable only by you; any previous token no longer works).`);
  console.log("\nOn the vault:");
  for (const [i, s] of signUpSteps(host).entries()) console.log(`  ${i + 1}. ${s}`);
}
