/**
 * AES-256-GCM sealed boxes with mandatory context binding (crypto-spec §2).
 *
 *   enc(K, pt, aad) = 0x01 ‖ nonce[12] ‖ ciphertext ‖ tag[16]
 */
import { type Bytes, concat, lp, randomBytes, utf8 } from "./bytes.ts";

export const ENC_VERSION = 0x01;
const NONCE_LEN = 12;
const TAG_LEN = 16;
const DOMAIN = utf8("paopass/v1");

/** Thrown for every decryption failure; deliberately carries no detail. */
export class DecryptError extends Error {
  constructor() {
    super("decryption failed");
    this.name = "DecryptError";
  }
}

/** Associated data: "paopass/v1" ‖ lp(purpose) ‖ lp(f1) ‖ … (injective). */
export function aad(purpose: string, ...fields: string[]): Bytes {
  return concat(DOMAIN, lp(purpose), ...fields.map((f) => lp(f)));
}

export type SymKey = CryptoKey;

/** Import 32 raw bytes as a non-extractable AES-256-GCM key. */
export async function importKey(raw: Uint8Array, extractable = false): Promise<SymKey> {
  if (raw.length !== 32) throw new RangeError("AES-256 key must be 32 bytes");
  return crypto.subtle.importKey("raw", raw as Bytes, { name: "AES-GCM" }, extractable, ["encrypt", "decrypt"]);
}

export async function encrypt(key: SymKey, plaintext: Uint8Array, ad: Uint8Array): Promise<Bytes> {
  const nonce = randomBytes(NONCE_LEN);
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce, additionalData: ad as Bytes, tagLength: 128 },
      key,
      plaintext as Bytes,
    ),
  );
  return concat(new Uint8Array([ENC_VERSION]), nonce, ct);
}

export async function decrypt(key: SymKey, box: Uint8Array, ad: Uint8Array): Promise<Bytes> {
  if (box.length < 1 + NONCE_LEN + TAG_LEN || box[0] !== ENC_VERSION) throw new DecryptError();
  try {
    const pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: box.subarray(1, 1 + NONCE_LEN) as Bytes, additionalData: ad as Bytes, tagLength: 128 },
      key,
      box.subarray(1 + NONCE_LEN) as Bytes,
    );
    return new Uint8Array(pt);
  } catch {
    throw new DecryptError();
  }
}
