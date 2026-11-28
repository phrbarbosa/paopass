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
    await expect(
      unlockAccount(k, "user-a", { ...a.bundle, publicKeys: b.bundle.publicKeys }),
    ).rejects.toBeInstanceOf(DecryptError);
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

  it("round-trips items and keeps the item key across edits", async () => {
    const vk = await createVaultKey("v");
    const e1 = await encryptItem(vk, "i1", 1, { title: "GitHub", password: "hunter2" });
    expect(await decryptItem(vk, e1)).toEqual({ title: "GitHub", password: "hunter2" });
    const e2 = await encryptItem(vk, "i1", 2, { title: "GitHub", password: "new" }, e1.wrappedKey);
    expect(e2.wrappedKey).toBe(e1.wrappedKey);
    expect(await decryptItem(vk, e2)).toEqual({ title: "GitHub", password: "new" });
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
