import type { MiddlewareHandler } from "hono";
import type { HonoEnv } from "../env.ts";
import { ApiError } from "./errors.ts";
import { verifyProof } from "./proof.ts";
import { verifyAccessToken } from "./tokens.ts";

/** Requires `Authorization: PP <access token>` plus a valid `PP-Proof` from the bound device. */
export const requireAuth: MiddlewareHandler<HonoEnv> = async (c, next) => {
  const h = c.req.header("Authorization");
  if (!h?.startsWith("PP ")) throw new ApiError("unauthorized", "missing token");
  const token = h.slice(3);
  const claims = await verifyAccessToken(c.env, token);
  await verifyProof(c.req.raw, token, claims);
  c.set("auth", { userId: claims.sub, sessionId: claims.sid, deviceId: claims.did, role: claims.role });
  await next();
};

export const requireAdmin: MiddlewareHandler<HonoEnv> = async (c, next) => {
  const role = c.get("auth").role;
  if (role !== "owner" && role !== "admin") throw new ApiError("forbidden", "admin only");
  await next();
};
