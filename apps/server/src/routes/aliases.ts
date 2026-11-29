import { Hono } from "hono";
import * as v from "valibot";
import { EFF_LARGE, randomInt } from "@paopass/core";
import type { AppEnv, HonoEnv } from "../env.ts";
import { writeAudit } from "../lib/audit.ts";
import { ApiError } from "../lib/errors.ts";
import { LIMITS, enforce } from "../lib/ratelimit.ts";
import { aliasAddress, json } from "../lib/schema.ts";
import { now } from "../lib/util.ts";

const CreateAlias = v.strictObject({
  mode: v.picklist(["random", "custom"]),
  /** For custom aliases: a readable prefix, e.g. "netflix". A random suffix is always added. */
  prefix: v.optional(
    v.pipe(v.string(), v.trim(), v.toLowerCase(), v.regex(/^[a-z0-9][a-z0-9._-]{0,31}$/, "use a-z, 0-9, dot, dash or underscore")),
  ),
});
const UpdateAlias = v.strictObject({ enabled: v.boolean() });

const B32 = "abcdefghijkmnpqrstuvwxyz23456789";
const suffix = (n: number) => Array.from({ length: n }, () => B32[randomInt(B32.length)]).join("");

export function aliasDomain(env: AppEnv): string | null {
  const d = (env.ALIAS_DOMAIN ?? "").trim().toLowerCase();
  return d || null;
}

/** An address on the alias domain (or a subdomain of it): never an account e-mail or a forwarding target. */
export function onAliasDomain(env: AppEnv, address: string): boolean {
  const domain = aliasDomain(env);
  const host = address.trim().toLowerCase().split("@").pop() ?? "";
  return !!domain && (host === domain || host.endsWith(`.${domain}`));
}

export function newAliasAddress(domain: string, mode: "random" | "custom", prefix?: string): string {
  const local =
    mode === "custom" && prefix
      ? `${prefix}.${suffix(5)}`
      : `${EFF_LARGE[randomInt(EFF_LARGE.length)]}.${EFF_LARGE[randomInt(EFF_LARGE.length)]}${randomInt(100)}`;
  return `${local}@${domain}`;
}

export const aliases = new Hono<HonoEnv>();

aliases.get("/", async (c) => {
  const { userId } = c.get("auth");
  const { results } = await c.env.DB.prepare(
    `SELECT address, destination, enabled, created_at AS createdAt, forwarded, blocked, last_forwarded_at AS lastForwardedAt
     FROM aliases WHERE user_id = ? ORDER BY created_at DESC`,
  )
    .bind(userId)
    .all<{ enabled: number }>();
  return c.json({ domain: aliasDomain(c.env), aliases: results.map((a) => ({ ...a, enabled: a.enabled === 1 })) });
});

aliases.post("/", async (c) => {
  const { userId } = c.get("auth");
  const domain = aliasDomain(c.env);
  if (!domain) throw new ApiError("forbidden", "aliases are not enabled on this server");
  const body = await json(c.req.raw, CreateAlias);
  await enforce(c.env, "alias:create", userId, LIMITS.aliasCreate, { req: c.req.raw, userId });
  const max = Number(c.env.ALIAS_MAX_PER_USER ?? 500);
  const db = c.env.DB;
  const n = await db.prepare("SELECT COUNT(*) AS n FROM aliases WHERE user_id = ?").bind(userId).first<number>("n");
  if ((n ?? 0) >= max) throw new ApiError("forbidden", `alias limit reached (${max})`);
  const user = await db.prepare("SELECT email FROM users WHERE id = ?").bind(userId).first<{ email: string }>();
  for (let attempt = 0; attempt < 5; attempt++) {
    const address = newAliasAddress(domain, body.mode, body.prefix);
    // The limit is checked again inside the insert, so parallel requests can't overshoot it.
    const r = await db
      .prepare(
        `INSERT OR IGNORE INTO aliases (address, user_id, destination, created_at)
         SELECT ?1, ?2, ?3, ?4 WHERE (SELECT COUNT(*) FROM aliases WHERE user_id = ?2) < ?5`,
      )
      .bind(address, userId, user!.email, now(), max)
      .run();
    if (r.meta.changes === 1) {
      await writeAudit(c.env, c.req.raw, { userId, event: "alias.created", detail: { address } });
      return c.json({ address, destination: user!.email, enabled: true }, 201);
    }
    const held = await db.prepare("SELECT COUNT(*) AS n FROM aliases WHERE user_id = ?").bind(userId).first<number>("n");
    if ((held ?? 0) >= max) throw new ApiError("forbidden", `alias limit reached (${max})`);
  }
  throw new ApiError("conflict", "could not allocate a unique alias, try again");
});

aliases.put("/:address", async (c) => {
  const { userId } = c.get("auth");
  const address = v.parse(aliasAddress, c.req.param("address"));
  const body = await json(c.req.raw, UpdateAlias);
  const r = await c.env.DB.prepare("UPDATE aliases SET enabled = ? WHERE address = ? AND user_id = ?")
    .bind(body.enabled ? 1 : 0, address, userId)
    .run();
  if (r.meta.changes !== 1) throw new ApiError("not_found", "alias not found");
  return c.body(null, 204);
});

aliases.delete("/:address", async (c) => {
  const { userId } = c.get("auth");
  const address = v.parse(aliasAddress, c.req.param("address"));
  const r = await c.env.DB.prepare("DELETE FROM aliases WHERE address = ? AND user_id = ?").bind(address, userId).run();
  if (r.meta.changes !== 1) throw new ApiError("not_found", "alias not found");
  await writeAudit(c.env, c.req.raw, { userId, event: "alias.deleted", detail: { address } });
  return c.body(null, 204);
});

/**
 * Inbound mail (Email Routing catch-all → this Worker). Unknown or disabled aliases are
 * rejected at SMTP time, so senders get a bounce and nothing is stored.
 */
export async function handleEmail(message: ForwardableEmailMessage, env: AppEnv): Promise<void> {
  const to = message.to.trim().toLowerCase();
  const domain = aliasDomain(env);
  if (!domain || !to.endsWith(`@${domain}`)) {
    message.setReject("Address does not exist");
    return;
  }
  const alias = await env.DB.prepare(
    `SELECT a.address, a.destination, a.enabled, u.disabled_at FROM aliases a JOIN users u ON u.id = a.user_id WHERE a.address = ?`,
  )
    .bind(to)
    .first<{ address: string; destination: string; enabled: number; disabled_at: number | null }>();
  // A destination on the alias domain would send the message back to this handler (a loop).
  if (!alias || alias.disabled_at || onAliasDomain(env, alias.destination)) {
    message.setReject("Address does not exist");
    return;
  }
  if (alias.enabled !== 1) {
    await env.DB.prepare("UPDATE aliases SET blocked = blocked + 1 WHERE address = ?").bind(alias.address).run();
    message.setReject("Address does not exist");
    return;
  }
  const headers = new Headers({ "X-PaoPass-Alias": alias.address });
  await message.forward(alias.destination, headers);
  await env.DB.prepare("UPDATE aliases SET forwarded = forwarded + 1, last_forwarded_at = ? WHERE address = ?")
    .bind(Date.now(), alias.address)
    .run();
}
