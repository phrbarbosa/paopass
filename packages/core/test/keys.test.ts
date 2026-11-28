import { describe, expect, it } from "vitest";
import { DecryptError, importKey } from "../src/crypto/aead.ts";
import { randomBytes } from "../src/crypto/bytes.ts";
import {
  createAccount,
  createVaultKey,
  decryptItem,
  encryptItem,
  openVaultKey,
  publicKeyFingerprint,
  rewrapAccountKey,
  sealVaultKey,
  unlockAccount,
  verifyPublicKeys,
} from "../src/crypto/keys.ts";

const kek = () => importKey(randomBytes(32));

describe("account key hierarchy", () => {
  it("creates and unlocks an account; rejects a wrong KEK or swapped user id", async () => {
    const k = await kek();
    const { bundle, account } = await createAccount(k, "user-a");
    expect(verifyPublicKeys("user-a", bundle.publicKeys)).toBe(true);
    expect(verifyPublicKeys("user-b", bundle.publicKeys)).toBe(false);
    const unlocked = await unlockAccount(k, "user-a", bundle);
    expect(unlocked.encSk).toEqual(account.encSk);
    expect(publicKeyFingerprint("user-a", bundle.publicKeys)).toMatch(/^(\d{5} ){7}\d{5}$/);
    await expect(unlockAccount(await kek(), "user-a", bundle)).rejects.toBeInstanceOf(DecryptError);
    await expect(unlockAccount(k, "user-b", bundle)).rejects.toBeInstanceOf(DecryptError);
  });

  it("rejects a server that substitutes someone else's public keys", async () => {
    const k = await kek();
    const a = await createAccount(k, "user-a");
    const b = await createAccount(await kek(), "user-a");
    await expect(unlockAccount(k, "user-a", { ...a.bundle, publicKeys: b.bundle.publicKeys })).rejects.toBeInstanceOf(DecryptError);
  });

  it("re-wraps the account key on password change", async () => {
    const k1 = await kek();
    const k2 = await kek();
    const { bundle, account } = await createAccount(k1, "u");
    const wrappedAk = await rewrapAccountKey(k1, k2, "u", bundle.wrappedAk);
    const unlocked = await unlockAccount(k2, "u", { ...bundle, wrappedAk });
    expect(unlocked.signSk).toEqual(account.signSk);
    await expect(unlockAccount(k1, "u", { ...bundle, wrappedAk })).rejects.toBeInstanceOf(DecryptError);
  });
});

describe("vaults and items", () => {
  it("shares a vault key only with the intended member", async () => {
    const alice = (await createAccount(await kek(), "alice")).account;
    const bob = (await createAccount(await kek(), "bob")).account;
    const vk = await createVaultKey("vault-1");
    const forBob = await sealVaultKey(vk, "bob", bob.publicKeys.encPk);
    expect((await openVaultKey(bob, "vault-1", 1, forBob)).raw).toEqual(vk.raw);
    // Server hands Bob's sealed key to Alice, or relabels the vault/version: all rejected.
    await expect(openVaultKey(alice, "vault-1", 1, forBob)).rejects.toBeInstanceOf(DecryptError);
    await expect(openVaultKey(bob, "vault-2", 1, forBob)).rejects.toBeInstanceOf(DecryptError);
    await expect(openVaultKey(bob, "vault-1", 2, forBob)).rejects.toBeInstanceOf(DecryptError);
  });

  it("round-trips items and uses a fresh item key for every version", async () => {
    const vk = await createVaultKey("v");
    const e1 = await encryptItem(vk, "i1", 1, { title: "GitHub", password: "hunter2" });
    expect(await decryptItem(vk, e1)).toEqual({ title: "GitHub", password: "hunter2" });
    const e2 = await encryptItem(vk, "i1", 2, { title: "GitHub", password: "new" });
    expect(e2.wrappedKey).not.toBe(e1.wrappedKey);
    expect(await decryptItem(vk, e2)).toEqual({ title: "GitHub", password: "new" });
    // the old item key cannot open the new version
    await expect(decryptItem(vk, { ...e2, wrappedKey: e1.wrappedKey })).rejects.toBeInstanceOf(DecryptError);
  });

  it("detects a malicious server swapping, moving or rolling back items", async () => {
    const vk = await createVaultKey("v");
    const vk2 = await createVaultKey("v2");
    const a = await encryptItem(vk, "a", 3, { title: "A" });
    const b = await encryptItem(vk, "b", 1, { title: "B" });
    // swap content between items
    await expect(decryptItem(vk, { ...a, content: b.content })).rejects.toBeInstanceOf(DecryptError);
    // swap whole envelopes under a different id
    await expect(decryptItem(vk, { ...b, itemId: "a" })).rejects.toBeInstanceOf(DecryptError);
    // move to another vault
    await expect(decryptItem(vk2, { ...a, vaultId: "v2" })).rejects.toBeInstanceOf(DecryptError);
    // claim a different version than what was encrypted
    await expect(decryptItem(vk, { ...a, version: 4 })).rejects.toBeInstanceOf(DecryptError);
  });
});

import { canonicalManifest, manifestHash, nextManifest, signManifest, verifyManifest } from "../src/crypto/manifest.ts";
import { generateSignKeyPair } from "../src/crypto/sign.ts";
import { rewrapItemKey } from "../src/crypto/keys.ts";

describe("membership manifests", () => {
  it("are canonical, signed by the owner, and chained", () => {
    const owner = generateSignKeyPair();
    const m1 = {
      vaultId: "v",
      version: 1,
      ownerId: "o",
      prevHash: "",
      keyVersion: 1,
      keyCommit: "c",
      members: [{ userId: "o", role: "owner" as const, fingerprint: "1" }],
    };
    const s1 = signManifest(m1, owner.secretKey);
    expect(verifyManifest(s1, owner.publicKey)).toBe(true);
    // member order doesn't matter for the signature
    const m2 = nextManifest(m1, [{ userId: "z", role: "read", fingerprint: "2" }, ...m1.members]);
    const s2 = signManifest(m2, owner.secretKey);
    expect(verifyManifest({ ...s2, m: { ...m2, members: [...m2.members].reverse() } }, owner.publicKey)).toBe(true);
    expect(m2.prevHash).toBe(manifestHash(m1));
    expect(canonicalManifest(m2)).toContain('"version":2');
    // a server adding a member (or anyone but the owner signing) is detected
    const forged = { ...s2, m: { ...m2, members: [...m2.members, { userId: "eve", role: "write" as const, fingerprint: "3" }] } };
    expect(verifyManifest(forged, owner.publicKey)).toBe(false);
    const eve = generateSignKeyPair();
    expect(verifyManifest(signManifest(forged.m, eve.secretKey), owner.publicKey)).toBe(false);
  });

  it("binds owned vault keys to the Account Key and commits shared keys", async () => {
    const { selfWrapVaultKey, openSelfVaultKey, vaultKeyCommitment } = await import("../src/crypto/keys.ts");
    const { account } = await createAccount(await kek(), "me");
    const vk = await createVaultKey("v", 3);
    const w = await selfWrapVaultKey(account, vk);
    expect((await openSelfVaultKey(account, "v", 3, w)).raw).toEqual(vk.raw);
    await expect(openSelfVaultKey(account, "v", 4, w)).rejects.toBeInstanceOf(DecryptError);
    // a server-made seal to my public key is NOT accepted as my own vault key
    const forged = await sealVaultKey(await createVaultKey("v", 3), "me", account.publicKeys.encPk);
    await expect(openSelfVaultKey(account, "v", 3, forged)).rejects.toBeInstanceOf(DecryptError);
    expect(await vaultKeyCommitment(vk)).not.toBe(await vaultKeyCommitment(await createVaultKey("v", 3)));
  });

  it("re-wraps item keys on rotation without touching content", async () => {
    const vk1 = await createVaultKey("v", 1);
    const vk2 = await createVaultKey("v", 2);
    const e = await encryptItem(vk1, "i", 1, { title: "t" });
    const wrapped = await rewrapItemKey(vk1, vk2, "i", e.wrappedKey);
    expect(await decryptItem(vk2, { ...e, keyVersion: 2, wrappedKey: wrapped })).toEqual({ title: "t" });
    await expect(decryptItem(vk1, { ...e, keyVersion: 1, wrappedKey: wrapped })).rejects.toBeInstanceOf(DecryptError);
  });
});
