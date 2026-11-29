/**
 * Bot protection for the unauthenticated endpoints that cost Durable Object / D1 / OPAQUE work
 * (risk R13): a Cloudflare Turnstile token, obtained on the separate challenge origin
 * (apps/challenge) and sent in the `PP-Challenge` header, verified with Siteverify.
 *
 * Off unless both CHALLENGE_ORIGIN and TURNSTILE_SECRET are set (configProblem refuses an origin
 * without its secret). Callers run it after the cheap request validation and before any Durable
 * Object or D1 call, so a request without a valid token costs nothing but the Worker request.
 */
import type { Context } from "hono";
import type { AppEnv, HonoEnv } from "../env.ts";
import { ApiError } from "./errors.ts";

export type ChallengeAction = "login" | "register" | "recover" | "send";

export const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export const CHALLENGE_HEADER = "PP-Challenge";
const MAX_TOKEN_CHARS = 2048;
const SITEVERIFY_TIMEOUT_MS = 10_000;
/**
 * Cloudflare's documented test secrets (always pass / always fail / "token already spent"). Their
 * answers carry hostname "example.com" and no action, so only for them those two checks are skipped.
 */
const TEST_SECRETS = new Set([
  "1x0000000000000000000000000000000AA",
  "2x0000000000000000000000000000000AA",
  "3x0000000000000000000000000000000AA",
]);
/** Siteverify error codes that mean the operator's configuration, not the visitor, is at fault. */
const OPERATOR_ERRORS = new Set(["missing-input-secret", "invalid-input-secret", "internal-error"]);

/** The challenge page's origin when bot protection is on, else null. */
export function challengeOrigin(env: AppEnv): string | null {
  const origin = (env.CHALLENGE_ORIGIN ?? "").trim();
  return origin && env.TURNSTILE_SECRET?.trim() ? origin : null;
}

interface SiteverifyResult {
  success?: unknown;
  action?: unknown;
  hostname?: unknown;
  "error-codes"?: unknown;
}

async function siteverify(env: AppEnv, token: string, req: Request): Promise<SiteverifyResult> {
  const ip = req.headers.get("CF-Connecting-IP")?.trim();
  let res: Response;
  try {
    res = await fetch(SITEVERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        secret: env.TURNSTILE_SECRET!.trim(),
        response: token,
        ...(ip ? { remoteip: ip } : {}),
        idempotency_key: crypto.randomUUID(),
      }),
      signal: AbortSignal.timeout(SITEVERIFY_TIMEOUT_MS),
    });
  } catch {
    throw new ApiError("challenge_unavailable", "the bot check can't be verified right now; try again in a moment");
  }
  if (res.status >= 500 || res.status === 429) {
    throw new ApiError("challenge_unavailable", "the bot check can't be verified right now; try again in a moment");
  }
  try {
    return (await res.json()) as SiteverifyResult;
  } catch {
    throw new ApiError("challenge_unavailable", "the bot check can't be verified right now; try again in a moment");
  }
}

/**
 * Throws unless the request carries a valid Turnstile token for this action (no-op when bot
 * protection is off). Fails closed: Siteverify unreachable → 503, never a pass.
 */
export async function requireChallenge(c: Context<HonoEnv>, action: ChallengeAction): Promise<void> {
  const origin = challengeOrigin(c.env);
  if (!origin) return;
  const token = c.req.header(CHALLENGE_HEADER)?.trim() ?? "";
  if (!token) {
    throw new ApiError("challenge_required", "complete the bot check and try again", { challenge: { origin, action } });
  }
  if (token.length > MAX_TOKEN_CHARS) throw new ApiError("challenge_failed", "the bot check failed; try again");
  const r = await siteverify(c.env, token, c.req.raw);
  const codes = Array.isArray(r["error-codes"]) ? r["error-codes"].filter((x): x is string => typeof x === "string") : [];
  if (r.success !== true && codes.some((code) => OPERATOR_ERRORS.has(code))) {
    console.error(`turnstile: siteverify refused the server's request (${codes.join(", ")}); check TURNSTILE_SECRET`);
    throw new ApiError("challenge_unavailable", "the bot check can't be verified right now; try again in a moment");
  }
  const test = TEST_SECRETS.has(c.env.TURNSTILE_SECRET!.trim());
  const ok =
    r.success === true &&
    (test ||
      (r.action === action && typeof r.hostname === "string" && r.hostname.toLowerCase() === new URL(origin).hostname.toLowerCase()));
  if (!ok) throw new ApiError("challenge_failed", "the bot check failed; try again");
}
