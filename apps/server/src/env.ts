/** Bindings from wrangler.jsonc plus secrets (not visible to `wrangler types`). */
export interface AppEnv extends Env {
  /** OPAQUE server setup (createSetup()); rotating it invalidates every registration. */
  OPAQUE_SERVER_SETUP: string;
  /** 32 random bytes, b64u. HMAC key for access tokens and AEAD key for login tickets. */
  TOKEN_KEY: string;
  /** One-time token that allows creating the first (owner) account. */
  /** Remove the secret after the owner account exists; the code treats empty as disabled. */
  BOOTSTRAP_TOKEN: string;
}

export interface AuthContext {
  userId: string;
  sessionId: string;
  deviceId: string;
  role: "owner" | "admin" | "member";
}

export type HonoEnv = { Bindings: AppEnv; Variables: { auth: AuthContext } };
