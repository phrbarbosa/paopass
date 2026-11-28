/**
 * Step-up re-authentication (OPAQUE with password + Secret Key) for the current session.
 * A stolen device that is merely logged in can't change recovery or two-factor settings.
 */
import { Hono, type Context } from "hono";
import * as v from "valibot";
import type { HonoEnv } from "../env.ts";
import { auditBatch, auditStmt } from "../lib/audit.ts";
import { ApiError } from "../lib/errors.ts";
import { identifiers, opaqueServer } from "../lib/opaque.ts";
import { LIMITS, enforce } from "../lib/ratelimit.ts";
import { b64u, json } from "../lib/schema.ts";
import { openTicket, sealTicket } from "../lib/tokens.ts";
import { now } from "../lib/util.ts";

export const FRESH_MS = 5 * 60_000;

export async function requireFreshAuth(c: Context<HonoEnv>): Promise<void> {
  const r = await c.env.DB.prepare("SELECT reauth_at FROM sessions WHERE id = ?")
    .bind(c.get("auth").sessionId)
    .first<{ reauth_at: number | null }>();
  if (!r?.reauth_at || r.reauth_at < now() - FRESH_MS) throw new ApiError("forbidden", "re-authentication required", { reauth: true });
}

export const reauth = new Hono<HonoEnv>();

reauth.post("/start", async (c) => {
  const { userId, sessionId } = c.get("auth");
  const body = await json(c.req.raw, v.strictObject({ startLoginRequest: b64u(200) }));
  await enforce(c.env, "reauth:start", userId, LIMITS.reauth, { req: c.req.raw, userId });
  const rec = await c.env.DB.prepare("SELECT opaque_record FROM users WHERE id = ?").bind(userId).first<{ opaque_record: string }>();
  const { o, setup } = await opaqueServer(c.env);
  const { serverLoginState, loginResponse } = o.startLogin({
    serverSetup: setup,
    registrationRecord: rec!.opaque_record,
    startLoginRequest: body.startLoginRequest,
    userIdentifier: userId,
    identifiers: identifiers(c.env, userId),
  });
  const ticket = await sealTicket(c.env, "reauth", { uid: userId, sid: sessionId, st: serverLoginState }, 2 * 60_000);
  return c.json({ loginResponse, ticket, serverIdentifier: c.env.INSTANCE_ORIGIN });
});

reauth.post("/finish", async (c) => {
  const { userId, sessionId, deviceId } = c.get("auth");
  await enforce(c.env, "reauth:finish", userId, LIMITS.reauth, { req: c.req.raw, userId });
  const body = await json(c.req.raw, v.strictObject({ ticket: b64u(2000), finishLoginRequest: b64u(200) }));
  const t = await openTicket<{ uid: string; sid: string; st: string }>(c.env, "reauth", body.ticket);
  if (t.uid !== userId || t.sid !== sessionId) throw new ApiError("forbidden", "ticket belongs to another session");
  const { o } = await opaqueServer(c.env);
  try {
    o.finishLogin({ serverLoginState: t.st, finishLoginRequest: body.finishLoginRequest, identifiers: identifiers(c.env, userId) });
  } catch {
    throw new ApiError("unauthorized", "invalid credentials");
  }
  await auditBatch(c.env, [
    c.env.DB.prepare("UPDATE sessions SET reauth_at = ? WHERE id = ?").bind(now(), sessionId),
    await auditStmt(c.env, c.req.raw, { userId, event: "reauth", deviceId }),
  ]);
  return c.json({ freshUntil: now() + FRESH_MS });
});
