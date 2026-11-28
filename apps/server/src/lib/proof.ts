/**
 * Device-bound request proofs (crypto-spec §5), DPoP-like:
 *
 *   PP-Proof: <iat>.<b64u(ECDSA-P256-SHA256 signature)>
 *   signed   = "paopass/v1/proof" ‖ lp(METHOD) ‖ lp(path?query) ‖ lp(iat) ‖ lp(sha256(token)) ‖ lp(body)
 *   body     = b64u(sha256(raw body bytes)), or "stream" for streamed attachment uploads
 *
 * `token` is the access token (or the refresh token on /auth/refresh).
 */
import { concat, lp } from "@paopass/core";
import { ApiError } from "./errors.ts";
import { fromB64u, sha256b64u } from "./util.ts";

export const PROOF_MAX_SKEW_S = 30;

export async function proofMessage(method: string, url: string, iat: number, token: string, bodyHash: string): Promise<Uint8Array> {
  const u = new URL(url);
  return concat(
    lp("paopass/v1/proof"),
    lp(method.toUpperCase()),
    lp(u.pathname + u.search),
    lp(String(iat)),
    lp(await sha256b64u(token)),
    lp(bodyHash),
  );
}

/** Hash of the request body for the proof. Streamed attachment uploads sign "stream". */
export async function requestBodyHash(req: Request): Promise<string> {
  if (/\/attachments\//.test(new URL(req.url).pathname) && req.method === "PUT") return "stream";
  return sha256b64u(new Uint8Array(await req.clone().arrayBuffer()));
}

const keyCache = new Map<string, Promise<CryptoKey>>();

function importDeviceKey(x: string, y: string): Promise<CryptoKey> {
  const k = `${x}.${y}`;
  let p = keyCache.get(k);
  if (!p) {
    p = crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x, y, ext: true }, { name: "ECDSA", namedCurve: "P-256" }, false, [
      "verify",
    ]);
    if (keyCache.size > 256) keyCache.clear();
    keyCache.set(k, p);
    p.catch(() => keyCache.delete(k));
  }
  return p;
}

export async function verifyProof(req: Request, token: string, jwk: { x: string; y: string }, bodyHash?: string): Promise<void> {
  const header = req.headers.get("PP-Proof");
  if (!header) throw new ApiError("unauthorized", "missing proof");
  const dot = header.indexOf(".");
  const iat = Number(header.slice(0, dot));
  if (dot < 1 || !Number.isSafeInteger(iat)) throw new ApiError("unauthorized", "malformed proof");
  if (Math.abs(Date.now() / 1000 - iat) > PROOF_MAX_SKEW_S) throw new ApiError("unauthorized", "stale proof");
  let sig: Uint8Array;
  try {
    sig = fromB64u(header.slice(dot + 1));
  } catch {
    throw new ApiError("unauthorized", "malformed proof");
  }
  let key: CryptoKey;
  try {
    key = await importDeviceKey(jwk.x, jwk.y);
  } catch {
    throw new ApiError("unauthorized", "invalid device key");
  }
  const ok = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    sig,
    await proofMessage(req.method, req.url, iat, token, bodyHash ?? (await requestBodyHash(req))),
  );
  if (!ok) throw new ApiError("unauthorized", "invalid proof");
}

/**
 * Single use for proofs of state-changing requests: the hash of the signature is recorded until
 * the proof would be stale anyway, so a captured request can't be replayed within the skew window.
 */
export async function consumeProof(db: D1Database, req: Request): Promise<void> {
  const header = req.headers.get("PP-Proof") ?? "";
  const dot = header.indexOf(".");
  const iat = Number(header.slice(0, dot));
  const jti = await sha256b64u(header.slice(dot + 1));
  if (!(await consumeOnce(db, jti, (iat + PROOF_MAX_SKEW_S + 1) * 1000))) throw new ApiError("unauthorized", "replayed request");
}

/** Records a one-time value (e.g. a WebAuthn challenge) until `exp`; false if it was already used. */
export async function consumeOnce(db: D1Database, id: string, exp: number): Promise<boolean> {
  const r = await db.prepare("INSERT OR IGNORE INTO proof_jti (jti, exp) VALUES (?, ?)").bind(id, exp).run();
  return r.meta.changes === 1;
}
