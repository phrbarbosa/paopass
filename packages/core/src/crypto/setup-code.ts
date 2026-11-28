/**
 * Device setup code (crypto-spec §3.8): what a new device needs to sign in, except the master
 * password, in one string or QR code.
 *
 *   PPS1-<b64u(0x01 ‖ lp16(origin) ‖ lp16(email) ‖ lp16(SK) ‖ checksum)>
 *   lp16(x)  = u16be(len(x)) ‖ x            (UTF-8 for text, 16 raw bytes for SK)
 *   checksum = SHA-256("paopass/v1/setup-code" ‖ everything before it)[0..2]
 *
 * It holds the Secret Key, so it must be handled like the Emergency Kit.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { b64u, concat, equalBytes, fromB64u, fromUtf8, utf8 } from "./bytes.ts";
import { SECRET_KEY_LEN, SecretKeyFormatError, formatSecretKey, parseSecretKey } from "./secret-key.ts";

const PREFIX = "PPS1-";
const VERSION = 0x01;
const CHECK_DOMAIN = utf8("paopass/v1/setup-code");
const MAX_FIELD = 512;

export interface SetupCode {
  /** Instance origin, e.g. "https://pass.example.com". */
  origin: string;
  email: string;
  /** Formatted Secret Key ("PP1-…"). */
  secretKey: string;
}

function checksum(payload: Uint8Array): Uint8Array {
  return sha256(concat(CHECK_DOMAIN, payload)).subarray(0, 2);
}

function lp16(b: Uint8Array): Uint8Array {
  if (b.length > MAX_FIELD) throw new RangeError("setup code field too long");
  return concat(new Uint8Array([b.length >> 8, b.length & 0xff]), b);
}

function normalizeOrigin(origin: string): string {
  const u = new URL(origin);
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new RangeError("origin must be http(s)");
  return u.origin;
}

export function formatSetupCode(c: SetupCode): string {
  const email = c.email.trim().toLowerCase();
  if (!email.includes("@")) throw new RangeError("invalid e-mail");
  const payload = concat(
    new Uint8Array([VERSION]),
    lp16(utf8(normalizeOrigin(c.origin))),
    lp16(utf8(email)),
    lp16(parseSecretKey(c.secretKey)),
  );
  return PREFIX + b64u(concat(payload, checksum(payload)));
}

/** Parses (whitespace-tolerant) and checks a setup code; throws SecretKeyFormatError when it isn't one. */
export function parseSetupCode(input: string): SetupCode {
  const s = input.replace(/\s/g, "");
  if (s.slice(0, PREFIX.length).toUpperCase() !== PREFIX) throw new SecretKeyFormatError("prefix");
  let raw: Uint8Array;
  try {
    raw = fromB64u(s.slice(PREFIX.length));
  } catch {
    throw new SecretKeyFormatError("character");
  }
  if (raw.length < 1 + 3 * 2 + 2) throw new SecretKeyFormatError("length");
  const payload = raw.subarray(0, raw.length - 2);
  if (!equalBytes(raw.subarray(raw.length - 2), checksum(payload))) throw new SecretKeyFormatError("checksum");
  if (payload[0] !== VERSION) throw new SecretKeyFormatError("version");
  const fields: Uint8Array[] = [];
  let off = 1;
  for (let i = 0; i < 3; i++) {
    if (off + 2 > payload.length) throw new SecretKeyFormatError("length");
    const len = (payload[off]! << 8) | payload[off + 1]!;
    off += 2;
    if (off + len > payload.length) throw new SecretKeyFormatError("length");
    fields.push(payload.subarray(off, off + len));
    off += len;
  }
  if (off !== payload.length || fields[2]!.length !== SECRET_KEY_LEN) throw new SecretKeyFormatError("length");
  let origin: string;
  let email: string;
  try {
    origin = normalizeOrigin(fromUtf8(fields[0]!));
    email = fromUtf8(fields[1]!);
  } catch {
    throw new SecretKeyFormatError("character");
  }
  return { origin, email, secretKey: formatSecretKey(fields[2]!) };
}
