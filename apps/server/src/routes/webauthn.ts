/**
 * WebAuthn as a second factor for logins on new devices. The relying party is the instance:
 * RP ID = hostname of INSTANCE_ORIGIN, expected origin = INSTANCE_ORIGIN, so an assertion made
 * on a look-alike domain is useless here. Challenges travel in sealed tickets and are single-use.
 */
import { Hono } from "hono";
import * as v from "valibot";
import {
  type AuthenticationResponseJSON,
  type AuthenticatorTransportFuture,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type { AppEnv, HonoEnv } from "../env.ts";
import { isGuardAbort } from "../lib/account-deletion.ts";
import { alertUser } from "../lib/alerts.ts";
import { auditBatch, auditStmt, writeAudit } from "../lib/audit.ts";
import { instanceName } from "../lib/config.ts";
import { ApiError } from "../lib/errors.ts";
import { consumeOnce } from "../lib/proof.ts";
import { b64u, deviceName, json } from "../lib/schema.ts";
import { openTicket, sealTicket } from "../lib/tokens.ts";
import { b64u as toB64u, fromB64u, now, utf8 } from "../lib/util.ts";
import { requireFreshAuth } from "./reauth.ts";
import { hasSecondFactor } from "./twofa.ts";

const MAX_CREDENTIALS = 10;
const CEREMONY_MS = 5 * 60_000;

const rpId = (env: AppEnv) => new URL(env.INSTANCE_ORIGIN).hostname;

const Transports = v.optional(v.pipe(v.array(v.pipe(v.string(), v.maxLength(32))), v.maxLength(8)));
const Extensions = v.optional(v.record(v.string(), v.unknown()));
const Attachment = v.optional(v.picklist(["platform", "cross-platform"]));
export const RegistrationResponse = v.object({
  id: b64u(1400),
  rawId: b64u(1400),
  type: v.literal("public-key"),
  response: v.object({
    clientDataJSON: b64u(4000),
    attestationObject: b64u(40_000),
    transports: Transports,
    authenticatorData: v.optional(b64u(40_000)),
    publicKey: v.optional(b64u(4000)),
    publicKeyAlgorithm: v.optional(v.number()),
  }),
  authenticatorAttachment: Attachment,
  clientExtensionResults: v.optional(v.record(v.string(), v.unknown()), {}),
});
export const AuthenticationResponse = v.object({
  id: b64u(1400),
  rawId: b64u(1400),
  type: v.literal("public-key"),
  response: v.object({
    clientDataJSON: b64u(4000),
    authenticatorData: b64u(4000),
    signature: b64u(1000),
    userHandle: v.optional(b64u(200)),
  }),
  authenticatorAttachment: Attachment,
  clientExtensionResults: v.optional(Extensions, {}),
});

interface CredentialRow {
  id: string;
  public_key: string;
  counter: number;
  transports: string | null;
}

async function credentialsOf(env: AppEnv, userId: string): Promise<CredentialRow[]> {
  const { results } = await env.DB.prepare("SELECT id, public_key, counter, transports FROM webauthn_credentials WHERE user_id = ?")
    .bind(userId)
    .all<CredentialRow>();
  return results;
}

const transportsOf = (r: CredentialRow) => (r.transports ? (JSON.parse(r.transports) as AuthenticatorTransportFuture[]) : undefined);

/** Assertion options for a login on a new device, or null if the user has no credential. */
export async function webauthnLoginOptions(env: AppEnv, userId: string): Promise<PublicKeyCredentialRequestOptionsJSON | null> {
  const creds = await credentialsOf(env, userId);
  if (!creds.length) return null;
  return generateAuthenticationOptions({
    rpID: rpId(env),
    allowCredentials: creds.map((c) => ({ id: c.id, transports: transportsOf(c) })),
    userVerification: "preferred",
    timeout: CEREMONY_MS,
  });
}

/** Verifies a login assertion against the challenge sealed in the login ticket; enforces the sign counter. */
export async function verifyWebauthnLogin(env: AppEnv, userId: string, challenge: string, raw: unknown): Promise<boolean> {
  const response = v.parse(AuthenticationResponse, raw) as AuthenticationResponseJSON;
  if (!(await consumeOnce(env.DB, `webauthn:${challenge}`, now() + CEREMONY_MS))) return false;
  const row = await env.DB.prepare("SELECT id, public_key, counter, transports FROM webauthn_credentials WHERE id = ? AND user_id = ?")
    .bind(response.id, userId)
    .first<CredentialRow>();
  if (!row) return false;
  let newCounter: number;
  try {
    const r = await verifyAuthenticationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: env.INSTANCE_ORIGIN,
      expectedRPID: rpId(env),
      credential: { id: row.id, publicKey: fromB64u(row.public_key), counter: row.counter, transports: transportsOf(row) },
      requireUserVerification: false,
    });
    if (!r.verified) return false;
    newCounter = r.authenticationInfo.newCounter;
  } catch {
    return false;
  }
  const u = await env.DB.prepare(
    "UPDATE webauthn_credentials SET counter = ?1, last_used_at = ?2 WHERE id = ?3 AND (counter < ?1 OR ?1 = 0)",
  )
    .bind(newCounter, now(), row.id)
    .run();
  return u.meta.changes === 1;
}

interface RegisterTicket {
  uid: string;
  sid: string;
  ch: string;
}

export const webauthn = new Hono<HonoEnv>();

webauthn.get("/", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, name, created_at AS createdAt, last_used_at AS lastUsedAt, backed_up AS backedUp
     FROM webauthn_credentials WHERE user_id = ? ORDER BY created_at`,
  )
    .bind(c.get("auth").userId)
    .all<{ backedUp: number }>();
  return c.json({ credentials: results.map((r) => ({ ...r, backedUp: r.backedUp === 1 })) });
});

webauthn.post("/register/start", async (c) => {
  const { userId, sessionId } = c.get("auth");
  await requireFreshAuth(c);
  const creds = await credentialsOf(c.env, userId);
  if (creds.length >= MAX_CREDENTIALS) throw new ApiError("forbidden", `at most ${MAX_CREDENTIALS} security keys per account`);
  const email = await c.env.DB.prepare("SELECT email FROM users WHERE id = ?").bind(userId).first<string>("email");
  const options = await generateRegistrationOptions({
    rpName: instanceName(c.env),
    rpID: rpId(c.env),
    userName: email ?? userId,
    userID: utf8(userId),
    attestationType: "none",
    excludeCredentials: creds.map((r) => ({ id: r.id, transports: transportsOf(r) })),
    authenticatorSelection: { residentKey: "discouraged", userVerification: "preferred" },
    timeout: CEREMONY_MS,
  });
  const ticket = await sealTicket(
    c.env,
    "webauthn-register",
    { uid: userId, sid: sessionId, ch: options.challenge } satisfies RegisterTicket,
    CEREMONY_MS,
  );
  return c.json({ options, ticket });
});

webauthn.post("/register/finish", async (c) => {
  const { userId, sessionId, deviceId } = c.get("auth");
  await requireFreshAuth(c);
  const body = await json(c.req.raw, v.strictObject({ ticket: b64u(2000), name: deviceName, response: RegistrationResponse }));
  const t = await openTicket<RegisterTicket>(c.env, "webauthn-register", body.ticket);
  if (t.uid !== userId || t.sid !== sessionId) throw new ApiError("forbidden", "ticket belongs to another session");
  if (!(await consumeOnce(c.env.DB, `webauthn:${t.ch}`, now() + CEREMONY_MS))) throw new ApiError("unauthorized", "challenge already used");
  let info;
  try {
    const r = await verifyRegistrationResponse({
      response: body.response as RegistrationResponseJSON,
      expectedChallenge: t.ch,
      expectedOrigin: c.env.INSTANCE_ORIGIN,
      expectedRPID: rpId(c.env),
      requireUserVerification: false,
    });
    if (!r.verified) throw new Error("not verified");
    info = r.registrationInfo;
  } catch {
    throw new ApiError("bad_request", "the security key's response could not be verified");
  }
  const cred = info.credential;
  try {
    await auditBatch(c.env, [
      // Checked at start too, but several ceremonies can be open at once: the cap holds here.
      c.env.DB.prepare(
        "INSERT INTO batch_guard (ok) SELECT 1 WHERE (SELECT COUNT(*) FROM webauthn_credentials WHERE user_id = ?) >= ?",
      ).bind(userId, MAX_CREDENTIALS),
      c.env.DB.prepare(
        `INSERT INTO webauthn_credentials (id, user_id, name, public_key, counter, transports, backed_up, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        cred.id,
        userId,
        body.name,
        toB64u(cred.publicKey),
        cred.counter,
        cred.transports ? JSON.stringify(cred.transports) : null,
        info.credentialBackedUp ? 1 : 0,
        now(),
      ),
      await auditStmt(c.env, c.req.raw, { userId, event: "webauthn.added", deviceId, detail: { name: body.name } }),
    ]);
  } catch (e) {
    if (isGuardAbort(e)) throw new ApiError("forbidden", `at most ${MAX_CREDENTIALS} security keys per account`);
    throw new ApiError("conflict", "this security key is already registered");
  }
  return c.json({ id: cred.id, name: body.name }, 201);
});

webauthn.delete("/:id", async (c) => {
  const { userId, deviceId } = c.get("auth");
  const id = v.parse(b64u(1400), c.req.param("id"));
  await requireFreshAuth(c);
  const r = await c.env.DB.prepare("DELETE FROM webauthn_credentials WHERE id = ? AND user_id = ?").bind(id, userId).run();
  if (r.meta.changes !== 1) throw new ApiError("not_found", "security key not found");
  await writeAudit(c.env, c.req.raw, { userId, event: "webauthn.removed", deviceId });
  if (!(await hasSecondFactor(c.env, userId))) alertUser(c, { userId }, "twofa_disabled");
  return c.body(null, 204);
});
