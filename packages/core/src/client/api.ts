import { type DeviceKey, signProof } from "./device.ts";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly body: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export interface Tokens {
  accessToken: string;
  refreshToken: string;
  /** epoch ms */
  accessExpiresAt: number;
}

/** A bot check the server asks for before an expensive unauthenticated request (Cloudflare Turnstile). */
export interface ChallengeRequest {
  /** Origin of the challenge page to frame, e.g. https://verify.example.com. */
  origin: string;
  /** What the token will be used for: login, register, recover or send. */
  action: string;
}

/** Solves a bot check and resolves with the token (rejects if the person cancels). */
export type ChallengeHandler = (req: ChallengeRequest) => Promise<string>;

export const CHALLENGE_HEADER = "PP-Challenge";
const CHALLENGE_ACTIONS = new Set(["login", "register", "recover", "send"]);

/**
 * The bot check a `challenge_required` error asks for, or null when the body isn't one or names
 * something other than an https (or loopback http) origin and a known action.
 */
export function challengeOf(body: unknown): ChallengeRequest | null {
  const b = body as { error?: unknown; challenge?: { origin?: unknown; action?: unknown } } | null;
  if (!b || b.error !== "challenge_required" || typeof b.challenge !== "object" || !b.challenge) return null;
  const { origin, action } = b.challenge;
  if (typeof origin !== "string" || typeof action !== "string" || !CHALLENGE_ACTIONS.has(action)) return null;
  let u: URL;
  try {
    u = new URL(origin);
  } catch {
    return null;
  }
  const loopback = u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
  if (u.origin !== origin || !/^[a-z0-9.-]+$/.test(u.hostname) || !(u.protocol === "https:" || loopback)) return null;
  return { origin, action };
}

export interface ApiOptions {
  baseUrl: string;
  fetch?: typeof fetch;
  /**
   * Solves a bot check when an unauthenticated request answers `challenge_required`; the
   * request is then sent once more with the token. Without it the error is thrown as is.
   */
  challenge?: ChallengeHandler;
  /** Called whenever tokens rotate so the caller can persist the refresh token. */
  onTokens?: (t: Tokens) => void | Promise<void>;
  /** Called when the session is irrecoverably gone (revoked, reuse detected). */
  onSessionLost?: () => void;
  /**
   * Several contexts can share one device session (web vault tabs, the installed app): each
   * keeps tokens in memory, but the refresh token rotates on every use, and presenting an old one
   * makes the server end the session as stolen. So a refresh runs under `refreshLock` (one
   * context at a time) and first asks `latestRefreshToken` for the newest token any context saved.
   */
  refreshLock?: <T>(fn: () => Promise<T>) => Promise<T>;
  latestRefreshToken?: () => Promise<string | undefined>;
}

/**
 * HTTP client that signs every request with the device key and transparently refreshes
 * the access token. Refreshes are serialized: concurrent refreshes would look like token
 * reuse to the server and revoke the session.
 */
export class Api {
  private tokens: Tokens | undefined;
  private device: DeviceKey | undefined;
  private refreshing: Promise<void> | undefined;
  private readonly f: typeof fetch;

  constructor(private readonly o: ApiOptions) {
    this.f = o.fetch ?? ((...a) => fetch(...a));
  }

  get baseUrl() {
    return this.o.baseUrl.replace(/\/$/, "");
  }

  setSession(device: DeviceKey, tokens: Tokens | undefined) {
    this.device = device;
    this.tokens = tokens;
  }

  clearSession() {
    this.tokens = undefined;
  }

  get hasSession() {
    return !!this.tokens && !!this.device;
  }

  /**
   * Unauthenticated JSON request. If the server asks for a bot check, the challenge handler is
   * called once and the same request is sent again with its token.
   */
  async public<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.raw(method, path, body, {});
    if (res.status === 403 && this.o.challenge) {
      const ch = challengeOf(
        await res
          .clone()
          .json()
          .catch(() => null),
      );
      if (ch) {
        const token = await this.o.challenge(ch);
        return this.parse<T>(await this.raw(method, path, body, { [CHALLENGE_HEADER]: token }));
      }
    }
    return this.parse<T>(res);
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    if (!this.tokens || !this.device) throw new ApiError(401, "unauthorized", "not logged in");
    if (this.tokens.accessExpiresAt - Date.now() < 20_000) await this.refresh();
    let res = await this.authed(method, path, body);
    if (res.status === 401) {
      await this.refresh();
      res = await this.authed(method, path, body);
    }
    return this.parse<T>(res);
  }

  /** Authenticated binary request (attachments). Returns the raw response. */
  async binary(method: string, path: string, body?: Uint8Array, headers: Record<string, string> = {}): Promise<Uint8Array> {
    if (!this.tokens || !this.device) throw new ApiError(401, "unauthorized", "not logged in");
    if (this.tokens.accessExpiresAt - Date.now() < 20_000) await this.refresh();
    const url = this.baseUrl + path;
    const send = async () => {
      const token = this.tokens!.accessToken;
      return this.f(url, {
        method,
        headers: {
          ...headers,
          Authorization: `PP ${token}`,
          "PP-Proof": await signProof(
            this.device!,
            method,
            url,
            token,
            body && method === "PUT" && path.includes("/attachments/") ? { stream: true } : body,
          ),
          ...(body ? { "Content-Type": "application/octet-stream" } : {}),
        },
        body: body as BodyInit | undefined,
      });
    };
    let res = await send();
    if (res.status === 401) {
      await this.refresh();
      res = await send();
    }
    if (!res.ok) await this.parse(res);
    return new Uint8Array(await res.arrayBuffer());
  }

  /**
   * JSON request authenticated by the device key alone: the proof signs `token` (a fixed label
   * for the route) in place of an access token. Used by PIN unlock, while the device is locked.
   */
  async deviceSigned<T>(method: string, path: string, body: unknown, token: string): Promise<T> {
    if (!this.device) throw new ApiError(401, "unauthorized", "no device key");
    const json = JSON.stringify(body);
    const proof = await signProof(this.device, method, this.baseUrl + path, token, json);
    return this.parse<T>(await this.raw(method, path, json, { "PP-Proof": proof }));
  }

  private async authed(method: string, path: string, body: unknown): Promise<Response> {
    const url = this.baseUrl + path;
    const token = this.tokens!.accessToken;
    const json = body === undefined ? undefined : JSON.stringify(body);
    return this.raw(method, path, json, {
      Authorization: `PP ${token}`,
      "PP-Proof": await signProof(this.device!, method, url, token, json),
    });
  }

  private raw(method: string, path: string, body: unknown, headers: Record<string, string>): Promise<Response> {
    const json = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
    return this.f(this.baseUrl + path, {
      method,
      headers: json === undefined ? headers : { ...headers, "Content-Type": "application/json" },
      body: json,
    });
  }

  private async parse<T>(res: Response): Promise<T> {
    if (res.status === 204) return undefined as T;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- narrowed field by field below
    let data: any;
    try {
      data = await res.json();
    } catch {
      data = {};
    }
    if (!res.ok) throw new ApiError(res.status, data.error ?? "error", data.message ?? res.statusText, data);
    return data as T;
  }

  refresh(): Promise<void> {
    const run = () => this.doRefresh();
    this.refreshing ??= (this.o.refreshLock ? this.o.refreshLock(run) : run()).finally(() => (this.refreshing = undefined));
    return this.refreshing;
  }

  private async doRefresh(): Promise<void> {
    if (!this.tokens || !this.device) throw new ApiError(401, "unauthorized", "not logged in");
    // Another context of this device may have rotated the token since we read it: use theirs.
    const latest = await this.o.latestRefreshToken?.().catch(() => undefined);
    if (latest) this.tokens = { ...this.tokens, refreshToken: latest };
    const rt = this.tokens.refreshToken;
    const url = this.baseUrl + "/auth/refresh";
    const json = JSON.stringify({ refreshToken: rt });
    const res = await this.raw("POST", "/auth/refresh", json, { "PP-Proof": await signProof(this.device, "POST", url, rt, json) });
    if (res.status === 401 || res.status === 403) {
      this.tokens = undefined;
      this.o.onSessionLost?.();
      throw new ApiError(res.status, "session_lost", "session ended, log in again");
    }
    const t = await this.parse<{ accessToken: string; refreshToken: string; expiresIn: number }>(res);
    this.tokens = { accessToken: t.accessToken, refreshToken: t.refreshToken, accessExpiresAt: Date.now() + t.expiresIn * 1000 };
    await this.o.onTokens?.(this.tokens);
  }
}
