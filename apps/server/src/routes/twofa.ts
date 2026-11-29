/** TOTP second factor (required when logging in from a new device) + single-use recovery codes. */
import { Hono } from "hono";
import * as v from "valibot";
import { base32Decode, hotp } from "@paopass/core";
import type { AppEnv, HonoEnv } from "../env.ts";
import { alertUser } from "../lib/alerts.ts";
import { auditBatch, AuditLog, auditStmt } from "../lib/audit.ts";
import { ApiError } from "../lib/errors.ts";
import { LIMITS, enforce } from "../lib/ratelimit.ts";
import { b64u, json } from "../lib/schema.ts";
import { openAtRest, openTicket, sealAtRest, sealTicket } from "../lib/tokens.ts";
import { now, sha256b64u, timingSafeEqual, utf8 } from "../lib/util.ts";
import { requireFreshAuth } from "./reauth.ts";

const STEP = 30;
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const RC = "abcdefghjkmnpqrstuvwxyz23456789";

function randomBase32(n: number) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return [...b].map((x) => B32[x & 31]).join("");
}
function recoveryCode() {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  const s = [...b].map((x) => RC[x % RC.length]).join("");
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
}

export async function hasTotp(env: AppEnv, userId: string): Promise<boolean> {
  return !!(await env.DB.prepare("SELECT 1 AS x FROM twofa WHERE user_id = ?").bind(userId).first());
}

/** TOTP or at least one WebAuthn credential. */
export async function hasSecondFactor(env: AppEnv, userId: string): Promise<boolean> {
  const r = await env.DB.prepare(
    "SELECT EXISTS (SELECT 1 FROM twofa WHERE user_id = ?1) OR EXISTS (SELECT 1 FROM webauthn_credentials WHERE user_id = ?1) AS x",
  )
    .bind(userId)
    .first<number>("x");
  return r === 1;
}

async function totpMatches(secretB32: string, code: string, notBeforeStep: number): Promise<number | null> {
  const t = Math.floor(Date.now() / 1000 / STEP);
  const secret = base32Decode(secretB32);
  for (const step of [t - 1, t, t + 1]) {
    if (step <= notBeforeStep) continue;
    if (timingSafeEqual(await hotp({ secret, algorithm: "SHA-1", digits: 6 }, step), code)) return step;
  }
  return null;
}

/** Accepts a current TOTP code (each time step once) or an unused recovery code; says which one matched. */
export async function verifySecondFactor(env: AppEnv, userId: string, raw: string): Promise<"totp" | "recovery" | null> {
  const row = await env.DB.prepare("SELECT totp_secret, last_step, recovery_codes FROM twofa WHERE user_id = ?")
    .bind(userId)
    .first<{ totp_secret: string; last_step: number; recovery_codes: string }>();
  if (!row) return null;
  const code = raw.replace(/\s/g, "");
  if (/^\d{6}$/.test(code)) {
    let opened: { data: Uint8Array; stale: boolean };
    try {
      opened = await openAtRest(env, "totp", row.totp_secret);
    } catch {
      // Sealed under a TOKEN_KEY that is no longer configured (TOKEN_KEY_PREVIOUS removed too early).
      throw new ApiError(
        "twofa_reseal_needed",
        "this server can no longer check authenticator-app codes for this account: use a recovery code or a security key, then turn two-factor off and set it up again",
      );
    }
    const step = await totpMatches(new TextDecoder().decode(opened.data), code, row.last_step);
    if (step === null) return null;
    const box = opened.stale ? await sealAtRest(env, "totp", opened.data) : row.totp_secret;
    const r = await env.DB.prepare("UPDATE twofa SET last_step = ?, totp_secret = ? WHERE user_id = ? AND last_step < ?")
      .bind(step, box, userId, step)
      .run();
    return r.meta.changes === 1 ? "totp" : null;
  }
  const hash = await sha256b64u(code.toLowerCase());
  const codes = JSON.parse(row.recovery_codes) as string[];
  // Constant-time membership test (the stored values are hashes, but keep the comparison uniform).
  if (!codes.reduce((hit, c) => timingSafeEqual(c, hash) || hit, false)) return null;
  const r = await env.DB.prepare("UPDATE twofa SET recovery_codes = ? WHERE user_id = ? AND recovery_codes = ?")
    .bind(JSON.stringify(codes.filter((x) => !timingSafeEqual(x, hash))), userId, row.recovery_codes)
    .run();
  return r.meta.changes === 1 ? "recovery" : null;
}

export const twofa = new Hono<HonoEnv>();

twofa.get("/", async (c) => {
  const row = await c.env.DB.prepare("SELECT enabled_at, recovery_codes FROM twofa WHERE user_id = ?")
    .bind(c.get("auth").userId)
    .first<{ enabled_at: number; recovery_codes: string }>();
  return c.json(
    row
      ? { enabled: true, enabledAt: row.enabled_at, recoveryCodesLeft: (JSON.parse(row.recovery_codes) as string[]).length }
      : { enabled: false },
  );
});

twofa.post("/totp/start", async (c) => {
  const { userId, sessionId } = c.get("auth");
  await requireFreshAuth(c);
  if (await hasTotp(c.env, userId)) throw new ApiError("conflict", "two-factor is already enabled");
  const email = await c.env.DB.prepare("SELECT email FROM users WHERE id = ?").bind(userId).first<string>("email");
  const secret = randomBase32(32); // 160 bits
  const issuer = new URL(c.env.INSTANCE_ORIGIN).hostname;
  const uri = `otpauth://totp/${encodeURIComponent(`PaoPass (${issuer})`)}:${encodeURIComponent(email ?? "")}?secret=${secret}&issuer=${encodeURIComponent(`PaoPass (${issuer})`)}&period=${STEP}&digits=6&algorithm=SHA1`;
  const ticket = await sealTicket(c.env, "2fa-enroll", { uid: userId, sid: sessionId, secret }, 10 * 60_000);
  return c.json({ uri, secret, ticket });
});

const Confirm = v.strictObject({ ticket: b64u(2000), code: v.pipe(v.string(), v.regex(/^\d{6}$/)) });

twofa.post("/totp/confirm", async (c) => {
  const { userId, sessionId, deviceId } = c.get("auth");
  await enforce(c.env, "2fa:manage", userId, LIMITS.twoFactorManage, { req: c.req.raw, userId });
  const body = await json(c.req.raw, Confirm);
  const t = await openTicket<{ uid: string; sid?: string; secret: string }>(c.env, "2fa-enroll", body.ticket);
  // Bound to the session that passed the step-up check in /totp/start.
  if (t.uid !== userId || t.sid !== sessionId) throw new ApiError("forbidden", "ticket belongs to another session");
  const step = await totpMatches(t.secret, body.code, 0);
  if (step === null) throw new ApiError("bad_request", "code does not match; check the device clock");
  const codes = Array.from({ length: 10 }, recoveryCode);
  const hashes = await Promise.all(codes.map((x) => sha256b64u(x)));
  try {
    await auditBatch(c.env, [
      c.env.DB.prepare("INSERT INTO twofa (user_id, totp_secret, last_step, recovery_codes, enabled_at) VALUES (?, ?, ?, ?, ?)").bind(
        userId,
        await sealAtRest(c.env, "totp", utf8(t.secret)),
        step,
        JSON.stringify(hashes),
        now(),
      ),
      await auditStmt(c.env, c.req.raw, { userId, event: "2fa.enabled", deviceId }),
    ]);
  } catch {
    throw new ApiError("conflict", "two-factor is already enabled");
  }
  return c.json({ recoveryCodes: codes });
});

const Disable = v.strictObject({ code: v.pipe(v.string(), v.maxLength(32)) });

twofa.post("/disable", async (c) => {
  const { userId, deviceId } = c.get("auth");
  await requireFreshAuth(c);
  await enforce(c.env, "2fa:manage", userId, LIMITS.twoFactorManage, { req: c.req.raw, userId });
  const body = await json(c.req.raw, Disable);
  const kind = await verifySecondFactor(c.env, userId, body.code);
  if (!kind) throw new ApiError("unauthorized", "invalid code");
  const log = new AuditLog(c.env, c.req.raw);
  await auditBatch(c.env, [
    ...(kind === "recovery" ? [await log.stmt({ userId, event: "twofa.recovery_code_used", deviceId })] : []),
    c.env.DB.prepare("DELETE FROM twofa WHERE user_id = ?").bind(userId),
    await log.stmt({ userId, event: "2fa.disabled", deviceId }),
  ]);
  alertUser(c, { userId }, "twofa_disabled");
  return c.body(null, 204);
});
