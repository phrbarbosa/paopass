import type { AppEnv } from "../env.ts";

export const VERSION = "0.2.0";
export const MIN_CLIENT = "0.1.0";
const DEFAULT_SECURITY_CONTACT = "https://github.com/phrbarbosa/paopass/security/advisories/new";
const MIN_OPAQUE_SETUP_CHARS = 100;
const MIN_TOKEN_KEY_BYTES = 32;

function parseUrl(s: string): URL | null {
  try {
    return new URL(s);
  } catch {
    return null;
  }
}

export function isLocalOrigin(origin: string): boolean {
  const u = parseUrl(origin);
  return !!u && u.protocol === "http:" && u.hostname === "localhost";
}

export function isHttpsOrigin(origin: string): boolean {
  return parseUrl(origin)?.protocol === "https:";
}

function base64urlBytes(s: string): number {
  return /^[A-Za-z0-9_-]*$/.test(s) ? Math.floor((s.length * 3) / 4) : 0;
}

let checked: { key: string; problem: string | null } | undefined;

/** A human-readable reason why this instance must not serve the API, or null when it may. */
export function configProblem(env: AppEnv): string | null {
  const origin = env.INSTANCE_ORIGIN ?? "";
  const setup = env.OPAQUE_SERVER_SETUP ?? "";
  const tokenKey = env.TOKEN_KEY ?? "";
  const chOrigin = (env.CHALLENGE_ORIGIN ?? "").trim();
  const chSecret = !!env.TURNSTILE_SECRET?.trim();
  const key = `${origin}\n${setup.length}\n${tokenKey.length}\n${base64urlBytes(tokenKey)}\n${env.TOKEN_KEY_PREVIOUS?.length ?? 0}\n${chOrigin}\n${chSecret}`;
  if (checked?.key === key) return checked.problem;
  let problem: string | null = null;
  const chUrl = parseUrl(chOrigin);
  if (!isHttpsOrigin(origin) && !isLocalOrigin(origin)) {
    problem = "INSTANCE_ORIGIN must be an https:// origin (plain http is only allowed for http://localhost during development).";
  } else if (setup.length < MIN_OPAQUE_SETUP_CHARS) {
    problem = "The OPAQUE_SERVER_SETUP secret is missing or too short. Generate it with the setup script.";
  } else if (base64urlBytes(tokenKey) < MIN_TOKEN_KEY_BYTES) {
    problem = "The TOKEN_KEY secret is missing or shorter than 32 bytes (base64url). Generate it with the setup script.";
  } else if (env.TOKEN_KEY_PREVIOUS?.trim() && base64urlBytes(env.TOKEN_KEY_PREVIOUS.trim()) < MIN_TOKEN_KEY_BYTES) {
    problem = "TOKEN_KEY_PREVIOUS is set but shorter than 32 bytes (base64url). Set it to the old TOKEN_KEY or delete it.";
  } else if (chOrigin && !chSecret) {
    // A challenge origin without its secret must not silently mean "no bot protection". (The
    // secret alone does nothing: that is how the setup script enables and disables the feature
    // without an outage, uploading the secret before the deploy that sets CHALLENGE_ORIGIN.)
    problem = "CHALLENGE_ORIGIN is set but the TURNSTILE_SECRET secret is missing. Upload it or clear CHALLENGE_ORIGIN.";
  } else if (
    chOrigin &&
    (!chUrl ||
      chUrl.origin !== chOrigin ||
      !/^[a-z0-9.-]+$/.test(chUrl.hostname) ||
      !(isHttpsOrigin(chOrigin) || (isLocalOrigin(origin) && isLocalOrigin(chOrigin))))
  ) {
    problem = "CHALLENGE_ORIGIN must be an https:// origin such as https://verify.example.com (no path).";
  } else if (chOrigin && chUrl?.origin === parseUrl(origin)?.origin) {
    // The point of the challenge page is that Turnstile's script never runs in the vault's origin.
    problem = "CHALLENGE_ORIGIN must be a different hostname from INSTANCE_ORIGIN.";
  }
  checked = { key, problem };
  return problem;
}

export const instanceName = (env: AppEnv) => (env.INSTANCE_NAME ?? "").trim() || "PaoPass";
export const requireTwoFactor = (env: AppEnv) => (env.REQUIRE_2FA ?? "").trim().toLowerCase() === "true";

export function securityContact(env: AppEnv): string {
  const c = (env.SECURITY_CONTACT ?? "").trim() || DEFAULT_SECURITY_CONTACT;
  return /^[^@\s:]+@[^@\s]+$/.test(c) ? `mailto:${c}` : c;
}

export function sessionMaxMs(env: AppEnv): number {
  const days = Number(env.SESSION_MAX_DAYS ?? 90);
  return (Number.isFinite(days) && days >= 1 ? Math.min(days, 3650) : 90) * 24 * 3600 * 1000;
}
