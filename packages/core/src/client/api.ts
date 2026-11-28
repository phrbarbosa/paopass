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

export interface ApiOptions {
  baseUrl: string;
  fetch?: typeof fetch;
  /** Called whenever tokens rotate so the caller can persist the refresh token. */
  onTokens?: (t: Tokens) => void | Promise<void>;
  /** Called when the session is irrecoverably gone (revoked, reuse detected). */
  onSessionLost?: () => void;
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

  /** Unauthenticated JSON request. */
  async public<T>(method: string, path: string, body?: unknown): Promise<T> {
    return this.parse<T>(await this.raw(method, path, body, {}));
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
    this.refreshing ??= this.doRefresh().finally(() => (this.refreshing = undefined));
    return this.refreshing;
  }

  private async doRefresh(): Promise<void> {
    if (!this.tokens || !this.device) throw new ApiError(401, "unauthorized", "not logged in");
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
