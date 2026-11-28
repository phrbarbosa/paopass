import { type Bytes, utf8 } from "./bytes.ts";

/** HKDF-SHA-256 (RFC 5869) via WebCrypto. */
export async function hkdf(ikm: Uint8Array, salt: Uint8Array | string, info: string, length = 32): Promise<Bytes> {
  const base = await crypto.subtle.importKey("raw", ikm as Bytes, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: typeof salt === "string" ? utf8(salt) : (salt as Bytes), info: utf8(info) },
    base,
    length * 8,
  );
  return new Uint8Array(bits);
}

export async function sha256(data: Uint8Array): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", data as Bytes));
}
