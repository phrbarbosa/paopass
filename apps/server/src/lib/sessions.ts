import type { AppEnv } from "../env.ts";
import { sessionMaxMs } from "./config.ts";
import { REFRESH_TTL_MS, issueAccessToken, ACCESS_TTL_S } from "./tokens.ts";
import { now, randomToken, sha256b64u } from "./util.ts";

export interface IssuedSession {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  sessionId: string;
  deviceId: string;
}

/** Statements that create a session; caller batches them with its own writes. */
export async function newSession(
  env: AppEnv,
  p: { userId: string; deviceId: string; role: "owner" | "admin" | "member"; jwk: { x: string; y: string } },
): Promise<{ stmt: D1PreparedStatement; issued: IssuedSession }> {
  const sessionId = crypto.randomUUID();
  const refreshToken = "ppr1." + randomToken(32);
  const t = now();
  const stmt = env.DB.prepare(
    "INSERT INTO sessions (id, user_id, device_id, refresh_hash, created_at, last_used_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).bind(sessionId, p.userId, p.deviceId, await sha256b64u(refreshToken), t, t, t + Math.min(REFRESH_TTL_MS, sessionMaxMs(env)));
  const accessToken = await issueAccessToken(env, {
    sub: p.userId,
    sid: sessionId,
    did: p.deviceId,
    role: p.role,
    x: p.jwk.x,
    y: p.jwk.y,
  });
  return { stmt, issued: { accessToken, refreshToken, expiresIn: ACCESS_TTL_S, sessionId, deviceId: p.deviceId } };
}
