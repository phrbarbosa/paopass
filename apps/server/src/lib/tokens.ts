/**
 * Stateless server-side tokens:
 *  - access tokens: HMAC-SHA256, 5 min, carry the device public key so every request can be
 *    proof-checked without a database read (crypto-spec §5);
 *  - tickets: AES-256-GCM sealed short-lived state (OPAQUE login state, registration state),
 *    so the multi-step flows need no database writes.
 */
import { aad, concat, decrypt, encrypt, fromUtf8, hkdf, importKey, lp } from "@paopass/core";
import type { AppEnv } from "../env.ts";
import { ApiError } from "./errors.ts";
import { b64u, fromB64u, hmac, hmacKey, utf8 } from "./util.ts";

export const ACCESS_TTL_S = 300;
export const REFRESH_TTL_MS = 30 * 24 * 3600 * 1000;

interface Keys {
  access: CryptoKey;
  ticket: CryptoKey;
  decoy: CryptoKey;
  atRest: CryptoKey;
}
let cache: { secret: string; keys: Promise<Keys> } | undefined;

export function keys(env: AppEnv): Promise<Keys> {
  if (!env.TOKEN_KEY) throw new Error("TOKEN_KEY secret is not configured");
  if (cache?.secret !== env.TOKEN_KEY) {
    const root = fromB64u(env.TOKEN_KEY);
    if (root.length < 32) throw new Error("TOKEN_KEY must be at least 32 bytes");
    cache = {
      secret: env.TOKEN_KEY,
      keys: (async () => ({
        access: await hmacKey(await hkdf(root, "paopass", "paopass/v1/server/access-token")),
        ticket: await importKey(await hkdf(root, "paopass", "paopass/v1/server/ticket")),
        decoy: await hmacKey(await hkdf(root, "paopass", "paopass/v1/server/decoy")),
        atRest: await importKey(await hkdf(root, "paopass", "paopass/v1/server/at-rest")),
      }))(),
    };
  }
  return cache.keys;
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
  const body = b64u(utf8(JSON.stringify({ ...claims, exp: Math.floor(Date.now() / 1000) + ACCESS_TTL_S })));
  const mac = await hmac((await keys(env)).access, "paopass/v1/access", body);
  return `pp1.${body}.${b64u(mac)}`;
}

export async function verifyAccessToken(env: AppEnv, token: string): Promise<AccessClaims> {
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "pp1") throw new ApiError("unauthorized", "malformed token");
  const [, body, mac] = parts as [string, string, string];
  let macBytes: Uint8Array;
  try {
    macBytes = fromB64u(mac);
  } catch {
    throw new ApiError("unauthorized", "malformed token");
  }
  const msg = concat(lp("paopass/v1/access"), lp(body));
  const ok = await crypto.subtle.verify("HMAC", (await keys(env)).access, macBytes as Uint8Array<ArrayBuffer>, msg);
  if (!ok) throw new ApiError("unauthorized", "invalid token");
  const claims = JSON.parse(fromUtf8(fromB64u(body))) as AccessClaims;
  if (typeof claims.exp !== "number" || claims.exp * 1000 < Date.now()) throw new ApiError("unauthorized", "token expired");
  return claims;
}

export async function sealTicket(env: AppEnv, purpose: string, payload: object, ttlMs: number): Promise<string> {
  const pt = utf8(JSON.stringify({ ...payload, exp: Date.now() + ttlMs }));
  return b64u(await encrypt((await keys(env)).ticket, pt, aad("server-ticket", purpose)));
}

export async function openTicket<T>(env: AppEnv, purpose: string, ticket: string): Promise<T> {
  try {
    const pt = await decrypt((await keys(env)).ticket, fromB64u(ticket), aad("server-ticket", purpose));
    const obj = JSON.parse(fromUtf8(pt)) as T & { exp: number };
    if (obj.exp < Date.now()) throw new Error("expired");
    return obj;
  } catch {
    throw new ApiError("unauthorized", "invalid or expired ticket");
  }
}

/** Server-side encryption at rest for the few secrets the server itself must use (TOTP). */
export async function sealAtRest(env: AppEnv, purpose: string, data: Uint8Array): Promise<string> {
  return b64u(await encrypt((await keys(env)).atRest, data, aad("server-at-rest", purpose)));
}

export async function openAtRest(env: AppEnv, purpose: string, box: string): Promise<Uint8Array> {
  return decrypt((await keys(env)).atRest, fromB64u(box), aad("server-at-rest", purpose));
}
