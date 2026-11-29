import type { MiddlewareHandler } from "hono";
import type { AppEnv, HonoEnv } from "../env.ts";
import { configProblem, isHttpsOrigin, isLocalOrigin } from "./config.ts";
import { ApiError } from "./errors.ts";

const EXTENSION_ORIGIN = /^(chrome-extension|moz-extension|safari-web-extension):\/\//i;
const WEB_ORIGIN = /^https?:\/\//i;
const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const BASE_HEADERS: [string, string][] = [
  ["Cache-Control", "no-store"],
  ["X-Content-Type-Options", "nosniff"],
  ["Referrer-Policy", "no-referrer"],
  ["Cross-Origin-Resource-Policy", "same-origin"],
  ["Cross-Origin-Opener-Policy", "same-origin"],
  ["Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; base-uri 'none'"],
  ["X-Frame-Options", "DENY"],
  ["Permissions-Policy", "camera=(), microphone=(), geolocation=()"],
];
const HSTS = "max-age=63072000; includeSubDomains; preload";

export const securityHeaders: MiddlewareHandler<HonoEnv> = async (c, next) => {
  await next();
  if (c.res.status === 101) return;
  for (const [k, v] of BASE_HEADERS) c.header(k, v);
  if (isHttpsOrigin(c.env.INSTANCE_ORIGIN)) c.header("Strict-Transport-Security", HSTS);
};

export const configGuard: MiddlewareHandler<HonoEnv> = async (c, next) => {
  const problem = configProblem(c.env);
  if (problem && c.req.path !== "/api/v1/health") throw new ApiError("misconfigured", problem);
  await next();
};

/**
 * Serve only the instance's own hostname. Without this, the same Worker answering on
 * <name>.<account>.workers.dev or a preview URL would bypass every WAF / rate-limiting rule the
 * operator configured on the custom domain (and anything else bound to that zone).
 */
export function hostAllowed(env: AppEnv, url: string): boolean {
  if (isLocalOrigin(env.INSTANCE_ORIGIN)) return true;
  const want = originOf(env.INSTANCE_ORIGIN);
  return !!want && new URL(url).host.toLowerCase() === new URL(want).host.toLowerCase();
}

export const hostGuard: MiddlewareHandler<HonoEnv> = async (c, next) => {
  if (!hostAllowed(c.env, c.req.url)) throw new ApiError("misdirected", "this instance is not served on this hostname");
  await next();
};

function originOf(s: string): string | null {
  try {
    return new URL(s).origin;
  } catch {
    return null;
  }
}

export const isExtensionOrigin = (origin: string | undefined) => !!origin && EXTENSION_ORIGIN.test(origin);

function isLoopback(origin: string): boolean {
  const u = new URL(origin);
  return u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
}

/** Same rules for every API request and WebSocket upgrade: the instance itself, an extension, or no Origin. */
export function originAllowed(env: AppEnv, origin: string | undefined, fetchSite: string | undefined): boolean {
  if (isExtensionOrigin(origin)) return true;
  if (origin && WEB_ORIGIN.test(origin)) {
    const o = originOf(origin);
    if (!o) return false;
    const sameInstance = o === originOf(env.INSTANCE_ORIGIN);
    const devLoopback = isLocalOrigin(env.INSTANCE_ORIGIN) && isLoopback(o);
    if (!sameInstance && !devLoopback) return false;
  }
  return (fetchSite ?? "").toLowerCase() !== "cross-site";
}

export const originGuard: MiddlewareHandler<HonoEnv> = async (c, next) => {
  if (!originAllowed(c.env, c.req.header("Origin"), c.req.header("Sec-Fetch-Site"))) {
    throw new ApiError("forbidden_origin", "requests from this origin are not allowed");
  }
  await next();
};

/** PUT /api/v1/vaults/:vid/attachments/:aid streams ciphertext, not JSON (and skips the JSON body limit). */
export function isAttachmentUpload(method: string, path: string): boolean {
  const p = path.split("/");
  return (
    method === "PUT" && p.length === 7 && p[1] === "api" && p[2] === "v1" && p[3] === "vaults" && p[5] === "attachments" && !!p[4] && !!p[6]
  );
}

function hasBody(req: Request): boolean {
  return req.body !== null && req.headers.get("Content-Length") !== "0";
}

export const contentTypeGuard: MiddlewareHandler<HonoEnv> = async (c, next) => {
  if (!READ_METHODS.has(c.req.method) && hasBody(c.req.raw)) {
    const type = (c.req.header("Content-Type") ?? "").split(";")[0]!.trim().toLowerCase();
    const expected = isAttachmentUpload(c.req.method, c.req.path) ? "application/octet-stream" : "application/json";
    if (type !== expected) throw new ApiError("unsupported_media_type", `Content-Type must be ${expected}`);
  }
  await next();
};
