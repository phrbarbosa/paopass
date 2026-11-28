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
import { isAttachmentUpload } from "./guards.ts";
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
  if (isAttachmentUpload(req.method, new URL(req.url).pathname)) return "stream";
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

/** Order of the P-256 group. */
const P256_N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

/**
 * Canonical form of a raw (IEEE P1363) P-256 signature: r ‖ min(s, n − s). ECDSA signatures are
 * malleable, (r, s) and (r, n − s) both verify, and base64url can spell the same bytes more than
 * one way, so the replay cache must not be keyed on the header text.
 */
export function canonicalSignature(sig: Uint8Array): Uint8Array {
  if (sig.length !== 64) return sig;
  let s = 0n;
  for (const b of sig.subarray(32)) s = (s << 8n) | BigInt(b);
  const low = s > P256_N / 2n ? P256_N - s : s;
  const out = new Uint8Array(64);
  out.set(sig.subarray(0, 32));
  let x = low;
  for (let i = 63; i >= 32; i--) {
    out[i] = Number(x & 0xffn);
    x >>= 8n;
  }
  return out;
}

/**
 * Single use for proofs of state-changing requests: the canonical signature is recorded until
 * the proof would be stale anyway, so a captured request can't be replayed within the skew
 * window, not even with the signature's malleable twin. Call after verifyProof.
 */
export async function consumeProof(db: D1Database, req: Request): Promise<void> {
  const header = req.headers.get("PP-Proof") ?? "";
  const dot = header.indexOf(".");
  const iat = Number(header.slice(0, dot));
  let sig: Uint8Array;
  try {
    sig = fromB64u(header.slice(dot + 1));
  } catch {
    throw new ApiError("unauthorized", "malformed proof");
  }
  const jti = await sha256b64u(concat(lp("paopass/v1/proof-jti"), canonicalSignature(sig)));
  if (!(await consumeOnce(db, jti, (iat + PROOF_MAX_SKEW_S + 1) * 1000))) throw new ApiError("unauthorized", "replayed request");
}

/** Records a one-time value (e.g. a WebAuthn challenge) until `exp`; false if it was already used. */
export async function consumeOnce(db: D1Database, id: string, exp: number): Promise<boolean> {
  const r = await db.prepare("INSERT OR IGNORE INTO proof_jti (jti, exp) VALUES (?, ?)").bind(id, exp).run();
  return r.meta.changes === 1;
}
