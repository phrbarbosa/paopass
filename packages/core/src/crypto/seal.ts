/**
 * Hybrid post-quantum public-key sealing (crypto-spec §4.1) using X-Wing
 * (ML-KEM-768 + X25519, draft-connolly-cfrg-xwing-kem).
 *
 *   seal(pk, pt, aad) = ct_kem[1120] ‖ enc(HKDF(ss, "paopass/v1/seal"), pt, aad)
 */
import { ml_kem768_x25519 as xwing } from "@noble/post-quantum/hybrid.js";
import { type Bytes, concat, randomBytes } from "./bytes.ts";
import { DecryptError, decrypt, encrypt, importKey } from "./aead.ts";
import { hkdf } from "./kdf.ts";

export const XWING_PK_LEN = 1216;
export const XWING_CT_LEN = 1120;
export const XWING_SK_LEN = 32;

export interface EncKeyPair {
  /** 32-byte X-Wing seed (secret). */
  secretKey: Bytes;
  publicKey: Bytes;
}

export function generateEncKeyPair(): EncKeyPair {
  const seed = randomBytes(XWING_SK_LEN);
  const { publicKey } = xwing.keygen(seed);
  return { secretKey: seed, publicKey: publicKey as Bytes };
}

export function encPublicKeyFromSecret(secretKey: Uint8Array): Bytes {
  return xwing.keygen(secretKey).publicKey as Bytes;
}

async function sealKey(ss: Uint8Array) {
  return importKey(await hkdf(ss, new Uint8Array(0), "paopass/v1/seal"));
}

export async function seal(recipientPk: Uint8Array, plaintext: Uint8Array, ad: Uint8Array): Promise<Bytes> {
  if (recipientPk.length !== XWING_PK_LEN) throw new RangeError("bad X-Wing public key length");
  const { cipherText, sharedSecret } = xwing.encapsulate(recipientPk);
  const box = await encrypt(await sealKey(sharedSecret), plaintext, ad);
  sharedSecret.fill(0);
  return concat(cipherText, box);
}

export async function open(secretKey: Uint8Array, sealed: Uint8Array, ad: Uint8Array): Promise<Bytes> {
  if (sealed.length <= XWING_CT_LEN) throw new DecryptError();
  let ss: Uint8Array;
  try {
    ss = xwing.decapsulate(sealed.subarray(0, XWING_CT_LEN), secretKey);
  } catch {
    throw new DecryptError();
  }
  try {
    return await decrypt(await sealKey(ss), sealed.subarray(XWING_CT_LEN), ad);
  } finally {
    ss.fill(0);
  }
}
