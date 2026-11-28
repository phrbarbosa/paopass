import type { MiddlewareHandler } from "hono";
import type { HonoEnv } from "../env.ts";
import { requireTwoFactor } from "./config.ts";
import { ApiError } from "./errors.ts";
import { consumeProof, verifyProof } from "./proof.ts";
import { enforceAccount } from "./ratelimit.ts";
import { type AccessClaims, verifyAccessToken } from "./tokens.ts";
import { now } from "./util.ts";

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
/** With REQUIRE_2FA, an account without a second factor may still read, sync and manage itself. */
const ALLOWED_WITHOUT_2FA = ["/api/v1/account", "/api/v1/auth/", "/api/v1/sync", "/api/v1/realtime/"];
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
    `SELECT u.role, (EXISTS (SELECT 1 FROM twofa t WHERE t.user_id = u.id)
                     OR EXISTS (SELECT 1 FROM webauthn_credentials w WHERE w.user_id = u.id)) AS second_factor
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND u.disabled_at IS NULL`,
  )
    .bind(claims.sid, now())
    .first<{ role: AccessClaims["role"]; second_factor: number }>();
  if (!live) throw new ApiError("unauthorized", "session ended");
  const mutating = MUTATING.has(c.req.method);
  if (mutating && !live.second_factor && requireTwoFactor(c.env) && !ALLOWED_WITHOUT_2FA.some((p) => c.req.path.startsWith(p))) {
    throw new ApiError("twofa_required", "this instance requires two-factor authentication: set it up in Settings first");
  }
  if (mutating && !READ_ONLY_POSTS.has(c.req.path)) await consumeProof(c.env.DB, c.req.raw);
  // Role comes from the database so a demotion also applies immediately.
  c.set("auth", { userId: claims.sub, sessionId: claims.sid, deviceId: claims.did, role: live.role });
  await next();
};

export const requireAdmin: MiddlewareHandler<HonoEnv> = async (c, next) => {
  const role = c.get("auth").role;
  if (role !== "owner" && role !== "admin") throw new ApiError("forbidden", "admin only");
  await next();
};
