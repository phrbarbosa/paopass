/**
 * Generates packages/core/test/fixtures/v1-golden.json ONCE, with the v1 code as it is deployed.
 *
 *   node --experimental-transform-types packages/core/scripts/gen-v1-golden.ts
 *
 * The fixture freezes real ciphertexts, signatures and derived keys of every v1 construction
 * (crypto-spec §2–§7). test/golden-v1.test.ts decrypts and verifies them with the current code,
 * so a dependency bump or a refactor that would stop production data from decrypting fails a
 * test instead of shipping. Synthetic data only. The script refuses to overwrite the fixture:
 * regenerating it would defeat its purpose. A new format version gets a new fixture file.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import * as opaque from "@serenity-kit/opaque";
import { ml_kem768_x25519 as xwing } from "@noble/post-quantum/hybrid.js";
import { aad, encrypt, importKey } from "../src/crypto/aead.ts";
import { b64u, fromB64u, hex, randomBytes, utf8 } from "../src/crypto/bytes.ts";
import { hkdf } from "../src/crypto/kdf.ts";
import { KEY_STRETCHING, opaquePassword } from "../src/crypto/opaque-input.ts";
import { formatSecretKey, generateSecretKey } from "../src/crypto/secret-key.ts";
import {
  createAccount,
  createVaultKey,
  deriveKek,
  encryptItem,
  publicKeyFingerprint,
  sealVaultKey,
  selfWrapVaultKey,
  vaultKeyCommitment,
} from "../src/crypto/keys.ts";
import { decrypt } from "../src/crypto/aead.ts";
import { seal } from "../src/crypto/seal.ts";
import { manifestHash, signManifest, type Manifest } from "../src/crypto/manifest.ts";
import { encryptFile } from "../src/crypto/attachment.ts";
import { encryptExport, type ExportFile } from "../src/import/paopass.ts";
import { formatSetupCode } from "../src/crypto/setup-code.ts";
import { sealSend } from "../src/crypto/send.ts";
import { formatRecoveryKey, generateRecoveryKey, recoveryVerifier, wrapAkForRecovery } from "../src/crypto/recovery.ts";
import { auditHash, type AuditRow } from "../src/crypto/audit-chain.ts";
import { defaultLocalKdf } from "../src/client/session.ts";

const OUT = new URL("../test/fixtures/v1-golden.json", import.meta.url);
if (existsSync(OUT) && !process.argv.includes("--force")) {
  console.error(`${OUT.pathname} exists. Golden vectors are generated once; refusing to overwrite.`);
  process.exit(1);
}

const pkgVersion = (name: string) =>
  JSON.parse(readFileSync(new URL(`../node_modules/${name}/package.json`, import.meta.url), "utf8")).version as string;

/** Deterministic attachment plaintext (two segments: 64 KiB + 10 bytes), rebuilt by the test. */
const attachmentPlaintext = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + 3) & 0xff);

await opaque.ready;
// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_username
const userId = "00000000-0000-4000-8000-00000000a11c";
const serverIdentifier = "https://pass.example";
const identifiers = { client: userId, server: serverIdentifier };
// "ﬁ" (U+FB01) and a decomposed "é" check the NFKC normalisation of §3.1.
// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_password
const masterPassword = "golden ﬁxture password é";

// §3.2 / §3.3
const sk = generateSecretKey();
const opw = opaquePassword(masterPassword, sk);

// §3.3 / §3.4 OPAQUE registration under a fixed server setup.
const serverSetup = opaque.server.createSetup();
const { clientRegistrationState, registrationRequest } = opaque.client.startRegistration({ password: opw });
const { registrationResponse } = opaque.server.createRegistrationResponse({ serverSetup, userIdentifier: userId, registrationRequest });
const reg = opaque.client.finishRegistration({
  password: opw,
  clientRegistrationState,
  registrationResponse,
  identifiers,
  keyStretching: KEY_STRETCHING,
});
const kekRaw = await hkdf(fromB64u(reg.exportKey), userId, "paopass/v1/kek");
const kek = await deriveKek(reg.exportKey, userId);

// §3.5 account
const personalVaultId = "00000000-0000-4000-8000-0000000000b1";
const { bundle, account } = await createAccount(kek, userId, personalVaultId);
const akRaw = await decrypt(kek, fromB64u(bundle.wrappedAk), aad("account-key", userId));

// §5.3 local unlock
const localSalt = randomBytes(16);
const localKey = await defaultLocalKdf(opw, localSalt);
const localWrappedAk = await encrypt(await importKey(localKey), akRaw, aad("local-account-key", userId));
const refreshBox = await encrypt(account.ak, utf8("pp2.golden-refresh-token"), aad("local-refresh-token", userId));

// §2 AEAD
const aeadKey = randomBytes(32);
const aeadAad = { purpose: "golden", fields: ["field-1", "", "ünïcødé"] };
const aeadPlain = "golden AEAD plaintext ✓";
const aeadBox = await encrypt(await importKey(aeadKey), utf8(aeadPlain), aad(aeadAad.purpose, ...aeadAad.fields));

// X-Wing: raw KEM and the §4.1 sealed box.
const xwSeed = randomBytes(32);
const xwPk = xwing.keygen(xwSeed).publicKey;
const kem = xwing.encapsulate(xwPk);
const sealAad = { purpose: "golden-seal", fields: ["recipient-1"] };
const sealPlain = "golden sealed box plaintext";
const sealed = await seal(xwPk, utf8(sealPlain), aad(sealAad.purpose, ...sealAad.fields));

// §4.1 vault key (self-wrapped and sealed to the account's own X-Wing key) and vault metadata.
const vk = await createVaultKey(personalVaultId, 1);
const selfWrapped = await selfWrapVaultKey(account, vk);
const sealedForMember = await sealVaultKey(vk, userId, bundle.publicKeys.encPk);
const keyCommit = await vaultKeyCommitment(vk);
const vaultMeta = b64u(await encrypt(vk.key, utf8(JSON.stringify({ name: "Personal" })), aad("vault-meta", personalVaultId)));

// §4.2 item
const itemId = "00000000-0000-4000-8000-00000000c0de";
const attachmentId = "00000000-0000-4000-8000-0000000000f1";
const fk = randomBytes(32);
const attachmentLength = 64 * 1024 + 10;
const payload = {
  type: "login",
  title: "Golden login",
  username: "golden-user",
  password: "golden-password-not-real",
  urls: [{ url: "https://login.example" }],
  totp: "otpauth://totp/Example:golden?secret=JBSWY3DPEHPK3PXP&issuer=Example",
  fields: [{ name: "PIN", kind: "hidden", value: "0000" }],
  attachments: [
    { id: attachmentId, name: "golden.bin", size: attachmentLength, mime: "application/octet-stream", key: b64u(fk), chunks: 0 },
  ],
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
};
const item = await encryptItem(vk, itemId, 3, payload);

// §4.3 attachment
const attachmentBlob = await encryptFile(fk, attachmentId, attachmentPlaintext(attachmentLength));

// §4.4 manifest
const manifest: Manifest = {
  vaultId: "00000000-0000-4000-8000-0000000000b2",
  version: 1,
  ownerId: userId,
  prevHash: "",
  keyVersion: 1,
  keyCommit,
  members: [{ userId, role: "owner", fingerprint: publicKeyFingerprint(userId, bundle.publicKeys) }],
};
const signed = signManifest(manifest, account.signSk);

// §6 export
// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_password
const exportPassword = "golden \uFB01 export password"; // NFKC: "ﬁ" → "fi"
const exportData: ExportFile = {
  format: "paopass-export",
  version: 1,
  exportedAt: 1_700_000_000_000,
  vaults: [
    {
      name: "Personal",
      items: [
        { type: "login", title: "Exported login", username: "u", password: "p", createdAt: 1, updatedAt: 2 },
        { type: "note", title: "Exported note", note: "multi\nline", createdAt: 1, updatedAt: 2, trashed: true },
      ],
    },
  ],
};
const ppx = await encryptExport(exportData, exportPassword);

// §3.8 setup code
const setup = { origin: "https://pass.example", email: "golden@example.com", secretKey: formatSecretKey(sk) };
const setupCode = formatSetupCode(setup);

// §7 Send
const sendPayload = { text: "golden send text", title: "Golden" };
const send = await sealSend(sendPayload);
// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_password
const sendPassword = "golden \uFB01 send password";
const sendPw = await sealSend(sendPayload, sendPassword);

// §3.6 recovery
const rk = generateRecoveryKey();
const recovery = {
  formatted: formatRecoveryKey(rk),
  rk: b64u(rk),
  wrappedAk: await wrapAkForRecovery(rk, akRaw, userId),
  verifier: await recoveryVerifier(rk),
};

// §5.2 audit chain
const rows: AuditRow[] = [
  { userId, at: 1_700_000_000_000, event: "account.created", deviceId: null, ip: "192.0.2.1", country: "BR", ua: "golden", detail: null },
  { userId, at: 1_700_000_001_000, event: "login", deviceId: "dev-1", ip: "192.0.2.1", country: null, ua: null, detail: '{"x":1}' },
];
const h1 = auditHash("", rows[0]!);
const h2 = auditHash(h1, rows[1]!);

const golden = {
  comment:
    "Frozen PaoPass v1 vectors (synthetic data). Generated once by packages/core/scripts/gen-v1-golden.ts; never regenerate. " +
    "Binary values are unpadded base64url unless the key ends in Hex.",
  generatedWith: {
    "@noble/post-quantum": pkgVersion("@noble/post-quantum"),
    "@serenity-kit/opaque": pkgVersion("@serenity-kit/opaque"),
    "@noble/curves": pkgVersion("@noble/curves"),
    "@noble/hashes": pkgVersion("@noble/hashes"),
    "hash-wasm": pkgVersion("hash-wasm"),
    node: process.version,
  },
  userId,
  secretKey: { raw: b64u(sk), formatted: formatSecretKey(sk), masterPassword, opaquePassword: opw },
  opaque: {
    serverSetup,
    serverIdentifier,
    keyStretching: KEY_STRETCHING,
    registrationRecord: reg.registrationRecord,
    exportKey: reg.exportKey,
    kekHex: hex(kekRaw),
  },
  account: { bundle, akHex: hex(akRaw), encSk: b64u(account.encSk), signSk: b64u(account.signSk), personalVaultId },
  fingerprint: publicKeyFingerprint(userId, bundle.publicKeys),
  localUnlock: {
    salt: b64u(localSalt),
    keyHex: hex(localKey),
    wrappedAk: b64u(localWrappedAk),
    refreshToken: { box: b64u(refreshBox), plaintext: "pp2.golden-refresh-token" },
  },
  aead: {
    key: b64u(aeadKey),
    aad: aeadAad,
    aadHex: hex(aad(aeadAad.purpose, ...aeadAad.fields)),
    box: b64u(aeadBox),
    plaintext: aeadPlain,
  },
  xwing: {
    seed: b64u(xwSeed),
    publicKey: b64u(xwPk),
    kemCiphertext: b64u(kem.cipherText),
    sharedSecretHex: hex(kem.sharedSecret),
    sealed: { aad: sealAad, box: b64u(sealed), plaintext: sealPlain },
  },
  vault: {
    vaultId: personalVaultId,
    keyVersion: 1,
    vkHex: hex(vk.raw),
    selfWrapped,
    sealedForMember,
    keyCommit,
    meta: vaultMeta,
  },
  item: { encrypted: item, payload },
  attachment: {
    id: attachmentId,
    key: b64u(fk),
    plaintext: { length: attachmentLength, byte: "(i * 7 + 3) & 0xff" },
    blob: b64u(attachmentBlob),
  },
  manifest: { signed, ownerSignPk: bundle.publicKeys.signPk, hash: manifestHash(manifest) },
  export: { password: exportPassword, ppx: b64u(ppx), json: exportData },
  setupCode: { code: setupCode, ...setup },
  send: {
    plain: { id: send.id, key: send.key, ciphertext: send.ciphertext, authHash: send.authHash },
    withPassword: {
      id: sendPw.id,
      key: sendPw.key,
      password: sendPassword,
      salt: sendPw.passwordSalt,
      ciphertext: sendPw.ciphertext,
      authHash: sendPw.authHash,
    },
    payload: sendPayload,
  },
  recovery,
  audit: { rows, hashes: [h1, h2] },
};

writeFileSync(OUT, JSON.stringify(golden, null, 2) + "\n");
console.log(`wrote ${OUT.pathname}`);
