/** Device key: non-extractable ECDSA P-256 used to sign request proofs (crypto-spec §5). */
import { b64u, concat, lp, utf8 } from "../crypto/bytes.ts";

export interface DeviceKey {
  /** Non-extractable; can be persisted in IndexedDB via structured clone. */
  privateKey: CryptoKey;
  jwk: { kty: "EC"; crv: "P-256"; x: string; y: string };
}

export async function generateDeviceKey(): Promise<DeviceKey> {
  const kp = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"])) as CryptoKeyPair;
  const j = (await crypto.subtle.exportKey("jwk", kp.publicKey)) as JsonWebKey;
  return { privateKey: kp.privateKey, jwk: { kty: "EC", crv: "P-256", x: j.x!, y: j.y! } };
}

export async function sha256b64u(s: string): Promise<string> {
  return b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(s))));
}

export async function jwkThumbprint(jwk: DeviceKey["jwk"]): Promise<string> {
  return sha256b64u(JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y }));
}

export async function signProof(key: DeviceKey, method: string, url: string, token: string, iat = Math.floor(Date.now() / 1000)): Promise<string> {
  const u = new URL(url);
  const msg = concat(lp("paopass/v1/proof"), lp(method.toUpperCase()), lp(u.pathname + u.search), lp(String(iat)), lp(await sha256b64u(token)));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key.privateKey, msg));
  return `${iat}.${b64u(sig)}`;
}
