import { Hono } from "hono";
import type { HonoEnv } from "../env.ts";
import { requireAuth } from "../lib/auth.ts";
import { ApiError } from "../lib/errors.ts";
import { hub } from "../lib/notify.ts";
import { LIMITS, enforce } from "../lib/ratelimit.ts";
import { openTicket, sealTicket } from "../lib/tokens.ts";

/**
 * Browsers can't set headers on WebSocket requests, so a device first obtains a
 * 60-second ticket through a normal (device-proofed) request, then connects with it.
 */
export const realtime = new Hono<HonoEnv>();

realtime.post("/ticket", requireAuth, async (c) => {
  const a = c.get("auth");
  await enforce(c.env, "realtime:ticket", a.userId, LIMITS.realtimeTicket, { req: c.req.raw, userId: a.userId });
  return c.json({ ticket: await sealTicket(c.env, "realtime", { uid: a.userId, did: a.deviceId }, 60_000) });
});

realtime.get("/connect", async (c) => {
  if (c.req.header("Upgrade") !== "websocket") throw new ApiError("bad_request", "expected websocket");
  const t = await openTicket<{ uid: string; did: string }>(c.env, "realtime", c.req.query("ticket") ?? "");
  const headers = new Headers(c.req.raw.headers);
  headers.set("X-Device-Id", t.did);
  return hub(c.env, t.uid).fetch(new Request(c.req.raw.url, { headers }));
});
