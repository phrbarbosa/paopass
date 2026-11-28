import { Hono } from "hono";
import type { HonoEnv } from "../env.ts";
import { requireAuth } from "../lib/auth.ts";
import { ApiError } from "../lib/errors.ts";
import { hub } from "../lib/notify.ts";
import { LIMITS, enforce } from "../lib/ratelimit.ts";
import { openTicket, sealTicket } from "../lib/tokens.ts";
import { randomToken } from "../lib/util.ts";

export const REALTIME_PROTOCOL = "paopass.v1";
const TICKET_PROTOCOL_PREFIX = "paopass.ticket.";
const TICKET_TTL_MS = 30_000;

interface RealtimeTicket {
  uid: string;
  did: string;
  jti: string;
  exp: number;
}

/**
 * Browsers can't set headers on WebSocket requests, so a device first obtains a 30-second,
 * single-use ticket through a normal (device-proofed) request, then offers it as a WebSocket
 * subprotocol ("paopass.ticket.<ticket>" next to "paopass.v1"), which keeps it out of URLs and logs.
 */
export const realtime = new Hono<HonoEnv>();

realtime.post("/ticket", requireAuth, async (c) => {
  const a = c.get("auth");
  await enforce(c.env, "realtime:ticket", a.userId, LIMITS.realtimeTicket, { req: c.req.raw, userId: a.userId });
  const ticket = await sealTicket(c.env, "realtime", { uid: a.userId, did: a.deviceId, jti: randomToken(16) }, TICKET_TTL_MS);
  return c.json({ ticket });
});

realtime.get("/connect", async (c) => {
  if (c.req.header("Upgrade") !== "websocket") throw new ApiError("bad_request", "expected websocket");
  const offered = (c.req.header("Sec-WebSocket-Protocol") ?? "").split(",").map((p) => p.trim());
  const raw = offered.find((p) => p.startsWith(TICKET_PROTOCOL_PREFIX))?.slice(TICKET_PROTOCOL_PREFIX.length);
  if (!offered.includes(REALTIME_PROTOCOL) || !raw) throw new ApiError("unauthorized", "missing ticket");
  const t = await openTicket<RealtimeTicket>(c.env, "realtime", raw);
  const headers = new Headers(c.req.raw.headers);
  headers.set("X-Device-Id", t.did);
  headers.set("X-Ticket-Id", t.jti);
  headers.set("X-Ticket-Exp", String(t.exp));
  return hub(c.env, t.uid).fetch(new Request(c.req.raw.url, { headers }));
});
