/**
 * Frozen v1 vectors (fixtures/v1-golden.json, generated once by scripts/gen-v1-golden.ts).
 *
 * Round-trip tests stay green when a dependency or refactor changes the bytes on both sides at
 * once; data already stored in production would then stop decrypting. These tests only DECRYPT
 * and VERIFY blobs produced by the deployed v1 code, so any such change fails here. Never
 * regenerate the fixture to make a test pass: fix the code, or bump the format version.
 */
import { describe, expect, it } from "vitest";
import * as opaque from "@serenity-kit/opaque";
import { ml_kem768_x25519 as xwing } from "@noble/post-quantum/hybrid.js";
import { aad, decrypt, importKey } from "../src/crypto/aead.ts";
import { b64u, fromB64u, fromUtf8, hex } from "../src/crypto/bytes.ts";
import { hkdf } from "../src/crypto/kdf.ts";
import { KEY_STRETCHING, opaquePassword } from "../src/crypto/opaque-input.ts";
import { formatSecretKey, parseSecretKey } from "../src/crypto/secret-key.ts";
import {
  decryptItem,
  deriveKek,
  openSelfVaultKey,
  openVaultKey,
  publicKeyFingerprint,
  unlockAccount,
  vaultKeyCommitment,
  type AccountBundle,
  type EncryptedItem,
} from "../src/crypto/keys.ts";
import { encPublicKeyFromSecret, open } from "../src/crypto/seal.ts";
import { manifestHash, signManifest, verifyManifest, type SignedManifest } from "../src/crypto/manifest.ts";
import { decryptFile } from "../src/crypto/attachment.ts";
import { decryptExport } from "../src/import/paopass.ts";
import { parseSetupCode } from "../src/crypto/setup-code.ts";
import { openSend, sendAuth } from "../src/crypto/send.ts";
import { parseRecoveryKey, recoveryVerifier, unwrapAkWithRecovery } from "../src/crypto/recovery.ts";
import { auditHash, type AuditRow } from "../src/crypto/audit-chain.ts";
import { sha256 } from "@noble/hashes/sha2.js";
import { defaultLocalKdf } from "../src/client/session.ts";
import golden from "./fixtures/v1-golden.json" with { type: "json" };

const g = golden;
const userId = g.userId;
const fromHex = (h: string) => Uint8Array.from(Buffer.from(h, "hex"));
const AAD = (a: { purpose: string; fields: string[] }) => aad(a.purpose, ...a.fields);

describe("v1 golden vectors (frozen production formats)", () => {
  it("§3.2 Secret Key and §3.3 OPAQUE password input", () => {
    const sk = fromB64u(g.secretKey.raw);
    expect(formatSecretKey(sk)).toBe(g.secretKey.formatted);
    expect(parseSecretKey(g.secretKey.formatted)).toEqual(sk);
    expect(opaquePassword(g.secretKey.masterPassword, sk)).toBe(g.secretKey.opaquePassword);
  });

  it("§3.3–§3.4 OPAQUE login against the stored record yields the frozen export key and KEK", async () => {
    await opaque.ready;
    const identifiers = { client: userId, server: g.opaque.serverIdentifier };
    expect(KEY_STRETCHING).toBe(g.opaque.keyStretching);
    const pw = opaquePassword(g.secretKey.masterPassword, fromB64u(g.secretKey.raw));
    const { clientLoginState, startLoginRequest } = opaque.client.startLogin({ password: pw });
    const { serverLoginState, loginResponse } = opaque.server.startLogin({
      serverSetup: g.opaque.serverSetup,
      registrationRecord: g.opaque.registrationRecord,
      startLoginRequest,
      userIdentifier: userId,
      identifiers,
    });
    const fin = opaque.client.finishLogin({ password: pw, clientLoginState, loginResponse, identifiers, keyStretching: KEY_STRETCHING });
    expect(fin).toBeDefined();
    expect(fin!.exportKey).toBe(g.opaque.exportKey);
    const srv = opaque.server.finishLogin({ serverLoginState, finishLoginRequest: fin!.finishLoginRequest, identifiers });
    expect(srv.sessionKey).toBe(fin!.sessionKey);
    expect(hex(await hkdf(fromB64u(fin!.exportKey), userId, "paopass/v1/kek"))).toBe(g.opaque.kekHex);
  });

  it("§3.5 wrapped Account Key and private keys unlock with the KEK", async () => {
    const kek = await deriveKek(g.opaque.exportKey, userId);
    const bundle = g.account.bundle as AccountBundle;
    const acc = await unlockAccount(kek, userId, bundle);
    expect(b64u(acc.encSk)).toBe(g.account.encSk);
    expect(b64u(acc.signSk)).toBe(g.account.signSk);
    expect(acc.personalVaultId).toBe(g.account.personalVaultId);
    expect(hex(await decrypt(kek, fromB64u(bundle.wrappedAk), aad("account-key", userId)))).toBe(g.account.akHex);
    expect(publicKeyFingerprint(userId, bundle.publicKeys)).toBe(g.fingerprint);
  });

  it("§5.3 local unlock: Argon2id(opaque_password, salt) unwraps the Account Key and the refresh token", async () => {
    const key = await defaultLocalKdf(g.secretKey.opaquePassword, fromB64u(g.localUnlock.salt));
    expect(hex(key)).toBe(g.localUnlock.keyHex);
    const ak = await decrypt(await importKey(key), fromB64u(g.localUnlock.wrappedAk), aad("local-account-key", userId));
    expect(hex(ak)).toBe(g.account.akHex);
    const rt = await decrypt(await importKey(ak), fromB64u(g.localUnlock.refreshToken.box), aad("local-refresh-token", userId));
    expect(fromUtf8(rt)).toBe(g.localUnlock.refreshToken.plaintext);
  });

  it("§2 AEAD box and AAD encoding", async () => {
    expect(hex(AAD(g.aead.aad))).toBe(g.aead.aadHex);
    const pt = await decrypt(await importKey(fromB64u(g.aead.key)), fromB64u(g.aead.box), AAD(g.aead.aad));
    expect(fromUtf8(pt)).toBe(g.aead.plaintext);
  });

  it("X-Wing: key generation, decapsulation and the §4.1 sealed box", async () => {
    const seed = fromB64u(g.xwing.seed);
    expect(b64u(encPublicKeyFromSecret(seed))).toBe(g.xwing.publicKey);
    expect(hex(xwing.decapsulate(fromB64u(g.xwing.kemCiphertext), seed))).toBe(g.xwing.sharedSecretHex);
    const pt = await open(seed, fromB64u(g.xwing.sealed.box), AAD(g.xwing.sealed.aad));
    expect(fromUtf8(pt)).toBe(g.xwing.sealed.plaintext);
  });

  it("§4.1 vault key (self-wrapped and sealed), key commitment and metadata", async () => {
    const acc = await unlockAccount(await deriveKek(g.opaque.exportKey, userId), userId, g.account.bundle as AccountBundle);
    const self = await openSelfVaultKey(acc, g.vault.vaultId, g.vault.keyVersion, g.vault.selfWrapped);
    const sealed = await openVaultKey(acc, g.vault.vaultId, g.vault.keyVersion, g.vault.sealedForMember);
    expect(hex(self.raw)).toBe(g.vault.vkHex);
    expect(hex(sealed.raw)).toBe(g.vault.vkHex);
    expect(await vaultKeyCommitment(self)).toBe(g.vault.keyCommit);
    const meta = await decrypt(self.key, fromB64u(g.vault.meta), aad("vault-meta", g.vault.vaultId));
    expect(JSON.parse(fromUtf8(meta))).toEqual({ name: "Personal" });
  });

  it("§4.2 item payload and §4.3 attachment", async () => {
    const raw = fromHex(g.vault.vkHex);
    const vk = { vaultId: g.vault.vaultId, keyVersion: g.vault.keyVersion, raw, key: await importKey(raw) };
    expect(await decryptItem(vk, g.item.encrypted as EncryptedItem)).toEqual(g.item.payload);
    const file = await decryptFile(fromB64u(g.attachment.key), g.attachment.id, fromB64u(g.attachment.blob));
    const n = g.attachment.plaintext.length;
    expect(file).toEqual(Uint8Array.from({ length: n }, (_, i) => (i * 7 + 3) & 0xff));
  });

  it("§4.4 signed manifest (Ed25519 is deterministic: the signature is reproduced exactly)", () => {
    const s = g.manifest.signed as SignedManifest;
    expect(verifyManifest(s, fromB64u(g.manifest.ownerSignPk))).toBe(true);
    expect(signManifest(s.m, fromB64u(g.account.signSk)).sig).toBe(s.sig);
    expect(manifestHash(s.m)).toBe(g.manifest.hash);
  });

  it("§6 PPX1 encrypted export", async () => {
    expect(await decryptExport(fromB64u(g.export.ppx), g.export.password)).toEqual(g.export.json);
  });

  it("§3.8 PPS1 setup code", () => {
    expect(parseSetupCode(g.setupCode.code)).toEqual({
      origin: g.setupCode.origin,
      email: g.setupCode.email,
      secretKey: g.setupCode.secretKey,
    });
  });

  it("§7 Send payloads, with and without a password", async () => {
    const a = g.send.plain;
    expect(await openSend(a.id, a.key, a.ciphertext)).toEqual(g.send.payload);
    expect(b64u(sha256(fromB64u(await sendAuth(fromB64u(a.key)))))).toBe(a.authHash);
    const b = g.send.withPassword;
    expect(await openSend(b.id, b.key, b.ciphertext, b.password, b.salt)).toEqual(g.send.payload);
    expect(b64u(sha256(fromB64u(await sendAuth(fromB64u(b.key), b.password, fromB64u(b.salt)))))).toBe(b.authHash);
  });

  it("§3.6 Recovery Kit", async () => {
    const rk = parseRecoveryKey(g.recovery.formatted);
    expect(b64u(rk)).toBe(g.recovery.rk);
    expect(hex(await unwrapAkWithRecovery(rk, g.recovery.wrappedAk, userId))).toBe(g.account.akHex);
    expect(await recoveryVerifier(rk)).toBe(g.recovery.verifier);
  });

  it("§5.2 activity log hash chain", () => {
    const rows = g.audit.rows as AuditRow[];
    expect(auditHash("", rows[0]!)).toBe(g.audit.hashes[0]);
    expect(auditHash(g.audit.hashes[0]!, rows[1]!)).toBe(g.audit.hashes[1]);
  });
});
