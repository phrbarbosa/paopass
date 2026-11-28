/**
 * Recovery Kit (crypto-spec §3.6). A 256-bit recovery key RK, printed by the user, wraps the
 * Account Key. Two independent HKDF outputs: one encrypts, the other authenticates the reset
 * (the server stores only SHA-256 of the latter).
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { aad, decrypt, encrypt, importKey } from "./aead.ts";
import { type Bytes, b64u, concat, equalBytes, fromB64u, randomBytes, utf8 } from "./bytes.ts";
import { hkdf } from "./kdf.ts";
import { SecretKeyFormatError, base32, fromBase32 } from "./secret-key.ts";

const PREFIX = "PPR1";

function checksum(rk: Uint8Array): Bytes {
  return sha256(concat(utf8("paopass/v1/recovery-key"), rk)).subarray(0, 2) as Bytes;
}

export function generateRecoveryKey(): Bytes {
  return randomBytes(32);
}

/** PPR1-XXXXX-… (Crockford base32 of RK ‖ 2-byte checksum, 34 bytes → 55 chars). */
export function formatRecoveryKey(rk: Uint8Array): string {
  if (rk.length !== 32) throw new RangeError("recovery key must be 32 bytes");
  return [PREFIX, ...base32(concat(rk, checksum(rk))).match(/.{1,5}/g)!].join("-");
}

export function parseRecoveryKey(input: string): Bytes {
  let s = input.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (!s.startsWith(PREFIX)) throw new SecretKeyFormatError("prefix");
  s = s.slice(PREFIX.length);
  if (s.length !== 55) throw new SecretKeyFormatError("length");
  const raw = fromBase32(s, 34);
  const rk = raw.subarray(0, 32) as Bytes;
  if (!equalBytes(raw.subarray(32), checksum(rk))) throw new SecretKeyFormatError("checksum");
  return rk.slice() as Bytes;
}

export async function recoveryAuth(rk: Uint8Array): Promise<string> {
  return b64u(await hkdf(rk, "", "paopass/v1/recovery-auth"));
}

export async function recoveryVerifier(rk: Uint8Array): Promise<string> {
  return b64u(sha256(fromB64u(await recoveryAuth(rk))));
}

export async function wrapAkForRecovery(rk: Uint8Array, ak: Uint8Array, userId: string): Promise<string> {
  const k = await importKey(await hkdf(rk, "", "paopass/v1/recovery"));
  return b64u(await encrypt(k, ak, aad("account-key-recovery", userId)));
}

export async function unwrapAkWithRecovery(rk: Uint8Array, wrapped: string, userId: string): Promise<Bytes> {
  const k = await importKey(await hkdf(rk, "", "paopass/v1/recovery"));
  return decrypt(k, fromB64u(wrapped), aad("account-key-recovery", userId));
}
