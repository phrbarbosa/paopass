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

/** `body`: the exact request body (string/bytes), undefined for none, or "stream" for streamed uploads. */
export async function signProof(
  key: DeviceKey,
  method: string,
  url: string,
  token: string,
  body?: string | Uint8Array | { stream: true },
  iat = Math.floor(Date.now() / 1000),
): Promise<string> {
  const u = new URL(url);
  const bodyHash =
    body && typeof body === "object" && "stream" in body
      ? "stream"
      : b64u(
          new Uint8Array(
            await crypto.subtle.digest(
              "SHA-256",
              (typeof body === "string" ? utf8(body) : (body ?? new Uint8Array(0))) as Uint8Array<ArrayBuffer>,
            ),
          ),
        );
  const msg = concat(
    lp("paopass/v1/proof"),
    lp(method.toUpperCase()),
    lp(u.pathname + u.search),
    lp(String(iat)),
    lp(await sha256b64u(token)),
    lp(bodyHash),
  );
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key.privateKey, msg));
  return `${iat}.${b64u(sig)}`;
}

/** Proof of possession of the device key at login, bound to the server's login ticket. */
export async function signDeviceLogin(key: DeviceKey, ticket: string, userId: string): Promise<string> {
  const msg = concat(lp("paopass/v1/device-login"), lp(await sha256b64u(ticket)), lp(userId));
  return b64u(new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key.privateKey, msg)));
}
