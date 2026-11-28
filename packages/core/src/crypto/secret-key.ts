/**
 * Secret Key (crypto-spec §3.2): 128 random bits that never leave the user's devices.
 * Format: PP1-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-XXXX (Crockford base32 of SK ‖ 2-byte checksum).
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { type Bytes, concat, equalBytes, randomBytes, utf8 } from "./bytes.ts";

export const SECRET_KEY_LEN = 16;
const PREFIX = "PP1";
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // Crockford: no I, L, O, U
const CHECK_DOMAIN = utf8("paopass/v1/secret-key");

export class SecretKeyFormatError extends Error {
  constructor(public readonly reason: "prefix" | "length" | "character" | "checksum") {
    super(`invalid Secret Key (${reason})`);
    this.name = "SecretKeyFormatError";
  }
}

function checksum(sk: Uint8Array): Bytes {
  return sha256(concat(CHECK_DOMAIN, sk)).subarray(0, 2) as Bytes;
}

export function base32(b: Uint8Array): string {
  let out = "";
  let acc = 0;
  let bits = 0;
  for (const x of b) {
    acc = (acc << 8) | x;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET[(acc >> bits) & 31];
    }
  }
  if (bits > 0) out += ALPHABET[(acc << (5 - bits)) & 31];
  return out;
}

export function fromBase32(s: string, nbytes: number): Bytes {
  const out = new Uint8Array(nbytes);
  let acc = 0;
  let bits = 0;
  let o = 0;
  for (const ch of s) {
    const v = ALPHABET.indexOf(ch);
    if (v < 0) throw new SecretKeyFormatError("character");
    acc = ((acc << 5) | v) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      if (o < nbytes) out[o++] = (acc >> bits) & 0xff;
    }
  }
  if (o !== nbytes) throw new SecretKeyFormatError("length");
  return out;
}

export function generateSecretKey(): Bytes {
  return randomBytes(SECRET_KEY_LEN);
}

export function formatSecretKey(sk: Uint8Array): string {
  if (sk.length !== SECRET_KEY_LEN) throw new RangeError("Secret Key must be 16 bytes");
  const body = base32(concat(sk, checksum(sk))); // 18 bytes -> 29 chars
  const groups = body.match(/.{1,5}/g)!;
  return [PREFIX, ...groups].join("-");
}

/** Lenient parse: case-insensitive, ignores whitespace/dashes, maps O→0 and I/L→1. */
export function parseSecretKey(input: string): Bytes {
  let s = input.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (!s.startsWith(PREFIX)) throw new SecretKeyFormatError("prefix");
  s = s.slice(PREFIX.length);
  if (s.length !== 29) throw new SecretKeyFormatError("length");
  const raw = fromBase32(s, SECRET_KEY_LEN + 2);
  const sk = raw.subarray(0, SECRET_KEY_LEN) as Bytes;
  if (!equalBytes(raw.subarray(SECRET_KEY_LEN), checksum(sk))) throw new SecretKeyFormatError("checksum");
  return sk.slice() as Bytes;
}
