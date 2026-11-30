/**
 * Generates packages/core/test/fixtures/device-state-v1-legacy.json ONCE, with the code deployed
 * before trust-on-first-use pins kept full key sets and safety numbers could be confirmed
 * (commit bcfce71): the state every device installed then still holds. That code wrote `pins`
 * (signing keys only), `vaultPins`, `manifestSeen`, `keySeen` and `auditPin`, never `keyPins` or
 * `confirmed`; device-state-v1.json is synthetic state in the newer shape.
 *
 * It runs bcfce71's own client (register, invite, createVault, shareVault, sync) against
 * bcfce71's own server on a local, throwaway instance, then dumps the member's KV store:
 *
 *   git archive -o /tmp/x/old.tar bcfce71 && tar -xf /tmp/x/old.tar -C /tmp/x/old
 *   (cd /tmp/x/old && pnpm install --frozen-lockfile --ignore-scripts)
 *   (cd /tmp/x/old/apps/server && node scripts/vendor-opaque.mjs && node scripts/gen-secrets.mjs > .dev.vars)
 *   # in .dev.vars, make the bootstrap token "legacy-fixture-bootstrap"; mkdir -p ../web/dist
 *   (cd /tmp/x/old/apps/server && npx wrangler d1 migrations apply DB --local &&
 *     npx wrangler dev --port 8797 --var INSTANCE_ORIGIN:http://localhost:8797)
 *   node --experimental-transform-types packages/core/scripts/gen-device-state-legacy.ts /tmp/x/old http://localhost:8797
 *
 * Synthetic accounts only. The script refuses to overwrite the fixture: regenerating it would
 * defeat its purpose. The non-extractable device signing key can't be written to JSON: only its
 * public JWK is kept, and the test supplies a fresh private key.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [oldTree, origin] = process.argv.slice(2);
if (!oldTree || !origin) {
  console.error("usage: gen-device-state-legacy.ts <bcfce71 tree> <origin of its local server>");
  process.exit(2);
}
const OUT = new URL("../test/fixtures/device-state-v1-legacy.json", import.meta.url);
if (existsSync(OUT)) {
  console.error(`${OUT.pathname} exists. The device-state fixture is generated once; refusing to overwrite.`);
  process.exit(1);
}

const req = createRequire(join(oldTree, "packages/core/package.json"));
// The point of this script is to run the old tree's code, named on the command line by its developer.
// eslint-disable-next-line no-unsanitized/method
const core = await import(pathToFileURL(join(oldTree, "packages/core/src/index.ts")).href);
// eslint-disable-next-line no-unsanitized/method
const opaque = await import(pathToFileURL(req.resolve("@serenity-kit/opaque")).href);
const pkgVersion = (name: string) =>
  (JSON.parse(readFileSync(join(oldTree, "packages/core/node_modules", name, "package.json"), "utf8")) as { version: string }).version;
for (const name of ["@noble/post-quantum", "@noble/curves", "@noble/hashes", "hash-wasm"]) pkgVersion(name); // fail before using the bootstrap token

const baseUrl = `${origin}/api/v1`;
const platform = () => {
  const kv = new core.MemoryKV();
  return { kv, p: { baseUrl, opaque, kv, fetch: (i: RequestInfo | URL, init?: RequestInit) => fetch(i, init) } };
};

// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_password
const masterPassword = "legacy device ﬁxture password";
const ownerReg = await core.register(platform().p, {
  email: "legacy-owner@example.com",
  password: "legacy owner password",
  bootstrap: "legacy-fixture-bootstrap",
  deviceName: "owner laptop",
});
const owner = ownerReg.session;
async function invited(email: string, password: string, p = platform().p) {
  const inv = await owner.createInvite(email, "member", "legacy owner password");
  return (await core.register(p, { email, password, invite: inv.code, deviceName: "legacy tablet" })).session;
}
const device = platform();
const me = await invited("legacy-device@example.com", masterPassword, device.p);
const stranger = await invited("legacy-stranger@example.com", "legacy stranger password");

const fp = async (by: { directory: (r: boolean) => Promise<{ id: string; fingerprint: string }[]> }, userId: string) =>
  (await by.directory(true)).find((u) => u.id === userId)!.fingerprint;

const T = 1_700_000_000_000;
await me.createItem(me.personalVaultId, { type: "note", title: "Personal note", note: "Personal note body", createdAt: T, updatedAt: T });
const family = await owner.createVault("Family");
await owner.createItem(family, { type: "note", title: "Family note", note: "Family note body", createdAt: T, updatedAt: T });
await owner.shareVault(family, me.userId, "write", await fp(owner, me.userId));
const strangers = await stranger.createVault("Stranger's");
await stranger.createItem(strangers, { type: "note", title: "Stranger note", note: "Stranger note body", createdAt: T, updatedAt: T });
await stranger.shareVault(strangers, me.userId, "read", await fp(stranger, me.userId));
await me.sync();
// what an online check of the owners' keys answers (served by the test's offline-then-online platform)
const directory = await me.api.request("GET", "/account/directory");
const people = Object.fromEntries(
  await Promise.all(
    [
      ["owner", owner.userId],
      ["stranger", stranger.userId],
    ].map(async ([k, id]) => [k, { userId: id, fingerprint: await fp(me, id) }]),
  ),
);

const kv: Record<string, unknown> = {};
for (const [k, v] of (device.kv as unknown as { m: Map<string, unknown> }).m) kv[k] = structuredClone(v);
const state = kv["paopass:state"] as {
  device: { jwk: unknown; privateKey?: unknown };
  refreshToken: string;
  keyPins?: unknown;
  confirmed?: unknown;
};
// the refresh token the device sealed under its Account Key (what an unlock sends first)
const ak = (me as unknown as { account: { ak: CryptoKey } }).account.ak;
const refreshToken = core.fromUtf8(
  await core.decrypt(ak, core.fromB64u(state.refreshToken), core.aad("local-refresh-token", me.userId)),
) as string;
state.device = { jwk: state.device.jwk };
if ("keyPins" in state || "confirmed" in state) throw new Error("this is not the legacy code: it wrote keyPins or confirmed");

const fixture = {
  comment:
    "Frozen PaoPass device state, v1 as written by the code deployed at commit bcfce71 (synthetic accounts on a throwaway local " +
    "instance): pins hold signing keys only, and there is no keyPins or confirmed. Generated once by " +
    "packages/core/scripts/gen-device-state-legacy.ts; never regenerate. `kv` is what the KV store holds; device.privateKey (a " +
    "non-extractable CryptoKey) is supplied by the test.",
  generatedWith: {
    commit: "bcfce71",
    "@noble/post-quantum": pkgVersion("@noble/post-quantum"),
    "@noble/curves": pkgVersion("@noble/curves"),
    "@noble/hashes": pkgVersion("@noble/hashes"),
    "hash-wasm": pkgVersion("hash-wasm"),
    node: process.version,
  },
  masterPassword,
  refreshToken,
  vaults: { personal: me.personalVaultId, family, stranger: strangers },
  people,
  directory,
  kv,
};
writeFileSync(OUT, JSON.stringify(fixture, null, 2) + "\n");
console.log(`wrote ${OUT.pathname}`);
process.exit(0);
