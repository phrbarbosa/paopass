/**
 * Stateless server-side tokens:
 *  - access tokens: HMAC-SHA256, 5 min, carry the device public key so every request can be
 *    proof-checked without a database read (crypto-spec §5);
 *  - tickets: AES-256-GCM sealed short-lived state (OPAQUE login state, registration state),
 *    so the multi-step flows need no database writes.
 *
 * Keys derive from TOKEN_KEY. During a rotation TOKEN_KEY_PREVIOUS (the old key) is still
 * accepted for verification and decryption, never for issuing; access tokens name their key (kid).
 */
import { aad, concat, decrypt, encrypt, fromUtf8, hkdf, importKey, lp } from "@paopass/core";
import type { AppEnv } from "../env.ts";
import { ApiError } from "./errors.ts";
import { b64u, fromB64u, hmac, hmacKey, sha256b64u, utf8 } from "./util.ts";

export const ACCESS_TTL_S = 300;
export const REFRESH_TTL_MS = 30 * 24 * 3600 * 1000;
const TOKEN_PREFIX = "pp2";

interface KeyRing {
  kid: string;
  access: CryptoKey;
  ticket: CryptoKey;
  atRest: CryptoKey;
}

const rings = new Map<string, Promise<KeyRing>>();

function ring(secret: string): Promise<KeyRing> {
  let r = rings.get(secret);
  if (!r) {
    const root = fromB64u(secret);
    if (root.length < 32) throw new Error("TOKEN_KEY must be at least 32 bytes");
    r = (async () => ({
      kid: (await sha256b64u(concat(lp("paopass/v1/server/kid"), root))).slice(0, 8),
      access: await hmacKey(await hkdf(root, "paopass", "paopass/v1/server/access-token")),
      ticket: await importKey(await hkdf(root, "paopass", "paopass/v1/server/ticket")),
      atRest: await importKey(await hkdf(root, "paopass", "paopass/v1/server/at-rest")),
    }))();
    if (rings.size >= 4) rings.clear();
    rings.set(secret, r);
  }
  return r;
}

/** The current key ring first, then the previous one (if configured). */
async function keyRings(env: AppEnv): Promise<KeyRing[]> {
  if (!env.TOKEN_KEY) throw new Error("TOKEN_KEY secret is not configured");
  const out = [await ring(env.TOKEN_KEY)];
  const prev = env.TOKEN_KEY_PREVIOUS?.trim();
  if (prev && prev !== env.TOKEN_KEY) out.push(await ring(prev));
  return out;
}

const current = async (env: AppEnv) => (await keyRings(env))[0]!;

let decoy: { secret: string; key: Promise<CryptoKey> } | undefined;

/** Key for decoy user ids. Derived from the OPAQUE setup, which never rotates, so decoys stay stable. */
export function decoyKey(env: AppEnv): Promise<CryptoKey> {
  if (decoy?.secret !== env.OPAQUE_SERVER_SETUP) {
    decoy = {
      secret: env.OPAQUE_SERVER_SETUP,
      key: (async () => hmacKey(await hkdf(utf8(env.OPAQUE_SERVER_SETUP), "paopass", "paopass/v1/server/decoy")))(),
    };
  }
  return decoy.key;
}

export interface AccessClaims {
  sub: string;
  sid: string;
  did: string;
  role: "owner" | "admin" | "member";
  /** Device public key (P-256 x, y). */
  x: string;
  y: string;
  exp: number;
}

export async function issueAccessToken(env: AppEnv, claims: Omit<AccessClaims, "exp">): Promise<string> {
  const k = await current(env);
  const body = b64u(utf8(JSON.stringify({ ...claims, exp: Math.floor(Date.now() / 1000) + ACCESS_TTL_S })));
  const mac = await hmac(k.access, "paopass/v1/access", k.kid, body);
  return `${TOKEN_PREFIX}.${k.kid}.${body}.${b64u(mac)}`;
}

export async function verifyAccessToken(env: AppEnv, token: string): Promise<AccessClaims> {
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== TOKEN_PREFIX) throw new ApiError("unauthorized", "malformed token");
  const [, kid, body, mac] = parts as [string, string, string, string];
  const k = (await keyRings(env)).find((r) => r.kid === kid);
  if (!k) throw new ApiError("unauthorized", "invalid token");
  let macBytes: Uint8Array;
  try {
    macBytes = fromB64u(mac);
  } catch {
    throw new ApiError("unauthorized", "malformed token");
  }
  const msg = concat(lp("paopass/v1/access"), lp(kid), lp(body));
  const ok = await crypto.subtle.verify("HMAC", k.access, macBytes, msg);
  if (!ok) throw new ApiError("unauthorized", "invalid token");
  const claims = JSON.parse(fromUtf8(fromB64u(body))) as AccessClaims;
  if (typeof claims.exp !== "number" || claims.exp * 1000 < Date.now()) throw new ApiError("unauthorized", "token expired");
  return claims;
}

export async function sealTicket(env: AppEnv, purpose: string, payload: object, ttlMs: number): Promise<string> {
  const pt = utf8(JSON.stringify({ ...payload, exp: Date.now() + ttlMs }));
  return b64u(await encrypt((await current(env)).ticket, pt, aad("server-ticket", purpose)));
}

async function openWithAny(keys: CryptoKey[], box: Uint8Array, ad: Uint8Array): Promise<{ data: Uint8Array; index: number }> {
  for (let i = 0; i < keys.length; i++) {
    try {
      return { data: await decrypt(keys[i]!, box, ad), index: i };
    } catch {
      /* try the next key */
    }
  }
  throw new Error("no key opens this box");
}

export async function openTicket<T>(env: AppEnv, purpose: string, ticket: string): Promise<T & { exp: number }> {
  try {
    const keys = (await keyRings(env)).map((r) => r.ticket);
    const { data } = await openWithAny(keys, fromB64u(ticket), aad("server-ticket", purpose));
    const obj = JSON.parse(fromUtf8(data)) as T & { exp: number };
    if (obj.exp < Date.now()) throw new Error("expired");
    return obj;
  } catch {
    throw new ApiError("unauthorized", "invalid or expired ticket");
  }
}

/**
 * Short tag of an account's current credentials (the OPAQUE record, plus anything else the
 * caller names, e.g. the recovery verifier). Tickets carry it, so a ticket minted before a
 * password change or a recovery stops working afterwards.
 */
export function credentialsTag(...parts: (string | null | undefined)[]): Promise<string> {
  return sha256b64u(concat(lp("paopass/v1/server/credentials"), ...parts.map((p) => lp(p ?? ""))));
}

/** Server-side encryption at rest for the few secrets the server itself must use (TOTP). */
export async function sealAtRest(env: AppEnv, purpose: string, data: Uint8Array): Promise<string> {
  return b64u(await encrypt((await current(env)).atRest, data, aad("server-at-rest", purpose)));
}

/** `stale` means the box was sealed under TOKEN_KEY_PREVIOUS: re-seal it while it's in hand. */
export async function openAtRest(env: AppEnv, purpose: string, box: string): Promise<{ data: Uint8Array; stale: boolean }> {
  const keys = (await keyRings(env)).map((r) => r.atRest);
  const { data, index } = await openWithAny(keys, fromB64u(box), aad("server-at-rest", purpose));
  return { data, stale: index > 0 };
}
