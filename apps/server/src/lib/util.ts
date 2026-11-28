import { b64u, concat, equalBytes, fromB64u, lp, utf8 } from "@paopass/core";

export const now = () => Date.now();

/** Constant-time string comparison (for tokens, codes and hashes). */
export function timingSafeEqual(a: string, b: string): boolean {
  return equalBytes(utf8(a), utf8(b));
}

export function randomToken(bytes = 32): string {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return b64u(b);
}

export async function sha256b64u(s: string | Uint8Array): Promise<string> {
  const data = typeof s === "string" ? utf8(s) : s;
  return b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", data)));
}

/** RFC 7638 JWK thumbprint for an EC public key. */
export async function jwkThumbprint(jwk: { crv: string; kty: string; x: string; y: string }): Promise<string> {
  return sha256b64u(JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y }));
}

export async function hmacKey(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function hmac(key: CryptoKey, ...parts: (string | Uint8Array)[]): Promise<Uint8Array> {
  const msg = concat(...parts.map((p) => lp(p)));
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
}

/** Deterministic, uniformly-random-looking UUIDv4 from bytes (used for decoy user ids). */
export function uuidFromBytes(b: Uint8Array): string {
  const h = [...b.subarray(0, 16)].map((x) => x.toString(16).padStart(2, "0"));
  h[6] = "4" + h[6]!.slice(1);
  h[8] = ((parseInt(h[8]!, 16) & 0x3f) | 0x80).toString(16);
  const s = h.join("");
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20, 32)}`;
}

export function clientIp(req: Request): string {
  return req.headers.get("CF-Connecting-IP") ?? "unknown";
}

export { b64u, fromB64u, utf8 };
