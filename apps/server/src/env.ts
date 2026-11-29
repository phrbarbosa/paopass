type StringVars =
  | "INSTANCE_ORIGIN"
  | "INSTANCE_NAME"
  | "SECURITY_CONTACT"
  | "SESSION_MAX_DAYS"
  | "REQUIRE_2FA"
  | "ALIAS_DOMAIN"
  | "ALIAS_MAX_PER_USER"
  | "ALERT_FROM"
  | "ATTACHMENT_QUOTA_MB"
  | "CHALLENGE_ORIGIN"
  | "OPAQUE_SERVER_SETUP"
  | "TOKEN_KEY"
  | "BOOTSTRAP_TOKEN";

/** Bindings from wrangler.jsonc plus secrets (not visible to `wrangler types`). */
export interface AppEnv extends Omit<Env, StringVars | "ACCOUNT_LIMITER"> {
  /** Public origin of this instance; bound into OPAQUE, checked against Origin, WebAuthn RP. */
  INSTANCE_ORIGIN: string;
  INSTANCE_NAME?: string;
  SECURITY_CONTACT?: string;
  SESSION_MAX_DAYS?: string;
  REQUIRE_2FA?: string;
  ALIAS_DOMAIN?: string;
  ALIAS_MAX_PER_USER?: string;
  ALERT_FROM?: string;
  ATTACHMENT_QUOTA_MB?: string;
  /**
   * Bot protection (Cloudflare Turnstile), optional: origin of the challenge page (apps/challenge),
   * e.g. https://verify.example.com, and the widget's secret key. The origin without the secret is
   * refused as misconfigured; the secret without the origin does nothing.
   */
  CHALLENGE_ORIGIN?: string;
  TURNSTILE_SECRET?: string;
  /** OPAQUE server setup (createSetup()); rotating it invalidates every registration. */
  OPAQUE_SERVER_SETUP: string;
  /** 32 random bytes, b64u. Root of the access-token, ticket and at-rest keys. */
  TOKEN_KEY: string;
  /** The previous TOKEN_KEY during a rotation: accepted for verification and decryption only. */
  TOKEN_KEY_PREVIOUS?: string;
  /** One-time token that allows creating the first (owner) account. */
  /** Remove the secret after the owner account exists; the code treats empty as disabled. */
  BOOTSTRAP_TOKEN: string;
  /** Workers rate-limiting binding for the general per-account request ceiling (optional). */
  ACCOUNT_LIMITER?: RateLimit;
}

export interface AuthContext {
  userId: string;
  sessionId: string;
  deviceId: string;
  role: "owner" | "admin" | "member";
}

export type HonoEnv = { Bindings: AppEnv; Variables: { auth: AuthContext } };
