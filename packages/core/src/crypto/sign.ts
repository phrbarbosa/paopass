/** Ed25519 signatures and human-verifiable fingerprints (crypto-spec §3.5). */
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha512 } from "@noble/hashes/sha2.js";
import { type Bytes, concat, lp, randomBytes, utf8 } from "./bytes.ts";

export interface SignKeyPair {
  secretKey: Bytes;
  publicKey: Bytes;
}

export function generateSignKeyPair(): SignKeyPair {
  const secretKey = randomBytes(32);
  return { secretKey, publicKey: ed25519.getPublicKey(secretKey) as Bytes };
}

export function signPublicKeyFromSecret(secretKey: Uint8Array): Bytes {
  return ed25519.getPublicKey(secretKey) as Bytes;
}

/** Sign `domain ‖ message`. Domain separation prevents cross-protocol signature reuse. */
export function sign(secretKey: Uint8Array, domain: string, message: Uint8Array): Bytes {
  return ed25519.sign(concat(utf8(domain), message), secretKey) as Bytes;
}

export function verify(publicKey: Uint8Array, domain: string, message: Uint8Array, signature: Uint8Array): boolean {
  try {
    return ed25519.verify(signature, concat(utf8(domain), message), publicKey);
  } catch {
    return false;
  }
}

/** Signal-style safety number: 8 groups of 5 digits from SHA-512 over the identity keys. */
export function fingerprint(userId: string, encPk: Uint8Array, signPk: Uint8Array): string {
  const h = sha512(concat(utf8("paopass/v1/fingerprint"), lp(userId), encPk, signPk));
  const groups: string[] = [];
  for (let i = 0; i < 8; i++) {
    // 5 bytes (40 bits) per group → mod 10^5, matching Signal's construction.
    let n = 0;
    for (let j = 0; j < 5; j++) n = n * 256 + h[i * 5 + j]!;
    groups.push(String(n % 100000).padStart(5, "0"));
  }
  return groups.join(" ");
}
