/**
 * Generates packages/core/test/fixtures/device-state-v1.json ONCE: synthetic state in the shape
 * written since ae54c3f, built by hand from the crypto primitives (not by running a client), with
 * `keyPins` and `confirmed`. Devices installed before that commit (the code deployed at bcfce71)
 * never wrote those two fields: their shape is frozen separately, from that commit's own client,
 * in device-state-v1-legacy.json (scripts/gen-device-state-legacy.ts).
 *
 *   node --experimental-transform-types packages/core/scripts/gen-device-state.ts
 *
 * The fixture freezes what a device keeps between sessions (crypto-spec §5.3): the `paopass:state`
 * record (local unlock wrap, sealed refresh token, Account bundle, trust-on-first-use pins,
 * confirmed safety numbers, vault pins, highest key and manifest versions seen) and the
 * `paopass:vault:<id>` caches it lists. test/device-state.test.ts restores a LockedDevice from it
 * and unlocks it through the real code path, so renaming a field, changing an AAD or dropping a
 * pin fails a test instead of locking every installed device out or silently forgetting the
 * comparisons people made. Synthetic data only. The script refuses to overwrite the fixture:
 * regenerating it would defeat its purpose. A new state version (`v`) gets a new fixture file.
 *
 * The non-extractable device signing key (a CryptoKey kept by structured clone) can't be written
 * to JSON: only its public JWK is frozen, and the test supplies a fresh private key.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { aad, decrypt, encrypt, importKey } from "../src/crypto/aead.ts";
import { b64u, fromB64u, randomBytes, utf8 } from "../src/crypto/bytes.ts";
import { opaquePassword } from "../src/crypto/opaque-input.ts";
import { generateSecretKey } from "../src/crypto/secret-key.ts";
import {
  createAccount,
  createVaultKey,
  encryptItem,
  publicKeyFingerprint,
  sealVaultKey,
  selfWrapVaultKey,
  vaultKeyCommitment,
  type UnlockedAccount,
  type VaultKey,
} from "../src/crypto/keys.ts";
import { signManifest, type Manifest } from "../src/crypto/manifest.ts";
import { defaultLocalKdf } from "../src/client/session.ts";
import { generateDeviceKey } from "../src/client/device.ts";

const OUT = new URL("../test/fixtures/device-state-v1.json", import.meta.url);
if (existsSync(OUT)) {
  console.error(`${OUT.pathname} exists. The device-state fixture is generated once; refusing to overwrite.`);
  process.exit(1);
}

const pkgVersion = (name: string) =>
  JSON.parse(readFileSync(new URL(`../node_modules/${name}/package.json`, import.meta.url), "utf8")).version as string;

// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_username
const me = "00000000-0000-4000-8000-0000000d0001";
const owner = "00000000-0000-4000-8000-0000000d0002"; // confirmed on this device
const stranger = "00000000-0000-4000-8000-0000000d0003"; // pinned, never confirmed
// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_password
const masterPassword = "device state ﬁxture password";
const refreshToken = "pp2.device-state-refresh-token";
const T = 1_700_000_000_000;

const vid = (n: number) => `00000000-0000-4000-8000-00000000a${String(n).padStart(3, "0")}`;
const iid = (n: number) => `00000000-0000-4000-8000-0000000de${String(n).padStart(3, "0")}`;
const V = { personal: vid(1), confirmed: vid(2), ownerMoved: vid(3), keyRolledBack: vid(4), manifestRolledBack: vid(5), stranger: vid(6) };

const account = async (userId: string, personalVaultId: string) => {
  const kek = await importKey(randomBytes(32));
  const r = await createAccount(kek, userId, personalVaultId);
  return { ...r, kek };
};
const mine = await account(me, V.personal);
const ownerAcct = await account(owner, vid(101));
const strangerAcct = await account(stranger, vid(102));

const sk = generateSecretKey();
const opw = opaquePassword(masterPassword, sk);
const akRaw = await decrypt(mine.kek, fromB64u(mine.bundle.wrappedAk), aad("account-key", me));
const localSalt = randomBytes(16);
const luk = await importKey(await defaultLocalKdf(opw, localSalt));
const device = await generateDeviceKey();

const meta = async (vk: VaultKey, name: string) =>
  b64u(await encrypt(vk.key, utf8(JSON.stringify({ name })), aad("vault-meta", vk.vaultId)));

async function items(vk: VaultKey, list: { id: string; title: string }[]) {
  const out: Record<string, unknown> = {};
  let rev = 0;
  for (const { id, title } of list) {
    const e = await encryptItem(vk, id, 1, { type: "note", title, note: `${title} body`, createdAt: T, updatedAt: T });
    out[id] = {
      id,
      rev: ++rev,
      version: 1,
      keyVersion: vk.keyVersion,
      wrappedKey: e.wrappedKey,
      content: e.content,
      createdAt: T,
      updatedAt: T,
      trashedAt: null,
      deleted: false,
    };
  }
  return { items: out, cursor: rev, maxVersion: Object.fromEntries(list.map((i) => [i.id, 1])) };
}

/** A shared vault owned by `by`, with me as a writer: sealed key, owner-signed manifest v1. */
async function sharedVault(vaultId: string, by: { account: UnlockedAccount }, name: string, item: { id: string; title: string }) {
  const vk = await createVaultKey(vaultId, 1);
  const m: Manifest = {
    vaultId,
    version: 1,
    ownerId: by.account.userId,
    prevHash: "",
    keyVersion: 1,
    keyCommit: await vaultKeyCommitment(vk),
    members: [
      { userId: by.account.userId, role: "owner", fingerprint: publicKeyFingerprint(by.account.userId, by.account.publicKeys) },
      { userId: me, role: "write", fingerprint: publicKeyFingerprint(me, mine.bundle.publicKeys) },
    ],
  };
  return {
    id: vaultId,
    kind: "shared",
    ownerId: by.account.userId,
    role: "write",
    keyVersion: 1,
    sealedKey: await sealVaultKey(vk, me, mine.bundle.publicKeys.encPk),
    meta: await meta(vk, name),
    manifest: JSON.stringify(signManifest(m, by.account.signSk)),
    manifestVersion: 1,
    ...(await items(vk, [item])),
  };
}

const pvk = await createVaultKey(V.personal, 1);
const caches = [
  {
    id: V.personal,
    kind: "personal",
    ownerId: me,
    role: "owner",
    keyVersion: 1,
    sealedKey: await selfWrapVaultKey(mine.account, pvk),
    meta: await meta(pvk, "Personal"),
    manifest: null,
    manifestVersion: 0,
    ...(await items(pvk, [{ id: iid(1), title: "Personal note" }])),
  },
  await sharedVault(V.confirmed, ownerAcct, "Family", { id: iid(2), title: "Family note" }),
  await sharedVault(V.ownerMoved, ownerAcct, "Owner moved", { id: iid(3), title: "Owner moved note" }),
  await sharedVault(V.keyRolledBack, ownerAcct, "Key rolled back", { id: iid(4), title: "Key rolled back note" }),
  await sharedVault(V.manifestRolledBack, ownerAcct, "Manifest rolled back", { id: iid(5), title: "Manifest rolled back note" }),
  await sharedVault(V.stranger, strangerAcct, "Stranger's", { id: iid(6), title: "Stranger note" }),
];

const shared = { ownerId: owner, kind: "shared" };
const state = {
  v: 1,
  baseUrl: "https://pass.example/api/v1",
  userId: me,
  email: "device-state@example.com",
  role: "member",
  deviceName: "golden tablet",
  device: { jwk: device.jwk },
  secretKey: b64u(sk),
  refreshToken: b64u(await encrypt(mine.account.ak, utf8(refreshToken), aad("local-refresh-token", me))),
  bundle: mine.bundle,
  local: { salt: b64u(localSalt), wrappedAk: b64u(await encrypt(luk, akRaw, aad("local-account-key", me))) },
  vaultIds: caches.map((c) => c.id),
  pins: { [owner]: ownerAcct.account.publicKeys.signPk, [stranger]: strangerAcct.account.publicKeys.signPk },
  keyPins: { [owner]: ownerAcct.account.publicKeys, [stranger]: strangerAcct.account.publicKeys },
  confirmed: { [owner]: publicKeyFingerprint(owner, ownerAcct.account.publicKeys).replace(/\s/g, "") },
  manifestSeen: { [V.confirmed]: 1, [V.ownerMoved]: 1, [V.keyRolledBack]: 1, [V.manifestRolledBack]: 2, [V.stranger]: 1 },
  vaultPins: {
    [V.personal]: { ownerId: me, kind: "personal" },
    [V.confirmed]: shared,
    // first seen as a vault of mine: the server now says the owner is someone else
    [V.ownerMoved]: { ownerId: me, kind: "shared" },
    [V.keyRolledBack]: shared,
    [V.manifestRolledBack]: shared,
    [V.stranger]: { ownerId: stranger, kind: "shared" },
  },
  keySeen: { [V.personal]: 1, [V.confirmed]: 1, [V.ownerMoved]: 1, [V.keyRolledBack]: 2, [V.manifestRolledBack]: 1, [V.stranger]: 1 },
  auditPin: { id: 7, hash: "golden-audit-pin-hash", at: T },
};

const fixture = {
  comment:
    "Frozen PaoPass device state, v1 (synthetic data). Generated once by packages/core/scripts/gen-device-state.ts; never regenerate. " +
    "`kv` is what the KV store holds; device.privateKey (a non-extractable CryptoKey) is supplied by the test.",
  generatedWith: {
    "@noble/post-quantum": pkgVersion("@noble/post-quantum"),
    "@noble/curves": pkgVersion("@noble/curves"),
    "@noble/hashes": pkgVersion("@noble/hashes"),
    "hash-wasm": pkgVersion("hash-wasm"),
    node: process.version,
  },
  masterPassword,
  refreshToken,
  vaults: V,
  people: {
    owner: { userId: owner, fingerprint: publicKeyFingerprint(owner, ownerAcct.account.publicKeys) },
    stranger: { userId: stranger, fingerprint: publicKeyFingerprint(stranger, strangerAcct.account.publicKeys) },
  },
  kv: {
    "paopass:state": state,
    ...Object.fromEntries(caches.map((c) => [`paopass:vault:${c.id}`, c])),
  },
};

writeFileSync(OUT, JSON.stringify(fixture, null, 2) + "\n");
console.log(`wrote ${OUT.pathname}`);
