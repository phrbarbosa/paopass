import type { MiddlewareHandler } from "hono";
import type { HonoEnv } from "../env.ts";
import { ApiError } from "./errors.ts";
import { consumeProof, verifyProof } from "./proof.ts";
import { enforceAccount } from "./ratelimit.ts";
import { type AccessClaims, verifyAccessToken } from "./tokens.ts";
import { now } from "./util.ts";

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
/** POSTs that change nothing: replaying them returns only ciphertext the caller already gets. */
const READ_ONLY_POSTS = new Set(["/api/v1/sync"]);

/** Requires `Authorization: PP <access token>` plus a valid `PP-Proof` from the bound device. */
export const requireAuth: MiddlewareHandler<HonoEnv> = async (c, next) => {
  if (c.get("auth")) return next();
  const h = c.req.header("Authorization");
  if (!h?.startsWith("PP ")) throw new ApiError("unauthorized", "missing token");
  const token = h.slice(3);
  const claims = await verifyAccessToken(c.env, token);
  await verifyProof(c.req.raw, token, claims);
  await enforceAccount(c.env, claims.sub);
  // Revocation (device revoked, logout, recovery, account disabled) and the absolute session
  // lifetime take effect immediately, not when the 5-minute access token expires.
  const live = await c.env.DB.prepare(
    `SELECT u.role FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND u.disabled_at IS NULL`,
  )
    .bind(claims.sid, now())
    .first<{ role: AccessClaims["role"] }>();
  if (!live) throw new ApiError("unauthorized", "session ended");
  if (MUTATING.has(c.req.method) && !READ_ONLY_POSTS.has(c.req.path)) await consumeProof(c.env.DB, c.req.raw);
  // Role comes from the database so a demotion also applies immediately.
  c.set("auth", { userId: claims.sub, sessionId: claims.sid, deviceId: claims.did, role: live.role });
  await next();
};

export const requireAdmin: MiddlewareHandler<HonoEnv> = async (c, next) => {
  const role = c.get("auth").role;
  if (role !== "owner" && role !== "admin") throw new ApiError("forbidden", "admin only");
  await next();
};
