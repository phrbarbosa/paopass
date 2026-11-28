/**
 * Key hierarchy (crypto-spec §3.4–§4.2):
 *
 *   OPAQUE export_key ──HKDF──▶ KEK ──wraps──▶ AK ──wraps──▶ {X-Wing sk, Ed25519 sk}
 *   VK (per vault) ──sealed to each member's X-Wing pk
 *   IK (per item)  ──wrapped by VK; content encrypted with IK
 */
import { type Bytes, b64u, concat, fromB64u, fromUtf8, lp, randomBytes, utf8 } from "./bytes.ts";
import { DecryptError, aad, decrypt, encrypt, importKey, type SymKey } from "./aead.ts";
import { hkdf } from "./kdf.ts";
import { generateEncKeyPair, encPublicKeyFromSecret, open, seal } from "./seal.ts";
import { fingerprint, generateSignKeyPair, sign, signPublicKeyFromSecret, verify } from "./sign.ts";

// ---------- account ----------

export async function deriveKek(exportKeyB64u: string, userId: string): Promise<SymKey> {
  return importKey(await hkdf(fromB64u(exportKeyB64u), userId, "paopass/v1/kek"));
}

export interface PublicKeys {
  encPk: string; // b64u X-Wing public key
  signPk: string; // b64u Ed25519 public key
  selfSig: string; // b64u Ed25519 signature binding user id + keys
}

export interface AccountBundle {
  /** Stored server-side; opaque to the server. */
  wrappedAk: string;
  wrappedPrivateKeys: string;
  publicKeys: PublicKeys;
}

export interface UnlockedAccount {
  userId: string;
  ak: SymKey;
  encSk: Bytes;
  signSk: Bytes;
  publicKeys: PublicKeys;
  /** Id of the personal vault, stored inside the AK-encrypted bundle (the server can't swap it). */
  personalVaultId?: string;
}

function publicKeysMessage(userId: string, encPk: Uint8Array, signPk: Uint8Array): Bytes {
  return concat(lp(userId), encPk, signPk);
}

export function verifyPublicKeys(userId: string, pk: PublicKeys): boolean {
  const encPk = fromB64u(pk.encPk);
  const signPk = fromB64u(pk.signPk);
  return verify(signPk, "paopass/v1/public-keys", publicKeysMessage(userId, encPk, signPk), fromB64u(pk.selfSig));
}

export function publicKeyFingerprint(userId: string, pk: PublicKeys): string {
  return fingerprint(userId, fromB64u(pk.encPk), fromB64u(pk.signPk));
}

/** First-time account setup: fresh AK and key pairs, wrapped under KEK. */
export async function createAccount(
  kek: SymKey,
  userId: string,
  personalVaultId?: string,
): Promise<{ bundle: AccountBundle; account: UnlockedAccount }> {
  const akRaw = randomBytes(32);
  const enc = generateEncKeyPair();
  const sig = generateSignKeyPair();
  const ak = await importKey(akRaw);
  const wrappedAk = await encrypt(kek, akRaw, aad("account-key", userId));
  const priv = utf8(JSON.stringify({ encSk: b64u(enc.secretKey), signSk: b64u(sig.secretKey), pv: personalVaultId }));
  const wrappedPrivateKeys = await encrypt(ak, priv, aad("user-private-keys", userId));
  akRaw.fill(0);
  priv.fill(0);
  const publicKeys: PublicKeys = {
    encPk: b64u(enc.publicKey),
    signPk: b64u(sig.publicKey),
    selfSig: b64u(sign(sig.secretKey, "paopass/v1/public-keys", publicKeysMessage(userId, enc.publicKey, sig.publicKey))),
  };
  return {
    bundle: { wrappedAk: b64u(wrappedAk), wrappedPrivateKeys: b64u(wrappedPrivateKeys), publicKeys },
    account: { userId, ak, encSk: enc.secretKey, signSk: sig.secretKey, publicKeys, personalVaultId },
  };
}

/** Unlock with KEK. Also checks that the server-supplied public keys match the private keys. */
export async function unlockAccount(kek: SymKey, userId: string, bundle: AccountBundle): Promise<UnlockedAccount> {
  const akRaw = await decrypt(kek, fromB64u(bundle.wrappedAk), aad("account-key", userId));
  const ak = await importKey(akRaw);
  akRaw.fill(0);
  const privRaw = await decrypt(ak, fromB64u(bundle.wrappedPrivateKeys), aad("user-private-keys", userId));
  const priv = JSON.parse(fromUtf8(privRaw)) as { encSk: string; signSk: string; pv?: string };
  privRaw.fill(0);
  const encSk = fromB64u(priv.encSk);
  const signSk = fromB64u(priv.signSk);
  if (
    b64u(encPublicKeyFromSecret(encSk)) !== bundle.publicKeys.encPk ||
    b64u(signPublicKeyFromSecret(signSk)) !== bundle.publicKeys.signPk ||
    !verifyPublicKeys(userId, bundle.publicKeys)
  ) {
    throw new DecryptError();
  }
  return { userId, ak, encSk, signSk, publicKeys: bundle.publicKeys, personalVaultId: priv.pv };
}

/** Re-wrap AK under a new KEK (master password change). AK itself never changes. */
export async function rewrapAccountKey(oldKek: SymKey, newKek: SymKey, userId: string, wrappedAk: string): Promise<string> {
  const akRaw = await decrypt(oldKek, fromB64u(wrappedAk), aad("account-key", userId));
  try {
    return b64u(await encrypt(newKek, akRaw, aad("account-key", userId)));
  } finally {
    akRaw.fill(0);
  }
}

// ---------- vaults ----------

export interface VaultKey {
  vaultId: string;
  keyVersion: number;
  raw: Bytes;
  key: SymKey;
}

export async function createVaultKey(vaultId: string, keyVersion = 1): Promise<VaultKey> {
  const raw = randomBytes(32);
  return { vaultId, keyVersion, raw, key: await importKey(raw) };
}

const vaultKeyAad = (vaultId: string, memberId: string, keyVersion: number) => aad("vault-key", vaultId, memberId, String(keyVersion));

export async function sealVaultKey(vk: VaultKey, memberId: string, memberEncPk: string): Promise<string> {
  return b64u(await seal(fromB64u(memberEncPk), vk.raw, vaultKeyAad(vk.vaultId, memberId, vk.keyVersion)));
}

/**
 * Vaults you OWN keep your copy of the vault key wrapped with your Account Key: unlike a
 * public-key seal (which anyone, including the server, can produce), this can't be forged.
 */
export async function selfWrapVaultKey(account: UnlockedAccount, vk: VaultKey): Promise<string> {
  return b64u(await encrypt(account.ak, vk.raw, aad("vault-key-self", vk.vaultId, account.userId, String(vk.keyVersion))));
}

export async function openSelfVaultKey(account: UnlockedAccount, vaultId: string, keyVersion: number, wrapped: string): Promise<VaultKey> {
  const raw = await decrypt(account.ak, fromB64u(wrapped), aad("vault-key-self", vaultId, account.userId, String(keyVersion)));
  return { vaultId, keyVersion, raw, key: await importKey(raw) };
}

/** Commitment to a vault key, published in the owner-signed manifest so members can check the key they were given. */
export async function vaultKeyCommitment(vk: VaultKey): Promise<string> {
  const k = await crypto.subtle.importKey("raw", vk.raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64u(
    new Uint8Array(
      await crypto.subtle.sign("HMAC", k, concat(lp("paopass/v1/vault-key-commit"), lp(vk.vaultId), lp(String(vk.keyVersion)))),
    ),
  );
}

export async function openVaultKey(account: UnlockedAccount, vaultId: string, keyVersion: number, sealed: string): Promise<VaultKey> {
  const raw = await open(account.encSk, fromB64u(sealed), vaultKeyAad(vaultId, account.userId, keyVersion));
  return { vaultId, keyVersion, raw, key: await importKey(raw) };
}

// ---------- items ----------

export interface EncryptedItem {
  itemId: string;
  vaultId: string;
  keyVersion: number;
  /** Client-maintained edit counter, bound into the AAD (rollback protection). */
  version: number;
  wrappedKey: string;
  content: string;
}

const itemKeyAad = (vaultId: string, itemId: string, keyVersion: number) => aad("item-key", vaultId, itemId, String(keyVersion));
const itemAad = (vaultId: string, itemId: string, version: number) => aad("item", vaultId, itemId, String(version));

/**
 * Encrypt an item payload under a FRESH item key. A new key per version means that anyone
 * who once held an older item key (e.g. a member removed from a shared vault) can't read
 * later versions. Attachment file keys live inside the payload, so they are unaffected.
 */
export async function encryptItem<T extends object>(vk: VaultKey, itemId: string, version: number, payload: T): Promise<EncryptedItem> {
  if (!Number.isSafeInteger(version) || version < 1) throw new RangeError("item version must be >= 1");
  const ikRaw = randomBytes(32);
  const wrappedKey = b64u(await encrypt(vk.key, ikRaw, itemKeyAad(vk.vaultId, itemId, vk.keyVersion)));
  const ik = await importKey(ikRaw);
  ikRaw.fill(0);
  const body = utf8(JSON.stringify({ v: version, p: payload }));
  const content = b64u(await encrypt(ik, body, itemAad(vk.vaultId, itemId, version)));
  body.fill(0);
  return { itemId, vaultId: vk.vaultId, keyVersion: vk.keyVersion, version, wrappedKey, content };
}

export async function decryptItem<T>(vk: VaultKey, item: EncryptedItem): Promise<T> {
  if (item.vaultId !== vk.vaultId || item.keyVersion !== vk.keyVersion) throw new DecryptError();
  const ikRaw = await decrypt(vk.key, fromB64u(item.wrappedKey), itemKeyAad(vk.vaultId, item.itemId, vk.keyVersion));
  const ik = await importKey(ikRaw);
  ikRaw.fill(0);
  const body = await decrypt(ik, fromB64u(item.content), itemAad(vk.vaultId, item.itemId, item.version));
  const parsed = JSON.parse(fromUtf8(body)) as { v: number; p: T };
  if (parsed.v !== item.version) throw new DecryptError();
  return parsed.p;
}

/** Re-wrap an item key under a rotated vault key (content stays untouched). */
export async function rewrapItemKey(oldVk: VaultKey, newVk: VaultKey, itemId: string, wrappedKey: string): Promise<string> {
  if (oldVk.vaultId !== newVk.vaultId) throw new Error("vault mismatch");
  const ik = await decrypt(oldVk.key, fromB64u(wrappedKey), itemKeyAad(oldVk.vaultId, itemId, oldVk.keyVersion));
  try {
    return b64u(await encrypt(newVk.key, ik, itemKeyAad(newVk.vaultId, itemId, newVk.keyVersion)));
  } finally {
    ik.fill(0);
  }
}
