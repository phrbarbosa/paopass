/**
 * A minimal PaoPass client for integration tests. It performs the real client-side
 * cryptography (OPAQUE + Secret Key, account/vault/item keys, device proofs), so these
 * tests exercise the exact protocol the apps will speak.
 */
import { exports } from "cloudflare:workers";
import {
  b64u,
  concat,
  createAccount,
  createVaultKey,
  deriveKek,
  encrypt,
  generateSecretKey,
  lp,
  openVaultKey,
  sealVaultKey,
  unlockAccount,
  aad,
  type AccountBundle,
  type UnlockedAccount,
  type VaultKey,
} from "@paopass/core";
import { opaquePassword } from "@paopass/core";
import * as opaque from "../src/vendor/opaque/index.js";

const KS = "memory-constrained" as const;

export async function call(path: string, init: RequestInit = {}): Promise<Response> {
  return (exports as unknown as { default: Fetcher }).default.fetch(`https://pass.test/api/v1${path}`, init);
}

export async function jsonOf<T = any>(r: Response): Promise<T> {
  return await r.json();
}

export class Device {
  private constructor(
    readonly name: string,
    readonly keys: CryptoKeyPair,
    readonly jwk: { kty: "EC"; crv: "P-256"; x: string; y: string },
  ) {}

  static async create(name = "test device"): Promise<Device> {
    const keys = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"])) as CryptoKeyPair;
    const j = (await crypto.subtle.exportKey("jwk", keys.publicKey)) as JsonWebKey;
    return new Device(name, keys, { kty: "EC", crv: "P-256", x: j.x!, y: j.y! });
  }

  async loginSig(ticket: string, userId: string): Promise<string> {
    const th = b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ticket))));
    const msg = concat(lp("paopass/v1/device-login"), lp(th), lp(userId));
    return b64u(new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, this.keys.privateKey, msg)));
  }

  async jkt(): Promise<string> {
    const { jwk } = this;
    const d = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y })),
    );
    return b64u(new Uint8Array(d));
  }

  async proof(method: string, url: string, token: string, iat = Math.floor(Date.now() / 1000), body = ""): Promise<string> {
    const u = new URL(url);
    const th = b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))));
    const bh = b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body))));
    const msg = concat(lp("paopass/v1/proof"), lp(method.toUpperCase()), lp(u.pathname + u.search), lp(String(iat)), lp(th), lp(bh));
    const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, this.keys.privateKey, msg));
    return `${iat}.${b64u(sig)}`;
  }
}

export interface Session {
  accessToken: string;
  refreshToken: string;
}

export class TestUser {
  session!: Session;
  account!: UnlockedAccount;
  bundle!: AccountBundle;
  personalVault!: VaultKey;
  cursors: Record<string, number> = {};

  constructor(
    readonly email: string,
    readonly password: string,
    readonly secretKey: Uint8Array,
    public device: Device,
    public userId = "",
  ) {}

  /** Authenticated request with device proof. */
  async api(method: string, path: string, body?: unknown, opts: { device?: Device; token?: string } = {}): Promise<Response> {
    const url = `https://pass.test/api/v1${path}`;
    const token = opts.token ?? this.session.accessToken;
    const dev = opts.device ?? this.device;
    const json = body === undefined ? "" : JSON.stringify(body);
    return call(path, {
      method,
      headers: {
        Authorization: `PP ${token}`,
        "PP-Proof": await dev.proof(method, url, token, undefined, json),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : json,
    });
  }

  /** Step-up re-authentication (fresh OPAQUE proof) for the current session. */
  async reauth(): Promise<void> {
    await opaque.ready;
    const pw = opaquePassword(this.password, this.secretKey);
    const { clientLoginState, startLoginRequest } = opaque.client.startLogin({ password: pw });
    const s = await jsonOf<{ loginResponse: string; ticket: string; serverIdentifier: string }>(
      await this.api("POST", "/account/reauth/start", { startLoginRequest }),
    );
    const fin = opaque.client.finishLogin({
      password: pw,
      clientLoginState,
      loginResponse: s.loginResponse,
      identifiers: { client: this.userId, server: s.serverIdentifier },
      keyStretching: KS,
    });
    if (!fin) throw new Error("reauth: wrong password");
    const r = await this.api("POST", "/account/reauth/finish", { ticket: s.ticket, finishLoginRequest: fin.finishLoginRequest });
    if (r.status !== 200) throw new Error(`reauth/finish ${r.status}: ${await r.text()}`);
  }
}

export async function register(emailAddr: string, password: string, auth: { bootstrap?: string; invite?: string }): Promise<TestUser> {
  await opaque.ready;
  const sk = generateSecretKey();
  const pw = opaquePassword(password, sk);
  const device = await Device.create();
  const user = new TestUser(emailAddr, password, sk, device);
  const { clientRegistrationState, registrationRequest } = opaque.client.startRegistration({ password: pw });
  const r1 = await call("/auth/register/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: emailAddr, registrationRequest, ...auth }),
  });
  if (r1.status !== 200) throw new Error(`register/start ${r1.status}: ${await r1.text()}`);
  const s = await jsonOf<{ userId: string; registrationResponse: string; ticket: string; serverIdentifier: string }>(r1);
  const fin = opaque.client.finishRegistration({
    password: pw,
    clientRegistrationState,
    registrationResponse: s.registrationResponse,
    identifiers: { client: s.userId, server: s.serverIdentifier },
    keyStretching: KS,
  });
  const kek = await deriveKek(fin.exportKey, s.userId);
  const { bundle, account } = await createAccount(kek, s.userId);
  const vaultId = crypto.randomUUID();
  const vk = await createVaultKey(vaultId);
  const meta = b64u(await encrypt(vk.key, new TextEncoder().encode(JSON.stringify({ name: "Personal" })), aad("vault-meta", vaultId)));
  const r2 = await call("/auth/register/finish", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ticket: s.ticket,
      registrationRecord: fin.registrationRecord,
      account: bundle,
      personalVault: { id: vaultId, meta, sealedKey: await sealVaultKey(vk, s.userId, bundle.publicKeys.encPk) },
      device: { name: device.name, jwk: device.jwk },
    }),
  });
  if (r2.status !== 201) throw new Error(`register/finish ${r2.status}: ${await r2.text()}`);
  const out = await jsonOf<{ session: Session }>(r2);
  user.userId = s.userId;
  user.session = out.session;
  user.account = account;
  user.bundle = bundle;
  user.personalVault = vk;
  return user;
}

export async function login(
  emailAddr: string,
  password: string,
  secretKey: Uint8Array,
  device: Device,
  opts: { ip?: string } = {},
): Promise<{ status: number; body: any; user?: TestUser }> {
  await opaque.ready;
  const pw = opaquePassword(password, secretKey);
  const { clientLoginState, startLoginRequest } = opaque.client.startLogin({ password: pw });
  const headers: Record<string, string> = { "Content-Type": "application/json", ...(opts.ip ? { "CF-Connecting-IP": opts.ip } : {}) };
  const r1 = await call("/auth/login/start", {
    method: "POST",
    headers,
    body: JSON.stringify({ email: emailAddr, startLoginRequest }),
  });
  if (r1.status !== 200) return { status: r1.status, body: await r1.json() };
  const s = await jsonOf<{ userId: string; loginResponse: string; ticket: string; serverIdentifier: string }>(r1);
  const fin = opaque.client.finishLogin({
    password: pw,
    clientLoginState,
    loginResponse: s.loginResponse,
    identifiers: { client: s.userId, server: s.serverIdentifier },
    keyStretching: KS,
  });
  if (!fin) return { status: 0, body: { error: "client_rejected" } };
  const key = await crypto.subtle.importKey("raw", fromB64uLocal(fin.sessionKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, concat(lp("paopass/v1/device-bind"), lp(await device.jkt()), lp(s.userId))),
  );
  const r2 = await call("/auth/login/finish", {
    method: "POST",
    headers,
    body: JSON.stringify({
      ticket: s.ticket,
      finishLoginRequest: fin.finishLoginRequest,
      device: { name: device.name, jwk: device.jwk },
      deviceMac: b64u(mac),
      deviceSig: await device.loginSig(s.ticket, s.userId),
    }),
  });
  const body = await r2.json<any>();
  if (r2.status !== 200) return { status: r2.status, body };
  const user = new TestUser(emailAddr, password, secretKey, device, s.userId);
  user.session = body.session;
  user.bundle = body.account;
  user.account = await unlockAccount(await deriveKek(fin.exportKey, s.userId), s.userId, body.account);
  return { status: 200, body, user };
}

function fromB64uLocal(s: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
}

export { openVaultKey };
