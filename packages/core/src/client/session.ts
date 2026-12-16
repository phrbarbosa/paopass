/**
 * Client account lifecycle: register, log in, lock/unlock, sync and item operations.
 * UI-agnostic: the web vault and the browser extension both drive this class.
 */
import { argon2id } from "hash-wasm";
import { DecryptError, aad, decrypt, encrypt, importKey } from "../crypto/aead.ts";
import { b64, b64u, concat, fromB64u, fromUtf8, lp, randomBytes, utf8 } from "../crypto/bytes.ts";
import {
  type AccountBundle,
  type EncryptedItem,
  type UnlockedAccount,
  type VaultKey,
  createAccount,
  createVaultKey,
  decryptItem,
  deriveKek,
  encryptItem,
  openSelfVaultKey,
  openVaultKey,
  publicKeyFingerprint,
  rewrapAccountKey,
  rewrapItemKey,
  sealVaultKey,
  selfWrapVaultKey,
  vaultKeyCommitment,
  unlockAccount,
  verifyPublicKeys,
  type PublicKeys,
} from "../crypto/keys.ts";
import {
  type Manifest,
  type ManifestMember,
  type ManifestRole,
  type SignedManifest,
  nextManifest,
  signManifest,
  verifyManifest,
} from "../crypto/manifest.ts";
import { KEY_STRETCHING, opaquePassword } from "../crypto/opaque-input.ts";
import { formatSecretKey, generateSecretKey, parseSecretKey } from "../crypto/secret-key.ts";
import { formatSetupCode } from "../crypto/setup-code.ts";
import { pinProblem, pinProofToken, pinSecrets } from "../crypto/pin.ts";
import { sealSend } from "../crypto/send.ts";
import { decryptFile, encryptFile, plaintextSize } from "../crypto/attachment.ts";
import type { Attachment } from "../items/model.ts";
import {
  formatRecoveryKey,
  generateRecoveryKey,
  parseRecoveryKey,
  recoveryAuth,
  recoveryVerifier,
  unwrapAkWithRecovery,
  wrapAkForRecovery,
} from "../crypto/recovery.ts";
import { type ChainCheck, type ChainedAuditRow, verifyAuditChain } from "../crypto/audit-chain.ts";
import type { ImportResult } from "../import/types.ts";
import { EXPORT_FILES_LIMIT, type ExportFile, type ExportedFile } from "../import/paopass.ts";
import { toBitwardenExport } from "../import/bitwarden-export.ts";
import { TRASHED_TAG } from "../import/protonpass.ts";
import { type ItemPayload, searchableText } from "../items/model.ts";
import { ATTACHMENT_ID, sanitizePayload } from "../items/sanitize.ts";
import { Api, ApiError, type ChallengeHandler, type Tokens } from "./api.ts";
import { type DeviceKey, generateDeviceKey, jwkThumbprint, signDeviceLogin } from "./device.ts";
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
  WebauthnCredentialInfo,
} from "./webauthn-types.ts";

// ---------- injected platform pieces ----------

/** Shape of `@serenity-kit/opaque` (browser build or the Workers-vendored build). */
export interface OpaqueModule {
  ready: Promise<void>;
  client: {
    startRegistration(p: { password: string }): { clientRegistrationState: string; registrationRequest: string };
    finishRegistration(p: {
      password: string;
      clientRegistrationState: string;
      registrationResponse: string;
      identifiers?: { client?: string; server?: string };
      keyStretching?: typeof KEY_STRETCHING;
    }): { registrationRecord: string; exportKey: string };
    startLogin(p: { password: string }): { clientLoginState: string; startLoginRequest: string };
    finishLogin(p: {
      password: string;
      clientLoginState: string;
      loginResponse: string;
      identifiers?: { client?: string; server?: string };
      keyStretching?: typeof KEY_STRETCHING;
    }): { finishLoginRequest: string; sessionKey: string; exportKey: string } | undefined;
  };
}

/** Async key-value persistence (IndexedDB, chrome.storage.local, memory). Values are structured-cloneable. */
export interface KV {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
}

/** In-memory KV (tests, ephemeral sessions). Stores references: CryptoKey isn't cloneable everywhere. */
export class MemoryKV implements KV {
  private m = new Map<string, unknown>();
  async get<T>(k: string) {
    return this.m.get(k) as T | undefined;
  }
  async set(k: string, v: unknown) {
    this.m.set(k, v);
  }
  async del(k: string) {
    this.m.delete(k);
  }
}

/** Local unlock KDF. Default: Argon2id m=64 MiB, t=3, p=4 (same cost as the OPAQUE KSF). */
export type LocalKdf = (password: string, salt: Uint8Array) => Promise<Uint8Array>;

export const defaultLocalKdf: LocalKdf = async (password, salt) =>
  argon2id({ password, salt, iterations: 3, memorySize: 65536, parallelism: 4, hashLength: 32, outputType: "binary" });

export interface Platform {
  baseUrl: string;
  opaque: OpaqueModule;
  kv: KV;
  fetch?: typeof fetch;
  localKdf?: LocalKdf;
  onSessionLost?: () => void;
  /**
   * Bot check (Cloudflare Turnstile) for login, registration and recovery when the instance has
   * bot protection: show the challenge page of `origin` and resolve with its token. Called at most
   * once per request; without it a `challenge_required` ApiError is thrown.
   */
  challenge?: ChallengeHandler;
  /**
   * Runs `fn` while holding a lock named `name` across every context sharing `kv` (web: the Web
   * Locks API, so tabs of one browser profile take turns). Without it, a refresh is only
   * serialized inside this context.
   */
  lock?: <T>(name: string, fn: () => Promise<T>) => Promise<T>;
}

// ---------- persisted state ----------

interface ServerItem {
  id: string;
  rev: number;
  version: number;
  keyVersion: number;
  wrappedKey: string | null;
  content: string | null;
  createdAt: number;
  updatedAt: number;
  trashedAt: number | null;
  deleted: boolean;
}

interface VaultCache {
  id: string;
  kind: "personal" | "shared";
  ownerId: string;
  role: "owner" | "manage" | "write" | "read";
  keyVersion: number;
  sealedKey: string;
  meta: string;
  manifest: string | null;
  manifestVersion: number;
  cursor: number;
  items: Record<string, ServerItem>;
  /** Highest item version ever seen, for rollback detection. */
  maxVersion: Record<string, number>;
}

interface DeviceState {
  v: 1;
  baseUrl: string;
  userId: string;
  email: string;
  role: "owner" | "admin" | "member";
  deviceName: string;
  device: DeviceKey;
  secretKey: string; // b64u
  /** Refresh token encrypted under the Account Key: a locked (or stolen) device can't use the API. */
  refreshToken: string;
  bundle: AccountBundle;
  local: { salt: string; wrappedAk: string };
  /**
   * PIN unlock (§5.4): the Account Key wrapped under a key that also needs the server's share.
   * Absent when PIN unlock is off; a fresh login or a password change drops it.
   */
  pin?: { salt: string; wrappedAk: string };
  vaultIds: string[];
  /** Trust-on-first-use pins of other users' signing keys, and highest manifest version seen. */
  pins?: Record<string, string>;
  /**
   * The full public keys behind each pin (absent in state saved before they were kept): the safety
   * number shown for a vault owner is recomputed from these, never read from a manifest.
   */
  keyPins?: Record<string, PublicKeys>;
  /**
   * Safety numbers (digits only) of vault owners that this person compared and confirmed on this
   * device. A shared vault whose owner isn't here is read-only (crypto-spec §4.4).
   */
  confirmed?: Record<string, string>;
  manifestSeen?: Record<string, number>;
  /** Trust-on-first-use pins of each vault's owner and kind: a later change makes the vault untrusted. */
  vaultPins?: Record<string, { ownerId: string; kind: "personal" | "shared" }>;
  /** Highest vault key version accepted per vault: a server can't roll a vault back to a retired key. */
  keySeen?: Record<string, number>;
  /** Newest activity-log row verified on this device: a later rewrite or truncation is detected. */
  auditPin?: { id: number; hash: string; at?: number };
}

const STATE_KEY = "paopass:state";
/** How long the server treats a step-up as fresh (apps/server/src/routes/reauth.ts FRESH_MS). */
const STEP_UP_FRESH_MS = 5 * 60_000;
/** Activity-log paging for chain verification (the server caps a page at 500 rows). */
const AUDIT_PAGE = 500;
const AUDIT_MAX_PAGES = 40;
/** The server deletes activity rows after 365 days. */
const AUDIT_RETENTION_MS = 365 * 24 * 3600 * 1000;
const vaultKeyName = (id: string) => `paopass:vault:${id}`;

/**
 * Attachment ids come from item payloads, which other vault members write: a crafted id such
 * as "../../../aliases/x" would turn the request (and its signed proof) into one for another
 * route. Only the UUIDs this client generates are accepted.
 */
function attachmentPath(vaultId: string, aid: string): string {
  if (!ATTACHMENT_ID.test(aid)) throw new Error("attachment not found");
  return `/vaults/${encodeURIComponent(vaultId)}/attachments/${aid}`;
}

// ---------- public types ----------

export interface VaultInfo {
  id: string;
  name: string;
  kind: "personal" | "shared";
  role: VaultCache["role"];
  itemCount: number;
  ownerId: string;
  memberCount: number;
  /**
   * False for a shared vault whose owner is someone else and whose safety number hasn't been
   * confirmed on this device: it can be read, but nothing is written into it (`vault_unverified`).
   */
  verified: boolean;
}

/** One person in a vault's verified manifest. */
export interface VaultMember extends ManifestMember {
  email: string;
  /**
   * Safety number recomputed on this device from the keys behind it (the owner's: the keys that
   * verified the manifest; others': the directory's), never the string stored in the manifest.
   * Empty when no keys are known for that person.
   */
  fingerprint: string;
  /** The recomputed number differs from the one recorded when the person was added. */
  keysChanged: boolean;
}

/**
 * Writing into a shared vault whose owner this person hasn't confirmed (safety number compared
 * on this device): the vault key may be one the server chose. Code `vault_unverified`.
 */
export class VaultUnverifiedError extends ApiError {
  constructor(vaultId: string, ownerId: string) {
    super(403, "vault_unverified", "compare the owner's safety number before saving into this vault", { vaultId, ownerId });
    this.name = "VaultUnverifiedError";
  }
}

export interface DirectoryUser {
  id: string;
  email: string;
  publicKeys: PublicKeys;
  fingerprint: string;
}

export interface DecryptedItem {
  id: string;
  vaultId: string;
  rev: number;
  version: number;
  trashed: boolean;
  payload: ItemPayload;
  /** Lower-cased search haystack (no secrets). */
  search: string;
}

export interface AliasInfo {
  address: string;
  destination: string;
  enabled: boolean;
  createdAt: number;
  forwarded: number;
  blocked: number;
  lastForwardedAt: number | null;
}

export type ActivityEvent = Omit<ChainedAuditRow, "userId">;

export interface DeviceInfo {
  id: string;
  name: string;
  createdAt: number;
  lastSeenAt: number;
  revokedAt: number | null;
  current: boolean;
}

export interface AdminUser {
  id: string;
  email: string;
  role: "owner" | "admin" | "member";
  createdAt: number;
  disabledAt: number | null;
  lastSeenAt: number | null;
}

export interface AdminInvite {
  id: string;
  email: string;
  role: "admin" | "member";
  createdAt: number;
  expiresAt: number;
  usedAt: number | null;
}

export interface IntegrityWarning {
  vaultId: string;
  itemId?: string;
  reason: "rollback" | "decrypt_failed" | "manifest_invalid" | "manifest_rollback" | "key_changed" | "owner_changed" | "vault_key_invalid";
}

/**
 * A file an export with files left out: from a vault someone else owns, or (`duplicate`) a
 * reference, in any vault, to a file that another item holds.
 */
export interface SkippedExportFile {
  vault: string;
  item: string;
  file: string;
  /**
   * Not on the server; couldn't be downloaded or opened; over the export's size budget; or the
   * item references an attachment id that belongs to another item (the file is exported with
   * that one, and this reference is left out of the export).
   */
  reason: "missing" | "unavailable" | "too_large" | "duplicate";
}

/** `exportData`'s result: the export itself, and what it left out (never part of the file). */
export interface ExportResult {
  data: ExportFile;
  skipped: SkippedExportFile[];
}

interface ExportPlanEntry {
  item: DecryptedItem;
  att: Attachment;
  /** In a vault this account owns. */
  own: boolean;
  /** Expected plaintext size: the server's when it lists sizes, else the item's claim. */
  size: number;
  label: Omit<SkippedExportFile, "reason">;
}

/** An attachment could not be downloaded or decrypted while building an export with files. */
export class AttachmentExportError extends Error {
  constructor(
    readonly itemTitle: string,
    readonly fileName: string,
    cause: unknown,
  ) {
    super(`could not export the attachment "${fileName}" of "${itemTitle}"`, { cause });
    this.name = "AttachmentExportError";
  }
}

function parseManifest(s: string | null): SignedManifest | null {
  if (!s) return null;
  try {
    return JSON.parse(s) as SignedManifest;
  } catch {
    return null;
  }
}

// ---------- flows ----------

async function persistLocalUnlock(kdf: LocalKdf, pw: string, ak: Uint8Array, userId: string) {
  const salt = randomBytes(16);
  const luk = await importKey(await kdf(pw, salt));
  return { salt: b64u(salt), wrappedAk: b64u(await encrypt(luk, ak, aad("local-account-key", userId))) };
}

/** Trust-on-first-use state that survives re-logins of the same user (a server can force a re-login). */
function trustState(
  st: DeviceState,
): Pick<DeviceState, "pins" | "keyPins" | "confirmed" | "vaultPins" | "manifestSeen" | "keySeen" | "auditPin"> {
  return {
    pins: st.pins,
    keyPins: st.keyPins,
    confirmed: st.confirmed,
    vaultPins: st.vaultPins,
    manifestSeen: st.manifestSeen,
    keySeen: st.keySeen,
    auditPin: st.auditPin,
  };
}

/** Safety numbers are compared as digits: spacing doesn't matter. */
const digits = (fp: string) => fp.replace(/\s/g, "");

function tokensFrom(s: { accessToken: string; refreshToken: string; expiresIn: number }): Tokens {
  return { accessToken: s.accessToken, refreshToken: s.refreshToken, accessExpiresAt: Date.now() + s.expiresIn * 1000 };
}

/**
 * Save this context's device state. Other contexts of the device (tabs) may have rotated the
 * refresh token since we read it: keep the stored one (it is the newest; only `onTokens` moves
 * it forward), so writing pins or vault lists never brings back a token the server retired.
 */
/** Same account on the same device key (a new login replaces both). */
function sameDevice(a: DeviceState, b: DeviceState): boolean {
  return a.userId === b.userId && a.device.jwk.x === b.device.jwk.x && a.device.jwk.y === b.device.jwk.y;
}

async function saveState(kv: KV, st: DeviceState): Promise<void> {
  const stored = await kv.get<DeviceState>(STATE_KEY);
  if (stored && sameDevice(stored, st)) st.refreshToken = stored.refreshToken;
  await kv.set(STATE_KEY, st);
}

function makeApi(p: Platform, onTokens?: (t: Tokens) => Promise<void>, latestRefreshToken?: () => Promise<string | undefined>): Api {
  return new Api({
    baseUrl: p.baseUrl,
    fetch: p.fetch,
    challenge: p.challenge,
    onSessionLost: p.onSessionLost,
    onTokens,
    latestRefreshToken,
    ...(p.lock ? { refreshLock: <T>(fn: () => Promise<T>) => p.lock!("paopass-refresh", fn) } : {}),
  });
}

const refreshAad = (userId: string) => aad("local-refresh-token", userId);

async function sealRefresh(ak: CryptoKey, userId: string, rt: string): Promise<string> {
  return b64u(await encrypt(ak, utf8(rt), refreshAad(userId)));
}

async function openRefresh(ak: CryptoKey, userId: string, sealed: string): Promise<string> {
  return fromUtf8(await decrypt(ak, fromB64u(sealed), refreshAad(userId)));
}

/**
 * The AK is generated inside createAccount and never leaves it as raw bytes, so for the local
 * unlock wrap we re-derive it by decrypting the bundle once with the KEK.
 */
async function rawAk(kek: CryptoKey, userId: string, bundle: AccountBundle): Promise<Uint8Array> {
  return decrypt(kek, fromB64u(bundle.wrappedAk), aad("account-key", userId));
}

export async function register(
  p: Platform,
  o: { email: string; password: string; invite?: string; bootstrap?: string; deviceName: string },
): Promise<{ session: Session; secretKey: string }> {
  await p.opaque.ready;
  const api = makeApi(p);
  const sk = generateSecretKey();
  const pw = opaquePassword(o.password, sk);
  const { clientRegistrationState, registrationRequest } = p.opaque.client.startRegistration({ password: pw });
  const start = await api.public<{ userId: string; registrationResponse: string; ticket: string; serverIdentifier: string }>(
    "POST",
    "/auth/register/start",
    { email: o.email, registrationRequest, ...(o.invite ? { invite: o.invite } : {}), ...(o.bootstrap ? { bootstrap: o.bootstrap } : {}) },
  );
  const fin = p.opaque.client.finishRegistration({
    password: pw,
    clientRegistrationState,
    registrationResponse: start.registrationResponse,
    identifiers: { client: start.userId, server: start.serverIdentifier },
    keyStretching: KEY_STRETCHING,
  });
  const kek = await deriveKek(fin.exportKey, start.userId);
  const vaultId = crypto.randomUUID();
  const { bundle, account } = await createAccount(kek, start.userId, vaultId);
  const vk = await createVaultKey(vaultId);
  const device = await generateDeviceKey();
  const res = await api.public<{
    role: DeviceState["role"];
    email: string;
    session: { accessToken: string; refreshToken: string; expiresIn: number };
  }>("POST", "/auth/register/finish", {
    ticket: start.ticket,
    registrationRecord: fin.registrationRecord,
    account: bundle,
    personalVault: { id: vaultId, meta: await encryptMeta(vk, { name: "Personal" }), sealedKey: await selfWrapVaultKey(account, vk) },
    device: { name: o.deviceName, jwk: device.jwk },
  });
  const ak = await rawAk(kek, start.userId, bundle);
  const state: DeviceState = {
    v: 1,
    baseUrl: p.baseUrl,
    userId: start.userId,
    email: res.email,
    role: res.role,
    deviceName: o.deviceName,
    device,
    secretKey: b64u(sk),
    refreshToken: await sealRefresh(account.ak, start.userId, res.session.refreshToken),
    bundle,
    local: await persistLocalUnlock(p.localKdf ?? defaultLocalKdf, pw, ak, start.userId),
    vaultIds: [],
  };
  ak.fill(0);
  await p.kv.set(STATE_KEY, state);
  const session = new Session(p, state, account, tokensFrom(res.session));
  await session.sync();
  return { session, secretKey: formatSecretKey(sk) };
}

export async function login(
  p: Platform,
  o: {
    email: string;
    password: string;
    secretKey: string;
    deviceName: string;
    /** Asked when the account has two-factor enabled and this is a new device. */
    twoFactorCode?: () => Promise<string>;
    /**
     * Preferred over the code when the account has a security key: run the WebAuthn ceremony
     * (e.g. `(o) => startAuthentication({ optionsJSON: o })` from @simplewebauthn/browser).
     */
    webauthn?: (options: PublicKeyCredentialRequestOptionsJSON) => Promise<AuthenticationResponseJSON>;
  },
): Promise<{ session: Session; newDevice: boolean; twofaRequired: boolean }> {
  await p.opaque.ready;
  const sk = parseSecretKey(o.secretKey);
  const pw = opaquePassword(o.password, sk);
  const existing = await p.kv.get<DeviceState>(STATE_KEY);
  // Re-use this device's key if it already belongs to this account (avoids "new device" noise).
  const device = existing && existing.email === o.email.toLowerCase() ? existing.device : await generateDeviceKey();
  const api = makeApi(p);
  const { clientLoginState, startLoginRequest } = p.opaque.client.startLogin({ password: pw });
  const start = await api.public<{ userId: string; loginResponse: string; ticket: string; serverIdentifier: string }>(
    "POST",
    "/auth/login/start",
    {
      email: o.email,
      startLoginRequest,
    },
  );
  const fin = p.opaque.client.finishLogin({
    password: pw,
    clientLoginState,
    loginResponse: start.loginResponse,
    identifiers: { client: start.userId, server: start.serverIdentifier },
    keyStretching: KEY_STRETCHING,
  });
  if (!fin) throw new ApiError(401, "invalid_credentials", "wrong e-mail, password or Secret Key");
  const macKey = await crypto.subtle.importKey("raw", fromB64u(fin.sessionKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const deviceMac = b64u(
    new Uint8Array(
      await crypto.subtle.sign("HMAC", macKey, concat(lp("paopass/v1/device-bind"), lp(await jwkThumbprint(device.jwk)), lp(start.userId))),
    ),
  );
  type LoginOk = {
    userId: string;
    email: string;
    role: DeviceState["role"];
    newDevice: boolean;
    twofa_required?: boolean;
    account: AccountBundle;
    session: { accessToken: string; refreshToken: string; expiresIn: number };
  };
  const first = await api.public<LoginOk | SecondFactorChallenge>("POST", "/auth/login/finish", {
    ticket: start.ticket,
    finishLoginRequest: fin.finishLoginRequest,
    device: { name: o.deviceName, jwk: device.jwk },
    deviceMac,
    deviceSig: await signDeviceLogin(device, start.ticket, start.userId),
  });
  const res = "twoFactorRequired" in first ? await passSecondFactor<LoginOk>(api, first, o) : first;
  const kek = await deriveKek(fin.exportKey, res.userId);
  const account = await unlockAccount(kek, res.userId, res.account);
  const ak = await rawAk(kek, res.userId, res.account);
  const sameUser = existing?.userId === res.userId;
  const state: DeviceState = {
    v: 1,
    baseUrl: p.baseUrl,
    userId: res.userId,
    email: res.email,
    role: res.role,
    deviceName: o.deviceName,
    device,
    secretKey: b64u(sk),
    refreshToken: await sealRefresh(account.ak, start.userId, res.session.refreshToken),
    bundle: res.account,
    local: await persistLocalUnlock(p.localKdf ?? defaultLocalKdf, pw, ak, res.userId),
    vaultIds: sameUser ? existing.vaultIds : [],
    // Trust-on-first-use state survives re-logins of the same user (a server can force a re-login).
    ...(sameUser ? trustState(existing) : {}),
  };
  ak.fill(0);
  if (existing && !sameUser) await wipeDevice(p.kv, existing);
  await p.kv.set(STATE_KEY, state);
  const session = new Session(p, state, account, tokensFrom(res.session));
  await session.sync();
  return { session, newDevice: res.newDevice, twofaRequired: !!res.twofa_required };
}

interface SecondFactorChallenge {
  twoFactorRequired: true;
  ticket: string;
  methods?: ("totp" | "webauthn")[];
  webauthn?: PublicKeyCredentialRequestOptionsJSON;
}

/** A security key when the account has one and the host can run the ceremony; otherwise a code (5 tries). */
async function passSecondFactor<T>(
  api: Api,
  ch: SecondFactorChallenge,
  o: {
    twoFactorCode?: () => Promise<string>;
    webauthn?: (options: PublicKeyCredentialRequestOptionsJSON) => Promise<AuthenticationResponseJSON>;
  },
): Promise<T> {
  const methods = ch.methods ?? ["totp"];
  if (o.webauthn && ch.webauthn && methods.includes("webauthn")) {
    return api.public<T>("POST", "/auth/login/webauthn", { ticket: ch.ticket, response: await o.webauthn(ch.webauthn) });
  }
  if (!o.twoFactorCode || !methods.includes("totp")) {
    throw new ApiError(401, "two_factor_required", "two-factor verification required", { methods });
  }
  for (let attempt = 0; ; attempt++) {
    try {
      return await api.public<T>("POST", "/auth/login/2fa", { ticket: ch.ticket, code: await o.twoFactorCode() });
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== "unauthorized" || attempt >= 4) throw e;
    }
  }
}

/**
 * Forgot the master password (or lost the Secret Key): reset with the Recovery Kit.
 * Keeps all data (same Account Key), issues a NEW Secret Key and a NEW recovery key.
 */
export async function recoverAccount(
  p: Platform,
  o: { email: string; recoveryKey: string; newPassword: string; deviceName: string },
): Promise<{ session: Session; secretKey: string; recoveryKey: string }> {
  await p.opaque.ready;
  const rk = parseRecoveryKey(o.recoveryKey);
  const api = makeApi(p);
  const sk = generateSecretKey();
  const pw = opaquePassword(o.newPassword, sk);
  const { clientRegistrationState, registrationRequest } = p.opaque.client.startRegistration({ password: pw });
  const start = await api.public<{
    userId: string;
    registrationResponse: string;
    ticket: string;
    serverIdentifier: string;
    wrappedAkRecovery: string;
  }>("POST", "/auth/recover/start", { email: o.email, recoveryAuth: await recoveryAuth(rk), registrationRequest });
  const akRaw = await unwrapAkWithRecovery(rk, start.wrappedAkRecovery, start.userId);
  const fin = p.opaque.client.finishRegistration({
    password: pw,
    clientRegistrationState,
    registrationResponse: start.registrationResponse,
    identifiers: { client: start.userId, server: start.serverIdentifier },
    keyStretching: KEY_STRETCHING,
  });
  const kek = await deriveKek(fin.exportKey, start.userId);
  const newRk = generateRecoveryKey();
  const device = await generateDeviceKey();
  const res = await api.public<{
    userId: string;
    email: string;
    role: DeviceState["role"];
    account: AccountBundle;
    session: { accessToken: string; refreshToken: string; expiresIn: number };
  }>("POST", "/auth/recover/finish", {
    ticket: start.ticket,
    registrationRecord: fin.registrationRecord,
    wrappedAk: b64u(await encrypt(kek, akRaw, aad("account-key", start.userId))),
    recovery: { wrappedAkRecovery: await wrapAkForRecovery(newRk, akRaw, start.userId), verifier: await recoveryVerifier(newRk) },
    device: { name: o.deviceName, jwk: device.jwk },
  });
  const account = await unlockAccount(kek, res.userId, res.account);
  const existing = await p.kv.get<DeviceState>(STATE_KEY);
  const keep = existing?.userId === res.userId ? trustState(existing) : {};
  if (existing) await wipeDevice(p.kv, existing);
  const state: DeviceState = {
    ...keep,
    v: 1,
    baseUrl: p.baseUrl,
    userId: res.userId,
    email: res.email,
    role: res.role,
    deviceName: o.deviceName,
    device,
    secretKey: b64u(sk),
    refreshToken: await sealRefresh(account.ak, start.userId, res.session.refreshToken),
    bundle: res.account,
    local: await persistLocalUnlock(p.localKdf ?? defaultLocalKdf, pw, akRaw, res.userId),
    vaultIds: [],
  };
  akRaw.fill(0);
  await p.kv.set(STATE_KEY, state);
  const session = new Session(p, state, account, tokensFrom(res.session));
  await session.sync();
  return { session, secretKey: formatSecretKey(sk), recoveryKey: formatRecoveryKey(newRk) };
}

/** The raw Account Key from this device's local unlock wrap (§5.3); a wrong password is `invalid_credentials`. */
async function localAccountKey(p: Platform, st: DeviceState, password: string): Promise<Uint8Array> {
  const pw = opaquePassword(password, fromB64u(st.secretKey));
  const luk = await importKey(await (p.localKdf ?? defaultLocalKdf)(pw, fromB64u(st.local.salt)));
  try {
    return await decrypt(luk, fromB64u(st.local.wrappedAk), aad("local-account-key", st.userId));
  } catch (e) {
    if (e instanceof DecryptError) throw new ApiError(401, "invalid_credentials", "wrong master password");
    throw e;
  }
}

const pinAad = async (st: DeviceState) => aad("pin-account-key", st.userId, await jwkThumbprint(st.device.jwk));

async function wipeDevice(kv: KV, st: DeviceState) {
  for (const id of st.vaultIds) await kv.del(vaultKeyName(id));
  await kv.del(STATE_KEY);
}

/** A device that has logged in before but is locked. */
export class LockedDevice {
  constructor(
    private readonly p: Platform,
    private readonly st: DeviceState,
  ) {}

  static async restore(p: Platform): Promise<LockedDevice | undefined> {
    const st = await p.kv.get<DeviceState>(STATE_KEY);
    return st && st.v === 1 ? new LockedDevice(p, st) : undefined;
  }

  get email() {
    return this.st.email;
  }
  get userId() {
    return this.st.userId;
  }
  get secretKey() {
    return formatSecretKey(fromB64u(this.st.secretKey));
  }

  /** Offline unlock with the master password (no network needed). */
  async unlock(password: string): Promise<Session> {
    const { session, akRaw } = await this.unlockKeepingKey(password);
    akRaw.fill(0);
    return session;
  }

  /**
   * Like `unlock`, but also returns the raw Account Key so a host that may be suspended
   * (an MV3 extension service worker) can keep it in memory-only storage and `resume()`.
   * The caller owns the returned buffer and must wipe it when locking.
   */
  async unlockKeepingKey(password: string): Promise<{ session: Session; akRaw: Uint8Array }> {
    const akRaw = await localAccountKey(this.p, this.st, password);
    return { session: await this.resume(akRaw), akRaw };
  }

  /** Rebuild an unlocked session from the raw Account Key (see `unlockKeepingKey`). */
  async resume(akRaw: Uint8Array): Promise<Session> {
    const ak = await importKey(akRaw);
    const priv = JSON.parse(
      fromUtf8(await decrypt(ak, fromB64u(this.st.bundle.wrappedPrivateKeys), aad("user-private-keys", this.st.userId))),
    ) as { encSk: string; signSk: string; pv?: string };
    const account: UnlockedAccount = {
      userId: this.st.userId,
      ak,
      encSk: fromB64u(priv.encSk),
      signSk: fromB64u(priv.signSk),
      publicKeys: this.st.bundle.publicKeys,
      personalVaultId: priv.pv,
    };
    let tokens: Tokens | undefined;
    try {
      tokens = { accessToken: "", refreshToken: await openRefresh(ak, this.st.userId, this.st.refreshToken), accessExpiresAt: 0 };
    } catch {
      tokens = undefined; // session lost or legacy state: offline use only until next login
    }
    const s = new Session(this.p, this.st, account, tokens);
    await s.loadCache();
    return s;
  }

  async forget(): Promise<void> {
    await wipeDevice(this.p.kv, this.st);
  }

  /** PIN unlock is set up on this device (it still needs the server: see `unlockWithPin`). */
  get hasPin() {
    return !!this.st.pin;
  }

  /**
   * Unlock with the 6-digit PIN (§5.4). Needs the network: the server checks the PIN and returns
   * its share of the wrap key. Errors (ApiError): `pin_wrong` (body.attemptsLeft), `pin_unavailable`
   * (erased after too many wrong PINs, signed out, or never set: the local wrap is dropped too, so
   * only the master password works from then on), `invalid_pin` (not 6 digits, nothing spent),
   * `pin_mismatch` (the server's share doesn't open this device's key: refused, nothing changes).
   * A TypeError means the server couldn't be reached.
   */
  async unlockWithPin(pin: string): Promise<Session> {
    const { session, akRaw } = await this.unlockWithPinKeepingKey(pin);
    akRaw.fill(0);
    return session;
  }

  /** Like `unlockWithPin`, also returning the raw Account Key (see `unlockKeepingKey`). */
  async unlockWithPinKeepingKey(pin: string): Promise<{ session: Session; akRaw: Uint8Array }> {
    const wrap = this.st.pin;
    if (!wrap) throw new ApiError(410, "pin_unavailable", "PIN unlock is not set up on this device");
    if (pinProblem(pin) === "format") throw new ApiError(400, "invalid_pin", "the PIN has 6 digits");
    const salt = fromB64u(wrap.salt);
    const stretched = await (this.p.localKdf ?? defaultLocalKdf)(pin, salt);
    let akRaw: Uint8Array;
    try {
      const { verifier, wrapKey } = await pinSecrets(stretched, salt);
      const api = makeApi(this.p);
      api.setSession(this.st.device, undefined);
      let share: string;
      try {
        ({ share } = await api.deviceSigned<{ share: string }>(
          "POST",
          "/auth/pin/unlock",
          { userId: this.st.userId, jkt: await jwkThumbprint(this.st.device.jwk), verifier: b64u(verifier) },
          pinProofToken(this.st.userId),
        ));
      } catch (e) {
        if (e instanceof ApiError && e.code === "pin_unavailable") {
          delete this.st.pin;
          await saveState(this.p.kv, this.st);
        }
        throw e;
      }
      const wk = await wrapKey(fromB64u(share));
      try {
        akRaw = await decrypt(await importKey(wk), fromB64u(wrap.wrappedAk), await pinAad(this.st));
      } catch (e) {
        if (e instanceof DecryptError) throw new ApiError(502, "pin_mismatch", "the server's PIN share does not open this device's key");
        throw e;
      } finally {
        wk.fill(0);
      }
    } finally {
      stretched.fill(0);
    }
    return { session: await this.resume(akRaw), akRaw };
  }
}

// ---------- unlocked session ----------

async function encryptMeta(vk: VaultKey, meta: { name: string }): Promise<string> {
  return b64u(await encrypt(vk.key, utf8(JSON.stringify(meta)), aad("vault-meta", vk.vaultId)));
}

async function decryptMeta(vk: VaultKey, meta: string): Promise<{ name: string }> {
  return JSON.parse(fromUtf8(await decrypt(vk.key, fromB64u(meta), aad("vault-meta", vk.vaultId))));
}

export class Session {
  readonly api: Api;
  private vaultCaches = new Map<string, VaultCache>();
  private vaultKeys = new Map<string, VaultKey>();
  private vaultNames = new Map<string, string>();
  private index = new Map<string, DecryptedItem>();
  private listeners = new Set<() => void>();
  readonly warnings: IntegrityWarning[] = [];
  private syncing: Promise<void> | undefined;

  constructor(
    private readonly p: Platform,
    private readonly st: DeviceState,
    private account: UnlockedAccount,
    tokens: Tokens | undefined,
  ) {
    this.api = makeApi(
      p,
      async (t) => {
        const sealed = await sealRefresh(this.account.ak, this.st.userId, t.refreshToken);
        this.st.refreshToken = sealed;
        // Update only the token in what is stored now: another context may have changed the rest
        // (a PIN, vault pins) and this context's copy would overwrite it.
        const stored = await p.kv.get<DeviceState>(STATE_KEY);
        if (stored && !sameDevice(stored, this.st)) return; // signed out / another login meanwhile
        await p.kv.set(STATE_KEY, stored ? { ...stored, refreshToken: sealed } : this.st);
      },
      async () => {
        const stored = await p.kv.get<DeviceState>(STATE_KEY);
        if (!stored || !sameDevice(stored, this.st)) return undefined;
        this.st.refreshToken = stored.refreshToken;
        return openRefresh(this.account.ak, this.st.userId, stored.refreshToken);
      },
    );
    this.api.setSession(st.device, tokens ?? { accessToken: "", refreshToken: "", accessExpiresAt: 0 });
  }

  get userId() {
    return this.st.userId;
  }
  get email() {
    return this.st.email;
  }
  get role() {
    return this.st.role;
  }
  get secretKey() {
    return formatSecretKey(fromB64u(this.st.secretKey));
  }
  get publicKeys() {
    return this.account.publicKeys;
  }

  /** "PPS1-…" code (or QR payload) to set up another device: origin, e-mail and Secret Key, never the password. */
  setupCode(): string {
    return formatSetupCode({ origin: new URL(this.p.baseUrl).origin, email: this.email, secretKey: this.secretKey });
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit() {
    for (const fn of this.listeners) fn();
  }

  /** Drop every key and decrypted item from memory. */
  lock(): LockedDevice {
    this.stopRealtime?.();
    this.index.clear();
    this.vaultKeys.clear();
    this.vaultNames.clear();
    this.account.encSk.fill(0);
    this.account.signSk.fill(0);
    this.api.clearSession();
    this.listeners.clear();
    return new LockedDevice(this.p, this.st);
  }

  async logout(): Promise<void> {
    try {
      await this.api.request("POST", "/auth/logout");
    } catch {
      /* best effort */
    }
    this.lock();
    await wipeDevice(this.p.kv, this.st);
  }

  // ----- reading -----

  vaults(): VaultInfo[] {
    return [...this.vaultCaches.values()]
      .map((c) => ({
        id: c.id,
        name: this.vaultNames.get(c.id) ?? "…",
        kind: c.kind,
        role: c.role,
        itemCount: [...this.index.values()].filter((i) => i.vaultId === c.id && !i.trashed).length,
        ownerId: c.ownerId,
        memberCount: this.untrusted.has(c.id) ? 0 : (parseManifest(c.manifest)?.m.members.length ?? 1),
        verified: this.isVerified(c),
      }))
      .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "personal" ? -1 : 1));
  }

  /** From the AK-encrypted account bundle, never from what the server labels "personal". */
  get personalVaultId(): string | undefined {
    const id = this.account.personalVaultId;
    return id && this.vaultKeys.has(id) ? id : undefined;
  }

  items(): DecryptedItem[] {
    return [...this.index.values()];
  }

  item(id: string): DecryptedItem | undefined {
    return this.index.get(id);
  }

  search(q: string, opts: { vaultId?: string; trashed?: boolean } = {}): DecryptedItem[] {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    return this.items()
      .filter((i) => (opts.trashed ? i.trashed : !i.trashed))
      .filter((i) => !opts.vaultId || i.vaultId === opts.vaultId)
      .filter((i) => terms.every((t) => i.search.includes(t)))
      .sort((a, b) => Number(!!b.payload.favorite) - Number(!!a.payload.favorite) || a.payload.title.localeCompare(b.payload.title));
  }

  // ----- sync -----

  async loadCache(): Promise<void> {
    for (const id of this.st.vaultIds) {
      const c = await this.p.kv.get<VaultCache>(vaultKeyName(id));
      if (c) await this.applyVault(c, false);
    }
    this.emit();
  }

  private resyncRequested = false;

  /** The instance requires a second factor and this account has none: only reads and account settings work. */
  twofaRequired = false;

  /**
   * Pull changes. Concurrent calls share one request; a call that arrives while a sync is
   * in flight schedules exactly one more round, so no change notification is lost.
   */
  sync(): Promise<void> {
    if (this.syncing) {
      this.resyncRequested = true;
      return this.syncing;
    }
    this.syncing = this.doSync().finally(() => {
      this.syncing = undefined;
      if (this.resyncRequested) {
        this.resyncRequested = false;
        void this.sync().catch(() => {});
      }
    });
    return this.syncing;
  }

  private stopRealtime: (() => void) | undefined;

  /**
   * Keep a WebSocket to the server's per-user hub; every "changed" hint triggers a sync.
   * Reconnects with exponential backoff. Returns a stop function (also called by lock()).
   */
  startRealtime(WS: typeof WebSocket = WebSocket): () => void {
    this.stopRealtime?.();
    let stopped = false;
    let ws: WebSocket | undefined;
    let ping: ReturnType<typeof setInterval> | undefined;
    let retry = 1000;
    const again = () => {
      if (stopped) return;
      setTimeout(connect, retry);
      retry = Math.min(retry * 2, 60_000);
    };
    const connect = async () => {
      if (stopped) return;
      try {
        const { ticket } = await this.api.request<{ ticket: string }>("POST", "/realtime/ticket");
        const sock = new WS(`${this.api.baseUrl.replace(/^http/, "ws")}/realtime/connect`, ["paopass.v1", `paopass.ticket.${ticket}`]);
        ws = sock;
        sock.addEventListener("open", () => {
          retry = 1000;
          ping = setInterval(() => sock.readyState === 1 && sock.send("ping"), 30_000);
          void this.sync().catch(() => {});
        });
        sock.addEventListener("message", (e: MessageEvent) => {
          if (e.data !== "pong") void this.sync().catch(() => {});
        });
        sock.addEventListener("close", (e: CloseEvent) => {
          if (ping !== undefined) clearInterval(ping);
          // 4001: the server ended this session (revoked, password changed, account disabled).
          // Don't reconnect; a sync surfaces the 401 and the app signs out (onSessionLost).
          if (e.code === 4001) {
            stopped = true;
            void this.sync().catch(() => {});
            return;
          }
          again();
        });
      } catch {
        again();
      }
    };
    void connect();
    this.stopRealtime = () => {
      stopped = true;
      if (ping !== undefined) clearInterval(ping);
      ws?.close();
      this.stopRealtime = undefined;
    };
    return this.stopRealtime;
  }

  /**
   * The server purged tombstones newer than our cursor for these vaults: drop their items and
   * fetch them again from scratch. Highest-version-seen stays, so rollback protection survives.
   */
  private async forgetSyncState(vaultIds: string[]): Promise<void> {
    for (const id of vaultIds) {
      const c = this.vaultCaches.get(id);
      if (!c) continue;
      const reset: VaultCache = { ...c, cursor: 0, items: {} };
      this.vaultCaches.set(id, reset);
      await this.p.kv.set(vaultKeyName(id), reset);
    }
  }

  private async doSync(): Promise<void> {
    for (let round = 0; round < 50; round++) {
      const cursors: Record<string, number> = {};
      for (const [id, c] of this.vaultCaches) cursors[id] = c.cursor;
      const res = await this.api.request<
        | {
            vaults: Array<Omit<VaultCache, "items" | "maxVersion" | "cursor"> & { cursor: number; more: boolean; items: ServerItem[] }>;
            removed: string[];
            twofa_required?: boolean;
          }
        | { resync_required: true; stale: string[] }
      >("POST", "/sync", { vaults: cursors });
      if ("resync_required" in res) {
        await this.forgetSyncState(res.stale);
        continue;
      }
      this.twofaRequired = !!res.twofa_required;
      let more = false;
      for (const v of res.vaults) {
        const prev = this.vaultCaches.get(v.id);
        const cache: VaultCache = {
          id: v.id,
          kind: v.kind,
          ownerId: v.ownerId,
          role: v.role,
          keyVersion: v.keyVersion,
          sealedKey: v.sealedKey,
          meta: v.meta,
          manifest: v.manifest,
          manifestVersion: v.manifestVersion,
          cursor: v.cursor,
          items: { ...(prev?.items ?? {}) },
          maxVersion: { ...(prev?.maxVersion ?? {}) },
        };
        if (prev && prev.keyVersion !== v.keyVersion) {
          // Key rotation: older ciphertexts are re-sent by the server; start clean.
          cache.items = {};
        }
        for (const it of v.items) {
          const seen = cache.maxVersion[it.id] ?? 0;
          if (!it.deleted && it.version < seen) {
            this.warnings.push({ vaultId: v.id, itemId: it.id, reason: "rollback" });
            continue;
          }
          if (it.deleted) {
            delete cache.items[it.id];
          } else {
            cache.items[it.id] = it;
            cache.maxVersion[it.id] = Math.max(seen, it.version);
          }
        }
        await this.p.kv.set(vaultKeyName(v.id), cache);
        await this.applyVault(cache, true);
        if (v.more) more = true;
      }
      for (const id of res.removed) {
        this.vaultCaches.delete(id);
        this.vaultKeys.delete(id);
        for (const [iid, it] of this.index) if (it.vaultId === id) this.index.delete(iid);
        await this.p.kv.del(vaultKeyName(id));
      }
      const ids = [...this.vaultCaches.keys()];
      if (ids.join() !== this.st.vaultIds.join()) {
        this.st.vaultIds = ids;
        await saveState(this.p.kv, this.st);
      }
      this.emit();
      if (!more) {
        await this.verifyManifests().catch(() => {});
        return;
      }
    }
  }

  // ----- sharing -----

  private dir: DirectoryUser[] | undefined;

  /** People on this instance, with verified self-signed keys and safety numbers. */
  async directory(refresh = false): Promise<DirectoryUser[]> {
    if (this.dir && !refresh) return this.dir;
    const r = await this.api.request<{ users: { id: string; email: string; publicKeys: PublicKeys }[] }>("GET", "/account/directory");
    this.dir = r.users
      .filter((u) => verifyPublicKeys(u.id, u.publicKeys))
      .map((u) => ({ ...u, fingerprint: publicKeyFingerprint(u.id, u.publicKeys) }));
    return this.dir;
  }

  /**
   * A vault owner's keys, pinned on first use; a change raises a warning instead of being trusted.
   * `fingerprint` is recomputed from the pinned keys (missing only for a pin saved before full keys
   * were kept, while offline). The pin alone is trust on first use: what protects a member from a
   * server that shows them its own keys is comparing this number with the owner (`confirmOwner`).
   */
  private async ownerKeys(userId: string): Promise<{ signPk: string; fingerprint?: string } | undefined> {
    if (userId === this.userId) return this.pinnedOwner(userId);
    this.st.pins ??= {};
    this.st.keyPins ??= {};
    const pinned = this.st.pins[userId];
    let u: DirectoryUser | undefined;
    try {
      u = (await this.directory()).find((x) => x.id === userId);
    } catch {
      if (pinned) return this.pinnedOwner(userId); // offline: the pin is what we trust anyway
      throw new Error("directory unavailable");
    }
    if (!pinned) {
      if (!u) return undefined;
      this.st.pins[userId] = u.publicKeys.signPk;
      this.st.keyPins[userId] = u.publicKeys;
      await saveState(this.p.kv, this.st);
      return { signPk: u.publicKeys.signPk, fingerprint: u.fingerprint };
    }
    const full = this.st.keyPins[userId];
    if (u && (u.publicKeys.signPk !== pinned || (full?.signPk === pinned && full.encPk !== u.publicKeys.encPk))) {
      this.warnings.push({ vaultId: "", reason: "key_changed" });
    } else if (u && full?.signPk !== pinned) {
      // A pin saved before full keys were kept: complete it from the same (self-signed) key set.
      this.st.keyPins[userId] = u.publicKeys;
      await saveState(this.p.kv, this.st);
    }
    return this.pinnedOwner(userId);
  }

  /** The pinned keys of a vault owner (mine for my vaults), with their recomputed safety number. */
  private pinnedOwner(userId: string): { signPk: string; fingerprint?: string } | undefined {
    if (userId === this.userId) {
      return { signPk: this.account.publicKeys.signPk, fingerprint: publicKeyFingerprint(this.userId, this.account.publicKeys) };
    }
    const signPk = this.st.pins?.[userId];
    if (!signPk) return undefined;
    const full = this.st.keyPins?.[userId];
    return { signPk, fingerprint: full?.signPk === signPk ? publicKeyFingerprint(userId, full) : undefined };
  }

  /**
   * Personal vaults and vaults I own; and shared vaults whose owner's safety number, recomputed
   * from the keys pinned on this device, is the one I confirmed here.
   */
  private isVerified(c: VaultCache): boolean {
    if (this.untrusted.has(c.id)) return false;
    if (c.kind === "personal" || c.ownerId === this.userId) return true;
    const fp = this.pinnedOwner(c.ownerId)?.fingerprint;
    const confirmed = this.st.confirmed?.[c.ownerId];
    return !!fp && !!confirmed && digits(fp) === confirmed;
  }

  /** Signature, ids, membership and version checks for a vault's current manifest. */
  private async manifestValid(c: VaultCache): Promise<SignedManifest | null> {
    const sm = parseManifest(c.manifest);
    if (!sm) return null;
    const owner = await this.ownerKeys(c.ownerId).catch(() => undefined);
    const ownerEntry = sm.m.members.find((x) => x.userId === c.ownerId && x.role === "owner");
    const ok =
      !!owner &&
      !!ownerEntry &&
      sm.m.vaultId === c.id &&
      sm.m.ownerId === c.ownerId &&
      sm.m.version === c.manifestVersion &&
      sm.m.keyVersion === c.keyVersion &&
      sm.m.members.some((x) => x.userId === this.userId) &&
      // The owner's recorded safety number must be that of the keys that verify the manifest, so a
      // manifest can't display someone else's number. (Unknown only for a pre-upgrade pin, offline.)
      (owner.fingerprint === undefined || digits(ownerEntry.fingerprint) === digits(owner.fingerprint)) &&
      verifyManifest(sm, fromB64u(owner.signPk));
    if (!ok) return null;
    if (sm.m.version < (this.st.manifestSeen?.[c.id] ?? 0)) {
      this.warnings.push({ vaultId: c.id, reason: "manifest_rollback" });
      return null;
    }
    return sm;
  }

  private async verifyManifests(): Promise<void> {
    this.st.manifestSeen ??= {};
    let changed = false;
    for (const c of [...this.vaultCaches.values()]) {
      if (c.kind !== "shared") continue;
      const sm = await this.manifestValid(c);
      const vk = this.vaultKeys.get(c.id);
      if (!sm || (vk && sm.m.keyCommit !== (await vaultKeyCommitment(vk)))) {
        this.warnings.push({ vaultId: c.id, reason: "manifest_invalid" });
        // A vault someone else owns is only usable with a valid owner-signed manifest.
        if (c.ownerId !== this.userId) this.distrust(c.id);
        continue;
      }
      if (sm.m.version > (this.st.manifestSeen[c.id] ?? 0)) {
        this.st.manifestSeen[c.id] = sm.m.version;
        changed = true;
      }
    }
    if (changed) await saveState(this.p.kv, this.st);
  }

  private untrusted = new Set<string>();

  private distrust(vaultId: string) {
    this.untrusted.add(vaultId);
    this.vaultKeys.delete(vaultId);
    this.vaultNames.set(vaultId, "⚠ untrusted vault");
    for (const [iid, it] of this.index) if (it.vaultId === vaultId) this.index.delete(iid);
  }

  /**
   * The vault key, only if it is authentic:
   *  - vaults I own: key wrapped with my Account Key (the server can't produce that);
   *  - vaults owned by others: X-Wing-sealed key that matches the commitment in a manifest
   *    signed by the owner's pinned key and listing me;
   *  - owner/kind pinned on first sight; the personal vault id comes from my encrypted bundle.
   */
  private async trustedVaultKey(c: VaultCache): Promise<VaultKey | null> {
    this.st.vaultPins ??= {};
    const pin = this.st.vaultPins[c.id];
    const fail = (reason: IntegrityWarning["reason"]) => {
      this.warnings.push({ vaultId: c.id, reason });
      return null;
    };
    if (pin && (pin.ownerId !== c.ownerId || pin.kind !== c.kind)) return fail("owner_changed");
    // The personal vault is identified by the id inside the AK-encrypted bundle, both ways.
    const isMyPersonalId = c.id === this.account.personalVaultId;
    if ((c.kind === "personal") !== isMyPersonalId || (isMyPersonalId && c.ownerId !== this.userId)) return fail("vault_key_invalid");
    if (c.keyVersion < (this.st.keySeen?.[c.id] ?? 0)) return fail("vault_key_invalid");
    const cached = this.vaultKeys.get(c.id);
    if (cached && cached.keyVersion === c.keyVersion) return cached;
    let vk: VaultKey;
    if (c.ownerId === this.userId) {
      try {
        vk = await openSelfVaultKey(this.account, c.id, c.keyVersion, c.sealedKey);
      } catch {
        return fail("vault_key_invalid");
      }
    } else {
      try {
        vk = await openVaultKey(this.account, c.id, c.keyVersion, c.sealedKey);
      } catch {
        return fail("vault_key_invalid");
      }
      const sm = await this.manifestValid(c);
      if (!sm || sm.m.keyCommit !== (await vaultKeyCommitment(vk))) return fail("manifest_invalid");
    }
    this.st.keySeen ??= {};
    if (!pin || (this.st.keySeen[c.id] ?? 0) < c.keyVersion) {
      this.st.vaultPins[c.id] = { ownerId: c.ownerId, kind: c.kind };
      this.st.keySeen[c.id] = c.keyVersion;
      await saveState(this.p.kv, this.st);
    }
    return vk;
  }

  /**
   * Current members of a vault (from its verified manifest), with e-mails. Safety numbers are
   * recomputed here (the owner's from the keys that verified the manifest), never copied from it.
   */
  async members(vaultId: string): Promise<VaultMember[]> {
    const c = this.vaultCaches.get(vaultId);
    if (!c) throw new Error("unknown vault");
    const sm = c.kind === "shared" ? await this.manifestValid(c) : null;
    if (c.kind === "shared" && !sm) throw new Error("this vault's membership record failed verification");
    const dir = await this.directory();
    const mine = publicKeyFingerprint(this.userId, this.account.publicKeys);
    const list = sm?.m.members ?? [{ userId: this.userId, role: "owner" as const, fingerprint: mine }];
    return list.map((m) => {
      const fp =
        m.userId === this.userId
          ? mine
          : m.userId === c.ownerId
            ? (this.pinnedOwner(m.userId)?.fingerprint ?? "")
            : (dir.find((d) => d.id === m.userId)?.fingerprint ?? "");
      return {
        userId: m.userId,
        role: m.role,
        email: dir.find((d) => d.id === m.userId)?.email ?? "?",
        fingerprint: fp,
        keysChanged: !fp || digits(fp) !== digits(m.fingerprint),
      };
    });
  }

  /** Who owns a shared vault, with the safety number of the keys this device verifies it with. */
  async vaultOwner(vaultId: string): Promise<{ userId: string; email: string; fingerprint: string; confirmed: boolean }> {
    const c = this.vaultCaches.get(vaultId);
    if (!c) throw new Error("unknown vault");
    if (this.untrusted.has(vaultId) || (c.kind === "shared" && !(await this.manifestValid(c)))) {
      throw new Error("this vault's membership record failed verification");
    }
    const fp = this.pinnedOwner(c.ownerId)?.fingerprint;
    if (!fp) throw new Error("the owner's keys are unknown on this device; try again online");
    const email = (await this.directory().catch(() => [] as DirectoryUser[])).find((d) => d.id === c.ownerId)?.email ?? "?";
    return { userId: c.ownerId, email, fingerprint: fp, confirmed: this.isVerified(c) };
  }

  /**
   * The person compared the owner's safety number with the owner (in person or on a call) and it
   * matched `expectedFingerprint`: from now on this device saves into that owner's shared vaults.
   * Refused when it isn't the number of the keys this device verifies the vault with.
   */
  async confirmOwner(vaultId: string, expectedFingerprint: string): Promise<void> {
    const owner = await this.vaultOwner(vaultId);
    if (digits(expectedFingerprint) !== digits(owner.fingerprint)) {
      throw new Error("safety number does not match: don't save anything in this vault");
    }
    this.st.confirmed = { ...(this.st.confirmed ?? {}), [owner.userId]: digits(owner.fingerprint) };
    await saveState(this.p.kv, this.st);
    this.emit();
  }

  /**
   * An invite link can carry the inviter's safety number in its #fragment, which travels outside
   * the server. If exactly one person in the directory has that number, and no pin contradicts it,
   * they are confirmed as if compared by hand. Returns whether someone was confirmed.
   */
  async confirmInviter(fingerprint: string): Promise<boolean> {
    const want = digits(fingerprint);
    if (!/^\d{40}$/.test(want)) return false;
    const found = (await this.directory(true)).filter((u) => digits(u.fingerprint) === want);
    if (found.length !== 1 || found[0]!.id === this.userId) return false;
    return this.recordConfirmed(found[0]!);
  }

  /** Pin (if new) and confirm someone whose safety number was compared outside the server. */
  private async recordConfirmed(u: DirectoryUser): Promise<boolean> {
    this.st.pins ??= {};
    this.st.keyPins ??= {};
    const pinned = this.st.pins[u.id];
    if (pinned && pinned !== u.publicKeys.signPk) return false; // contradicts a pin: the key-change warning decides
    this.st.pins[u.id] = u.publicKeys.signPk;
    this.st.keyPins[u.id] = u.publicKeys;
    this.st.confirmed = { ...(this.st.confirmed ?? {}), [u.id]: digits(u.fingerprint) };
    await saveState(this.p.kv, this.st);
    this.emit();
    return true;
  }

  /** The manifest to build the next one on: must verify under MY signing key (I'm the owner). */
  private async currentManifest(c: VaultCache): Promise<Manifest> {
    const sm = await this.manifestValid(c);
    const vk = this.vk(c.id);
    if (!sm || sm.m.keyCommit !== (await vaultKeyCommitment(vk))) {
      throw new Error("this vault's membership record failed verification; refusing to change it");
    }
    return sm.m;
  }

  private ownedShared(vaultId: string): VaultCache {
    const c = this.vaultCaches.get(vaultId);
    if (!c) throw new Error("unknown vault");
    if (c.kind !== "shared") throw new Error("the personal vault can't be shared; create a shared vault");
    if (c.ownerId !== this.userId) throw new Error("only the vault owner can change members");
    return c;
  }

  /**
   * Share a vault. `expectedFingerprint` must be the safety number the person compared with the
   * member (in person or on a call). This code only checks it against a fresh copy of the
   * directory, which the server also serves: that catches keys changing between showing the
   * number and sharing, not a substituted key. Only the human comparison defeats key substitution.
   * The compared member also counts as confirmed on this device (see `confirmOwner`).
   */
  async shareVault(vaultId: string, userId: string, role: Exclude<ManifestRole, "owner">, expectedFingerprint: string): Promise<void> {
    await this.sync();
    const c = this.ownedShared(vaultId);
    const u = (await this.directory(true)).find((x) => x.id === userId);
    if (!u) throw new Error("user not found");
    if (expectedFingerprint.replace(/\s/g, "") !== u.fingerprint.replace(/\s/g, "")) {
      throw new Error("safety number does not match: do not share");
    }
    const cur = await this.currentManifest(c);
    if (cur.members.some((m) => m.userId === userId)) throw new Error("already a member");
    const next = nextManifest(cur, [...cur.members, { userId, role, fingerprint: u.fingerprint }]);
    const vk = this.vk(vaultId);
    await this.api.request("POST", `/vaults/${vaultId}/members`, {
      userId,
      role,
      keyVersion: vk.keyVersion,
      sealedKey: await sealVaultKey(vk, userId, u.publicKeys.encPk),
      manifest: JSON.stringify(signManifest(next, this.account.signSk)),
      manifestVersion: next.version,
    });
    await this.recordConfirmed(u);
    await this.sync();
  }

  async setMemberRole(vaultId: string, userId: string, role: Exclude<ManifestRole, "owner">): Promise<void> {
    await this.sync();
    const c = this.ownedShared(vaultId);
    const cur = await this.currentManifest(c);
    const next = nextManifest(
      cur,
      cur.members.map((m) => (m.userId === userId ? { ...m, role } : m)),
    );
    await this.api.request("PUT", `/vaults/${vaultId}/members/${userId}`, {
      role,
      manifest: JSON.stringify(signManifest(next, this.account.signSk)),
      manifestVersion: next.version,
    });
    await this.sync();
  }

  /**
   * Remove a member and rotate the vault key so they can't read anything written afterwards.
   * (Anything they already saw, they may have copied: rotate those passwords too.)
   */
  async removeMember(vaultId: string, userId: string): Promise<void> {
    await this.rotateVaultKey(vaultId, userId);
  }

  async rotateVaultKey(vaultId: string, removeUserId?: string): Promise<void> {
    await this.sync();
    const c = this.ownedShared(vaultId);
    const cur = await this.currentManifest(c);
    const remaining = cur.members.filter((m) => m.userId !== removeUserId);
    const oldVk = this.vk(vaultId);
    const newVk = await createVaultKey(vaultId, oldVk.keyVersion + 1);
    const dir = await this.directory(true);
    const members = [];
    for (const m of remaining) {
      if (m.userId === this.userId) {
        members.push({ userId: m.userId, sealedKey: await selfWrapVaultKey(this.account, newVk) });
        continue;
      }
      // Seal only to the exact keys recorded (and signed) when the member was added.
      const d = dir.find((x) => x.id === m.userId);
      if (!d || d.fingerprint !== m.fingerprint)
        throw new Error(`the keys of member ${d?.email ?? m.userId} changed; re-verify their safety number before rotating`);
      members.push({ userId: m.userId, sealedKey: await sealVaultKey(newVk, m.userId, d.publicKeys.encPk) });
    }
    const items = [];
    for (const it of Object.values(c.items)) {
      if (it.deleted || !it.wrappedKey) continue;
      items.push({ id: it.id, wrappedKey: await rewrapItemKey(oldVk, newVk, it.id, it.wrappedKey) });
    }
    const name = this.vaultNames.get(vaultId) ?? "Vault";
    const next = nextManifest(cur, remaining, { keyVersion: newVk.keyVersion, keyCommit: await vaultKeyCommitment(newVk) });
    await this.api.request("POST", `/vaults/${vaultId}/rotate`, {
      ...(removeUserId ? { removeUserId } : {}),
      expectedRev: c.cursor,
      keyVersion: newVk.keyVersion,
      meta: await encryptMeta(newVk, { name }),
      members,
      items,
      manifest: JSON.stringify(signManifest(next, this.account.signSk)),
      manifestVersion: next.version,
    });
    await this.sync();
  }

  private async applyVault(cache: VaultCache, fromNetwork: boolean): Promise<void> {
    this.vaultCaches.set(cache.id, cache);
    const vk = await this.trustedVaultKey(cache);
    if (!vk) {
      this.distrust(cache.id);
      return;
    }
    this.untrusted.delete(cache.id);
    this.vaultKeys.set(cache.id, vk);
    try {
      // The owner of a shared vault writes its meta: only a string is a name.
      const name: unknown = (await decryptMeta(vk, cache.meta)).name;
      this.vaultNames.set(cache.id, typeof name === "string" ? name : "(unreadable)");
    } catch {
      this.vaultNames.set(cache.id, "(unreadable)");
    }
    const present = new Set(Object.keys(cache.items));
    for (const [iid, it] of this.index) if (it.vaultId === cache.id && !present.has(iid)) this.index.delete(iid);
    for (const it of Object.values(cache.items)) {
      const cur = this.index.get(it.id);
      if (cur && cur.rev === it.rev && !fromNetwork) continue;
      if (cur && cur.rev === it.rev && cur.version === it.version) continue;
      try {
        // Any member with write access chooses this JSON: normalise it before anything reads it.
        const payload = sanitizePayload(await decryptItem<unknown>(vk, this.envelope(cache.id, it)), 0);
        this.index.set(it.id, {
          id: it.id,
          vaultId: cache.id,
          rev: it.rev,
          version: it.version,
          trashed: it.trashedAt !== null,
          payload,
          search: searchableText(payload),
        });
      } catch {
        this.warnings.push({ vaultId: cache.id, itemId: it.id, reason: "decrypt_failed" });
      }
    }
  }

  private envelope(vaultId: string, it: ServerItem): EncryptedItem {
    return { itemId: it.id, vaultId, keyVersion: it.keyVersion, version: it.version, wrappedKey: it.wrappedKey!, content: it.content! };
  }

  // ----- writing -----

  private vk(vaultId: string): VaultKey {
    if (this.untrusted.has(vaultId)) throw new Error("this vault failed verification and can't be used");
    const vk = this.vaultKeys.get(vaultId);
    if (!vk) throw new Error("unknown vault");
    return vk;
  }

  /** The key to encrypt new content with: only for a verified vault (see `VaultInfo.verified`). */
  private writeKey(vaultId: string): VaultKey {
    const vk = this.vk(vaultId);
    const c = this.vaultCaches.get(vaultId)!;
    if (!this.isVerified(c)) throw new VaultUnverifiedError(vaultId, c.ownerId);
    return vk;
  }

  async createItem(vaultId: string, payload: ItemPayload): Promise<string> {
    const [id] = await this.createItems(vaultId, [payload]);
    return id!;
  }

  /** Batch create (≤100 per request; larger inputs are chunked). */
  async createItems(vaultId: string, payloads: ItemPayload[], onProgress?: (done: number) => void): Promise<string[]> {
    const vk = this.writeKey(vaultId);
    const ids: string[] = [];
    for (let i = 0; i < payloads.length; i += 100) {
      const chunk = payloads.slice(i, i + 100);
      const items = [];
      for (const p of chunk) {
        const id = crypto.randomUUID();
        ids.push(id);
        const e = await encryptItem(vk, id, 1, p);
        items.push({ id, version: 1, keyVersion: vk.keyVersion, wrappedKey: e.wrappedKey, content: e.content });
      }
      await this.api.request("POST", `/vaults/${vaultId}/items`, { items });
      onProgress?.(Math.min(i + 100, payloads.length));
    }
    await this.sync();
    return ids;
  }

  async updateItem(id: string, payload: ItemPayload, opts: { trashed?: boolean } = {}): Promise<void> {
    try {
      await this.putItem(id, payload, opts);
    } finally {
      await this.sync();
    }
  }

  /** Writes one item without syncing afterwards (callers sync once, see `setTrashed`). */
  private async putItem(id: string, payload: ItemPayload, opts: { trashed?: boolean }): Promise<void> {
    const cur = this.index.get(id);
    if (!cur) throw new Error("item not found");
    const cache = this.vaultCaches.get(cur.vaultId)!;
    const server = cache.items[id]!;
    const vk = this.writeKey(cur.vaultId);
    const version = server.version + 1;
    const e = await encryptItem(vk, id, version, { ...payload, updatedAt: Date.now() });
    await this.api.request("PUT", `/vaults/${cur.vaultId}/items/${id}`, {
      expectedRev: server.rev,
      version,
      keyVersion: vk.keyVersion,
      wrappedKey: e.wrappedKey,
      content: e.content,
      ...(opts.trashed === undefined ? {} : { trashed: opts.trashed }),
    });
  }

  /**
   * Move an item to another vault. Item ids and keys are bound to their vault, so this
   * re-encrypts the item under the target vault (new id) and deletes the original.
   */
  async moveItem(id: string, toVaultId: string, payload?: ItemPayload): Promise<string> {
    const cur = this.index.get(id);
    if (!cur) throw new Error("item not found");
    if (cur.vaultId === toVaultId) {
      if (payload) await this.updateItem(id, payload);
      return id;
    }
    this.writeKey(toVaultId); // refuse before anything is created or deleted
    const { attachments, ...rest } = payload ?? cur.payload;
    const newId = await this.createItem(toVaultId, { ...(rest as ItemPayload), updatedAt: Date.now() });
    // Attachments are stored per vault: copy each one (re-encrypted under a new id).
    for (const a of attachments ?? []) {
      const f = await this.getAttachment(id, a.id);
      await this.addAttachment(newId, f);
    }
    await this.deleteItem(id);
    return newId;
  }

  trashItem(id: string) {
    const cur = this.index.get(id);
    if (!cur) throw new Error("item not found");
    return this.updateItem(id, cur.payload, { trashed: true });
  }

  restoreItem(id: string) {
    const cur = this.index.get(id);
    if (!cur) throw new Error("item not found");
    return this.updateItem(id, cur.payload, { trashed: false });
  }

  /**
   * Move several items to the Trash (`trashed: true`) or back, syncing once at the end. Items
   * already in that state are skipped. Stops at the first refusal (a read-only vault, a conflict),
   * after syncing what was done; `done` lists the ids that changed.
   */
  async setTrashed(ids: string[], trashed: boolean, onProgress?: (done: number) => void): Promise<{ done: string[] }> {
    const done: string[] = [];
    try {
      for (const id of ids) {
        const cur = this.index.get(id);
        if (!cur) throw new Error("item not found");
        if (cur.trashed === trashed) continue;
        await this.putItem(id, cur.payload, { trashed });
        done.push(id);
        onProgress?.(done.length);
      }
    } finally {
      await this.sync();
    }
    return { done };
  }

  async deleteItem(id: string): Promise<void> {
    const cur = this.index.get(id);
    if (!cur) throw new Error("item not found");
    const server = this.vaultCaches.get(cur.vaultId)!.items[id]!;
    await this.api.request("DELETE", `/vaults/${cur.vaultId}/items/${id}?expectedRev=${server.rev}`);
    await this.sync();
  }

  async createVault(name: string): Promise<string> {
    const id = crypto.randomUUID();
    const vk = await createVaultKey(id);
    const m1: Manifest = {
      vaultId: id,
      version: 1,
      ownerId: this.userId,
      prevHash: "",
      keyVersion: vk.keyVersion,
      keyCommit: await vaultKeyCommitment(vk),
      members: [{ userId: this.userId, role: "owner", fingerprint: publicKeyFingerprint(this.userId, this.account.publicKeys) }],
    };
    await this.api.request("POST", "/vaults", {
      id,
      meta: await encryptMeta(vk, { name }),
      sealedKey: await selfWrapVaultKey(this.account, vk),
      manifest: JSON.stringify(signManifest(m1, this.account.signSk)),
    });
    // Pin it now, so the next sync can't present it as someone else's vault.
    this.st.vaultPins = { ...(this.st.vaultPins ?? {}), [id]: { ownerId: this.userId, kind: "shared" } };
    this.st.keySeen = { ...(this.st.keySeen ?? {}), [id]: vk.keyVersion };
    await saveState(this.p.kv, this.st);
    await this.sync();
    return id;
  }

  async renameVault(vaultId: string, name: string): Promise<void> {
    const cache = this.vaultCaches.get(vaultId);
    if (!cache) throw new Error("unknown vault");
    // vault rev is the cache cursor once fully synced
    await this.api.request("PUT", `/vaults/${vaultId}`, {
      expectedRev: cache.cursor,
      meta: await encryptMeta(this.writeKey(vaultId), { name }),
    });
    await this.sync();
  }

  /** Delete a shared vault you own (the personal vault can't be deleted). Needs the master password. */
  async deleteVault(vaultId: string, masterPassword: string): Promise<void> {
    await this.reauthenticate(masterPassword);
    await this.api.request("DELETE", `/vaults/${encodeURIComponent(vaultId)}`);
    await this.sync();
  }

  /**
   * Every item this account can read (trash included), decrypted, in the PaoPass export format.
   * With `files`, the attachments are downloaded, decrypted on this device and included as
   * `files` (crypto-spec §6); the total is capped at EXPORT_FILES_LIMIT. Not included either
   * way: aliases' server-side settings, Sends, the activity log, devices and account settings.
   *
   * Files in vaults this account owns must all make it: one that is missing or unreadable aborts
   * the export (`AttachmentExportError`), as do more of them than fit. In a vault someone else
   * owns, any writer chooses the attachment records and this account may not be able to fix
   * them, so a file that is missing, undownloadable or over the remaining budget is left out
   * and listed in `skipped` instead (see `exportFilesPlan`).
   */
  async exportData(o: { files?: boolean; onProgress?: (done: number, total: number) => void } = {}): Promise<ExportResult> {
    const items = this.items();
    const plan = o.files ? await this.filesPlan() : undefined;
    // A reference to a file another item holds is left out (see filesPlan): importers would
    // otherwise be unable to tell which item the file belongs to.
    const dropped = (i: DecryptedItem, a: Attachment) => !!plan?.drop.has(`${i.id}/${a.id}`);
    const payload = (i: DecryptedItem): ItemPayload =>
      i.payload.attachments?.some((a) => dropped(i, a))
        ? { ...i.payload, attachments: i.payload.attachments.filter((a) => !dropped(i, a)) }
        : i.payload;
    const data: ExportFile = {
      format: "paopass-export",
      version: 1,
      exportedAt: Date.now(),
      vaults: this.vaults().map((v) => ({
        name: v.name,
        // Not confirmed here: its key and contents may be the server's. Re-imported, it would
        // become a vault the importer owns and trusts, so it is marked (crypto-spec §6.2).
        ...(v.verified ? {} : { unverified: true as const }),
        items: items.filter((i) => i.vaultId === v.id).map((i) => (i.trashed ? { ...payload(i), trashed: true } : payload(i))),
      })),
    };
    if (!plan) return { data, skipped: [] };
    if (plan.ownBytes > EXPORT_FILES_LIMIT) throw new Error("attachments too large for one export");
    const skipped = [...plan.skipped];
    const files: ExportedFile[] = [];
    let used = 0;
    let done = 0;
    o.onProgress?.(0, plan.bytes);
    for (const e of plan.entries) {
      const skip = (reason: SkippedExportFile["reason"]) => skipped.push({ ...e.label, reason });
      let f: { name: string; mime: string; bytes: Uint8Array } | undefined;
      try {
        f = await this.getAttachment(e.item.id, e.att.id);
      } catch (err) {
        // A backup that silently lacks a file is worse than no backup: stop and say which one.
        if (e.own) throw new AttachmentExportError(e.item.payload.title, e.att.name, err);
        skip(err instanceof ApiError && err.status === 404 ? "missing" : "unavailable");
      }
      if (f && used + f.bytes.length > EXPORT_FILES_LIMIT) {
        // Only when the size listing was unavailable: the record understated the file.
        if (e.own) throw new Error("attachments too large for one export");
        skip("too_large");
        f = undefined;
      }
      if (f) {
        used += f.bytes.length;
        files.push({ attachmentId: e.att.id, name: f.name, mime: f.mime, size: f.bytes.length, data: b64(f.bytes) });
      }
      done = Math.min(plan.bytes, done + e.size);
      o.onProgress?.(done, plan.bytes);
    }
    return { data: { ...data, files }, skipped };
  }

  /**
   * What an export with files would carry, before anything is downloaded: how many files and
   * bytes, whether this account's own files are over EXPORT_FILES_LIMIT (`tooBig`: such an export
   * is refused), and the files of others' vaults already known to be left out.
   */
  async exportFilesPlan(): Promise<{ count: number; bytes: number; tooBig: boolean; skipped: SkippedExportFile[] }> {
    const p = await this.filesPlan();
    return { count: p.entries.length, bytes: p.bytes, tooBig: p.ownBytes > EXPORT_FILES_LIMIT, skipped: p.skipped };
  }

  /**
   * Each attachment stored in a vault: its plaintext size (from the blob's length) and, from
   * servers that say so, the item it was uploaded for. Null when the server can't list them (older
   * server, offline): the items' claims are used then.
   */
  private async storedFiles(vaultId: string): Promise<Map<string, { size: number; item?: string }> | null> {
    const files = new Map<string, { size: number; item?: string }>();
    let after = "";
    try {
      for (let page = 0; page < 1000; page++) {
        const q = after ? `?after=${encodeURIComponent(after)}` : "";
        const r = await this.api.request<{ attachments: { id: string; size: number; item?: unknown }[]; more: boolean }>(
          "GET",
          `/vaults/${encodeURIComponent(vaultId)}/attachments${q}`,
        );
        for (const a of r.attachments)
          if (Number.isSafeInteger(a.size) && a.size > 0)
            files.set(a.id, { size: plaintextSize(a.size), ...(typeof a.item === "string" ? { item: a.item } : {}) });
        if (!r.more || !r.attachments.length) return files;
        after = r.attachments[r.attachments.length - 1]!.id;
      }
    } catch {
      /* not available: fall back to the sizes the items claim */
    }
    return null;
  }

  /**
   * Which files an export takes, in download order: those of my own vaults first (all of them),
   * then those of others' vaults while they fit in what is left of EXPORT_FILES_LIMIT.
   *
   * Each file is bound to one item. Attachment ids are not secret from other members (any member
   * reads a vault's attachment records, the server knows them all), so an item in another vault,
   * or another item of the same vault, may reference my file's id, and importers can't tell which
   * item the file belongs to. When several items reference one id, the file goes to the item that
   * holds it: the one the server stored it for (its vault, and its item when the server says),
   * preferring a vault I own, then one I verified. The other references are left out of the
   * export (`drop`) and reported in `skipped` as "duplicate". References that can't be told apart
   * even so (an older server that doesn't name the item, and both in one vault) all stay: the
   * file is exported once, and importers attach it to neither (crypto-spec §6.2).
   */
  private async filesPlan(): Promise<{
    entries: ExportPlanEntry[];
    skipped: SkippedExportFile[];
    bytes: number;
    ownBytes: number;
    /** `${itemId}/${attachmentId}` of the references the export leaves out. */
    drop: Set<string>;
  }> {
    const vaults = this.vaults();
    const names = new Map(vaults.map((v) => [v.id, v.name]));
    const verified = new Map(vaults.map((v) => [v.id, v.verified]));
    const refs = new Map<string, Omit<ExportPlanEntry, "size">[]>();
    for (const item of this.items()) {
      const own = this.vaultCaches.get(item.vaultId)?.ownerId === this.userId;
      for (const att of item.payload.attachments ?? []) {
        const same = refs.get(att.id) ?? [];
        if (same.some((e) => e.item.id === item.id)) continue; // listed twice in one item: one file
        same.push({ item, att, own, label: { vault: names.get(item.vaultId) ?? "", item: item.payload.title, file: att.name } });
        refs.set(att.id, same);
      }
    }
    const stored = new Map<string, Map<string, { size: number; item?: string }> | null>();
    for (const e of [...refs.values()].flat())
      if (!stored.has(e.item.vaultId)) stored.set(e.item.vaultId, await this.storedFiles(e.item.vaultId));
    // 3: stored for this very item; 2: stored in its vault (the server doesn't name the item);
    // 1: unknown (no listing); 0: not stored there, or stored for another item.
    const holds = (e: Omit<ExportPlanEntry, "size">) => {
      const listed = stored.get(e.item.vaultId);
      if (!listed) return 1;
      const f = listed.get(e.att.id);
      return !f ? 0 : f.item === undefined ? 2 : f.item === e.item.id ? 3 : 0;
    };
    const rank = (e: Omit<ExportPlanEntry, "size">) => holds(e) * 4 + (e.own ? 2 : 0) + (verified.get(e.item.vaultId) ? 1 : 0);
    const all: Omit<ExportPlanEntry, "size">[] = [];
    const skipped: SkippedExportFile[] = [];
    const drop = new Set<string>();
    for (const same of refs.values()) {
      const best = Math.max(...same.map(rank));
      all.push(same.find((e) => rank(e) === best)!);
      for (const e of same.filter((x) => rank(x) < best)) {
        drop.add(`${e.item.id}/${e.att.id}`);
        skipped.push({ ...e.label, reason: "duplicate" });
      }
    }
    const entries: ExportPlanEntry[] = [];
    let ownBytes = 0;
    for (const e of all.filter((x) => x.own)) {
      // Not listed: not on the server, so its download fails and says which file (no size claim).
      const listed = stored.get(e.item.vaultId);
      const size = listed ? (listed.get(e.att.id)?.size ?? 0) : e.att.size;
      ownBytes += size;
      entries.push({ ...e, size });
    }
    let bytes = ownBytes;
    for (const e of all.filter((x) => !x.own)) {
      const listed = stored.get(e.item.vaultId);
      const size = listed ? listed.get(e.att.id)?.size : e.att.size;
      if (size === undefined) skipped.push({ ...e.label, reason: "missing" });
      else if (bytes + size > EXPORT_FILES_LIMIT) skipped.push({ ...e.label, reason: "too_large" });
      else {
        bytes += size;
        entries.push({ ...e, size });
      }
    }
    return { entries, skipped, bytes, ownBytes, drop };
  }

  /**
   * Everything this account can read as Bitwarden's unencrypted JSON (see import/bitwarden-export.ts),
   * except shared vaults it never verified (counted in `summary.unverified`) unless
   * `includeUnverified`: that format can't mark them as such.
   */
  exportBitwarden(o: { includeUnverified?: boolean } = {}) {
    const vaults = new Map(this.vaults().map((v) => [v.id, v]));
    return toBitwardenExport(
      this.items().map((i) => ({
        vaultName: vaults.get(i.vaultId)?.name ?? "PaoPass",
        trashed: i.trashed,
        unverified: vaults.get(i.vaultId)?.verified !== true,
        payload: i.payload,
      })),
      undefined,
      o,
    );
  }

  /** Attachments in everything `exportData` covers: how many, and their total plaintext size. */
  attachmentStats(): { count: number; bytes: number } {
    let count = 0;
    let bytes = 0;
    for (const i of this.items())
      for (const a of i.payload.attachments ?? []) {
        count++;
        bytes += a.size;
      }
    return { count, bytes };
  }

  /** Whether this server stores attachments (it has an R2 bucket), from GET /instance. */
  async attachmentsEnabled(): Promise<boolean> {
    const r = await this.api.public<{ features?: { attachments?: unknown } }>("GET", "/instance");
    return r.features?.attachments === true;
  }

  // ----- attachments -----

  /** Encrypt and upload a file, then record it (with its key) inside the encrypted item. */
  async addAttachment(itemId: string, file: { name: string; mime: string; bytes: Uint8Array }): Promise<Attachment> {
    const cur = this.index.get(itemId);
    if (!cur) throw new Error("item not found");
    this.writeKey(cur.vaultId); // the file key would be stored under the vault key
    const aid = crypto.randomUUID();
    const fk = randomBytes(32);
    const blob = await encryptFile(fk, aid, file.bytes);
    await this.api.binary("PUT", attachmentPath(cur.vaultId, aid), blob, { "X-Item-Id": itemId });
    const att: Attachment = {
      id: aid,
      name: file.name.slice(0, 255),
      size: file.bytes.length,
      mime: file.mime || "application/octet-stream",
      key: b64u(fk),
      chunks: 0,
    };
    fk.fill(0);
    const latest = this.index.get(itemId)!;
    await this.updateItem(itemId, { ...latest.payload, attachments: [...(latest.payload.attachments ?? []), att] });
    return att;
  }

  async getAttachment(itemId: string, aid: string): Promise<{ name: string; mime: string; bytes: Uint8Array }> {
    const cur = this.index.get(itemId);
    const att = cur?.payload.attachments?.find((a) => a.id === aid);
    if (!cur || !att) throw new Error("attachment not found");
    const blob = await this.api.binary("GET", attachmentPath(cur.vaultId, aid));
    return { name: att.name, mime: att.mime, bytes: await decryptFile(fromB64u(att.key), aid, blob) };
  }

  async removeAttachment(itemId: string, aid: string): Promise<void> {
    const cur = this.index.get(itemId);
    if (!cur) throw new Error("item not found");
    const path = attachmentPath(cur.vaultId, aid);
    await this.updateItem(itemId, { ...cur.payload, attachments: (cur.payload.attachments ?? []).filter((a) => a.id !== aid) });
    await this.api.request("DELETE", path).catch(() => {});
  }

  // ----- send -----

  /** Create a Send and return its shareable link (the key lives only in the #fragment). */
  async createSend(o: {
    text: string;
    title?: string;
    password?: string;
    maxViews: number;
    expiresInHours: number;
    origin: string;
  }): Promise<string> {
    const s = await sealSend({ text: o.text, title: o.title }, o.password || undefined);
    await this.api.request("POST", "/sends", {
      id: s.id,
      ciphertext: s.ciphertext,
      authHash: s.authHash,
      ...(s.passwordSalt ? { passwordSalt: s.passwordSalt } : {}),
      maxViews: o.maxViews,
      expiresInHours: o.expiresInHours,
    });
    return `${o.origin.replace(/\/$/, "")}/send#${s.id}.${s.key}`;
  }

  listSends(): Promise<{
    sends: { id: string; maxViews: number; views: number; expiresAt: number; createdAt: number; hasPassword: number }[];
  }> {
    return this.api.request("GET", "/sends");
  }

  deleteSend(id: string): Promise<void> {
    return this.api.request("DELETE", `/sends/${encodeURIComponent(id)}`);
  }

  // ----- step-up re-authentication -----

  /** Prove the master password (and Secret Key) again over OPAQUE; required for sensitive changes. */
  async reauthenticate(masterPassword: string): Promise<void> {
    await this.reauthExportKey(masterPassword);
  }

  /** When this session last passed the server's step-up (it counts as fresh for STEP_UP_FRESH_MS). */
  private steppedUpAt = 0;

  /**
   * Step-up for what happens on this device only, such as an export: the master password is
   * always asked for. It is checked by the server's re-authentication (rate-limited, in the
   * activity log), except while an earlier one is still fresh for the server (5 min), when this
   * device checks it against its local unlock instead of spending another attempt of the
   * server's step-up budget. Also checked on the device when the server can't be reached or this
   * device's session is gone, so an export still works without the server (crypto-spec §6): the
   * same check the lock screen makes, which anyone holding this device's storage can run anyway.
   */
  async confirmMasterPassword(masterPassword: string): Promise<void> {
    const local = async () => (await localAccountKey(this.p, this.st, masterPassword)).fill(0);
    if (Date.now() - this.steppedUpAt < STEP_UP_FRESH_MS) return void (await local());
    try {
      await this.reauthenticate(masterPassword);
    } catch (e) {
      if (e instanceof ApiError && e.code !== "unauthorized" && e.code !== "session_lost") throw e;
      await local();
    }
  }

  /** Step-up that also returns the OPAQUE export key (the current KEK's input). */
  private async reauthExportKey(masterPassword: string): Promise<string> {
    await this.p.opaque.ready;
    const pw = opaquePassword(masterPassword, fromB64u(this.st.secretKey));
    const { clientLoginState, startLoginRequest } = this.p.opaque.client.startLogin({ password: pw });
    const start = await this.api.request<{ loginResponse: string; ticket: string; serverIdentifier: string }>(
      "POST",
      "/account/reauth/start",
      { startLoginRequest },
    );
    const fin = this.p.opaque.client.finishLogin({
      password: pw,
      clientLoginState,
      loginResponse: start.loginResponse,
      identifiers: { client: this.userId, server: start.serverIdentifier },
      keyStretching: KEY_STRETCHING,
    });
    if (!fin) throw new ApiError(401, "invalid_credentials", "wrong master password");
    await this.api.request("POST", "/account/reauth/finish", { ticket: start.ticket, finishLoginRequest: fin.finishLoginRequest });
    this.steppedUpAt = Date.now();
    return fin.exportKey;
  }

  // ----- account -----

  /**
   * Change the master password, keeping the Secret Key and the Account Key (crypto-spec §3.7):
   * new OPAQUE registration, AK re-wrapped under the new KEK, local unlock re-wrapped with the new
   * password. Every other session is signed out; other devices must log in with the new password.
   */
  async changeMasterPassword(currentPassword: string, newPassword: string): Promise<void> {
    const oldKek = await deriveKek(await this.reauthExportKey(currentPassword), this.userId);
    const sk = fromB64u(this.st.secretKey);
    const pw = opaquePassword(newPassword, sk);
    const { clientRegistrationState, registrationRequest } = this.p.opaque.client.startRegistration({ password: pw });
    const start = await this.api.request<{ registrationResponse: string; ticket: string; serverIdentifier: string; wrappedAk: string }>(
      "POST",
      "/account/password/start",
      { registrationRequest },
    );
    const fin = this.p.opaque.client.finishRegistration({
      password: pw,
      clientRegistrationState,
      registrationResponse: start.registrationResponse,
      identifiers: { client: this.userId, server: start.serverIdentifier },
      keyStretching: KEY_STRETCHING,
    });
    const newKek = await deriveKek(fin.exportKey, this.userId);
    const wrappedAk = await rewrapAccountKey(oldKek, newKek, this.userId, start.wrappedAk);
    await this.api.request("POST", "/account/password/finish", {
      ticket: start.ticket,
      registrationRecord: fin.registrationRecord,
      wrappedAk,
      previousWrappedAk: start.wrappedAk,
    });
    const akRaw = await rawAk(newKek, this.userId, { ...this.st.bundle, wrappedAk });
    try {
      this.st.bundle = { ...this.st.bundle, wrappedAk };
      this.st.local = await persistLocalUnlock(this.p.localKdf ?? defaultLocalKdf, pw, akRaw, this.userId);
      // The server retired every PIN with the old password (§5.4).
      delete this.st.pin;
      await saveState(this.p.kv, this.st);
    } finally {
      akRaw.fill(0);
    }
  }

  /**
   * Delete this account and everything it owns, then wipe this device. Refused (409
   * owns_shared_vault) while you own a vault shared with others, and for the instance owner.
   */
  async deleteAccount(masterPassword: string): Promise<void> {
    await this.reauthenticate(masterPassword);
    await this.api.request("DELETE", "/account");
    this.lock();
    await wipeDevice(this.p.kv, this.st);
  }

  // ----- PIN unlock (§5.4) -----

  /** PIN unlock is set up on this device. */
  get hasPin() {
    return !!this.st.pin;
  }

  /**
   * Turn on PIN unlock for this device, or replace its PIN. Needs the master password (checked
   * against this device's local wrap, then a server step-up). `invalid_pin` (body.reason
   * "format" | "obvious") when the PIN is refused.
   */
  async enablePin(masterPassword: string, pin: string): Promise<void> {
    const problem = pinProblem(pin);
    if (problem)
      throw new ApiError(400, "invalid_pin", problem === "format" ? "the PIN has 6 digits" : "this PIN is too easy to guess", {
        reason: problem,
      });
    const akRaw = await localAccountKey(this.p, this.st, masterPassword);
    const salt = randomBytes(16);
    const share = randomBytes(32);
    const stretched = await (this.p.localKdf ?? defaultLocalKdf)(pin, salt);
    try {
      await this.reauthenticate(masterPassword);
      const { verifier, wrapKey } = await pinSecrets(stretched, salt);
      const wk = await wrapKey(share);
      const wrappedAk = b64u(await encrypt(await importKey(wk), akRaw, await pinAad(this.st)));
      wk.fill(0);
      await this.api.request("PUT", "/account/pin", { verifier: b64u(verifier), share: b64u(share) });
      this.st.pin = { salt: b64u(salt), wrappedAk };
      await saveState(this.p.kv, this.st);
    } finally {
      akRaw.fill(0);
      share.fill(0);
      stretched.fill(0);
    }
  }

  /** Turn off PIN unlock on this device. The local wrap goes first, so it is off even offline. */
  async disablePin(): Promise<void> {
    delete this.st.pin;
    await saveState(this.p.kv, this.st);
    await this.api.request("DELETE", "/account/pin").catch(() => {});
  }

  // ----- devices and sessions -----

  async devices(): Promise<DeviceInfo[]> {
    return (await this.api.request<{ devices: DeviceInfo[] }>("GET", "/account/devices")).devices;
  }

  /** Revoke a device: its sessions end now and it can't log in again. Needs the master password. */
  async revokeDevice(deviceId: string, masterPassword: string): Promise<void> {
    await this.reauthenticate(masterPassword);
    await this.api.request("DELETE", `/account/devices/${encodeURIComponent(deviceId)}`);
  }

  /** Sign out every other session of this account (this one stays). */
  revokeOtherSessions(): Promise<{ revoked: number }> {
    return this.api.request("POST", "/account/sessions/revoke-others");
  }

  // ----- administration (instance owner and admins) -----

  async adminUsers(): Promise<AdminUser[]> {
    return (await this.api.request<{ users: AdminUser[] }>("GET", "/admin/users")).users;
  }

  async adminInvites(): Promise<AdminInvite[]> {
    return (await this.api.request<{ invites: AdminInvite[] }>("GET", "/admin/invites")).invites;
  }

  /** The returned code is shown once; the server keeps only its hash. */
  async createInvite(
    email: string,
    role: "admin" | "member",
    masterPassword: string,
  ): Promise<{ code: string; email: string; role: "admin" | "member"; expiresAt: number }> {
    await this.reauthenticate(masterPassword);
    return this.api.request("POST", "/admin/invites", { email, role });
  }

  revokeInvite(id: string): Promise<void> {
    return this.api.request("DELETE", `/admin/invites/${encodeURIComponent(id)}`);
  }

  async setUserDisabled(userId: string, disabled: boolean, masterPassword: string): Promise<void> {
    await this.reauthenticate(masterPassword);
    await this.api.request("PUT", `/admin/users/${encodeURIComponent(userId)}`, { disabled });
  }

  /** Owner only. */
  async setUserRole(userId: string, role: "admin" | "member", masterPassword: string): Promise<void> {
    await this.reauthenticate(masterPassword);
    await this.api.request("PUT", `/admin/users/${encodeURIComponent(userId)}/role`, { role });
  }

  /** Same rules as deleteAccount (409 owns_shared_vault); you can't delete yourself or the owner. */
  async deleteUser(userId: string, masterPassword: string): Promise<void> {
    await this.reauthenticate(masterPassword);
    await this.api.request("DELETE", `/admin/users/${encodeURIComponent(userId)}`);
  }

  // ----- activity log -----

  /** The account's activity log, newest first. */
  async activity(o: { before?: number; limit?: number } = {}): Promise<ActivityEvent[]> {
    const q = new URLSearchParams();
    if (o.before !== undefined) q.set("before", String(o.before));
    if (o.limit !== undefined) q.set("limit", String(o.limit));
    const qs = q.size ? `?${q.toString()}` : "";
    return (await this.api.request<{ events: ActivityEvent[] }>("GET", `/account/audit${qs}`)).events;
  }

  /**
   * Checks the hash chain of the activity log. Without a pin, the newest 500 rows are checked.
   * With a pin (the newest row verified earlier on this device), it pages back until the pinned
   * row is included and requires it unchanged and an unbroken chain from it to the head, so a
   * server can't rewrite, drop or truncate anything verified before (a missing pinned row is a
   * break, unless it is older than the server's retention). Then pins the current head.
   */
  async verifyActivityChain(): Promise<ChainCheck> {
    const pin = this.st.auditPin;
    const rows: ChainedAuditRow[] = [];
    let before: number | undefined;
    for (let page = 0; page < AUDIT_MAX_PAGES; page++) {
      const events = await this.activity({ limit: AUDIT_PAGE, ...(before !== undefined ? { before } : {}) });
      rows.push(...events.map((e) => ({ ...e, userId: this.userId })));
      const oldest = Math.min(...events.map((e) => e.id));
      // Stop at the end of the log, once the pin is covered, or if the server ignores `before`.
      if (!pin || events.length < AUDIT_PAGE || oldest <= pin.id || (before !== undefined && oldest >= before)) break;
      before = oldest;
    }
    rows.sort((a, b) => a.id - b.id);
    const res = verifyAuditChain(rows);
    if (!res.ok) return res;
    const newest = rows[rows.length - 1];
    if (pin) {
      const pinned = rows.find((r) => r.id === pin.id);
      const expired = pin.at !== undefined && pin.at < Date.now() - AUDIT_RETENTION_MS && (rows[0]?.id ?? 0) > pin.id;
      // verifyAuditChain already rejects hashless rows after the first hashed one, so a present,
      // unchanged pinned row means every row from it to the head is linked.
      if (!newest || newest.id < pin.id || (pinned ? pinned.hash !== pin.hash : !expired)) {
        return { ok: false, checked: res.checked, brokenAt: pin.id };
      }
    }
    const head = [...rows].reverse().find((r) => r.hash !== null);
    if (head?.hash && (head.id !== pin?.id || head.hash !== pin.hash)) {
      this.st.auditPin = { id: head.id, hash: head.hash, at: head.at };
      await saveState(this.p.kv, this.st);
    }
    return res;
  }

  // ----- recovery kit -----

  recoveryStatus(): Promise<{ enabled: boolean }> {
    return this.api.request("GET", "/account/recovery");
  }

  /** Create (or replace) the Recovery Kit. Needs the master password to reach the raw Account Key. */
  async setupRecovery(masterPassword: string): Promise<string> {
    const akRaw = await localAccountKey(this.p, this.st, masterPassword);
    const rk = generateRecoveryKey();
    try {
      await this.reauthenticate(masterPassword);
      await this.api.request("PUT", "/account/recovery", {
        wrappedAkRecovery: await wrapAkForRecovery(rk, akRaw, this.userId),
        verifier: await recoveryVerifier(rk),
      });
    } finally {
      akRaw.fill(0);
    }
    return formatRecoveryKey(rk);
  }

  // ----- two-factor -----

  twoFactorStatus(): Promise<{ enabled: boolean; enabledAt?: number; recoveryCodesLeft?: number }> {
    return this.api.request("GET", "/account/2fa");
  }
  async startTotp(masterPassword: string): Promise<{ uri: string; secret: string; ticket: string }> {
    await this.reauthenticate(masterPassword);
    return this.api.request("POST", "/account/2fa/totp/start");
  }
  confirmTotp(ticket: string, code: string): Promise<{ recoveryCodes: string[] }> {
    return this.api.request("POST", "/account/2fa/totp/confirm", { ticket, code });
  }
  async disableTwoFactor(code: string, masterPassword: string): Promise<void> {
    await this.reauthenticate(masterPassword);
    return this.api.request("POST", "/account/2fa/disable", { code });
  }

  // ----- security keys (WebAuthn second factor) -----

  async webauthnCredentials(): Promise<WebauthnCredentialInfo[]> {
    return (await this.api.request<{ credentials: WebauthnCredentialInfo[] }>("GET", "/account/webauthn")).credentials;
  }

  /**
   * Register a security key or passkey as second factor. `create` runs the browser ceremony,
   * e.g. `(o) => startRegistration({ optionsJSON: o })` from @simplewebauthn/browser.
   */
  async addWebauthnCredential(
    masterPassword: string,
    name: string,
    create: (options: PublicKeyCredentialCreationOptionsJSON) => Promise<RegistrationResponseJSON>,
  ): Promise<{ id: string; name: string }> {
    await this.reauthenticate(masterPassword);
    const start = await this.api.request<{ options: PublicKeyCredentialCreationOptionsJSON; ticket: string }>(
      "POST",
      "/account/webauthn/register/start",
    );
    const response = await create(start.options);
    return this.api.request("POST", "/account/webauthn/register/finish", { ticket: start.ticket, name, response });
  }

  async removeWebauthnCredential(id: string, masterPassword: string): Promise<void> {
    await this.reauthenticate(masterPassword);
    await this.api.request("DELETE", `/account/webauthn/${encodeURIComponent(id)}`);
  }

  // ----- e-mail aliases -----

  async aliases(): Promise<{ domain: string | null; aliases: AliasInfo[] }> {
    return this.api.request("GET", "/aliases");
  }

  /**
   * Create an alias on the server and record it as an encrypted vault item (so the note
   * about where it's used, and the link to a login, stay end-to-end encrypted).
   */
  async createAlias(o: {
    mode: "random" | "custom";
    prefix?: string;
    note?: string;
    vaultId?: string;
  }): Promise<{ address: string; itemId: string }> {
    const a = await this.api.request<{ address: string }>("POST", "/aliases", { mode: o.mode, ...(o.prefix ? { prefix: o.prefix } : {}) });
    const now = Date.now();
    const target = o.vaultId ?? this.personalVaultId;
    if (!target) throw new Error("personal vault unavailable (failed verification)");
    const itemId = await this.createItem(target, {
      type: "alias",
      title: o.prefix || a.address.split("@")[0]!,
      address: a.address,
      note: o.note,
      createdAt: now,
      updatedAt: now,
    });
    return { address: a.address, itemId };
  }

  setAliasEnabled(address: string, enabled: boolean): Promise<void> {
    return this.api.request("PUT", `/aliases/${encodeURIComponent(address)}`, { enabled });
  }

  async deleteAlias(address: string): Promise<void> {
    await this.api.request("DELETE", `/aliases/${encodeURIComponent(address)}`);
    const item = this.items().find((i) => i.payload.type === "alias" && i.payload.address.toLowerCase() === address.toLowerCase());
    if (item) await this.trashItem(item.id);
  }

  /**
   * Store an import. `mode: "separate"` keeps the source's vault structure (reusing a vault of
   * ours with the same name); `"merge"` puts everything in the given vault.
   *
   * Attachment files the import carries are encrypted again (fresh key and id) and uploaded
   * when this server stores attachments; otherwise, or when an upload fails (quota, size), the
   * item is still imported and the file is counted in `filesNotRestored`. Those two counters are
   * present only when the import carried files.
   *
   * Files the source carries but more than one item claims are attached to none, and counted in
   * `filesAmbiguous` (see ImportReport.ambiguousFiles).
   *
   * Vaults the source marks `unverified` (shared with the exporter, owner never confirmed: the
   * contents may be a malicious server's) are skipped, their items counted in `skippedUnverified`,
   * unless `includeUnverified` is set.
   */
  async importResult(
    r: ImportResult,
    opts: {
      mode: "separate" | "merge";
      targetVaultId?: string;
      includeUnverified?: boolean;
      onProgress?: (done: number, total: number) => void;
    },
  ): Promise<{
    created: number;
    trashed: number;
    files?: number;
    filesNotRestored?: number;
    filesAmbiguous?: number;
    skippedUnverified?: number;
  }> {
    const skippedUnverified = opts.includeUnverified ? 0 : r.vaults.filter((v) => v.unverified).reduce((n, v) => n + v.items.length, 0);
    const result = await this.importVaults(opts.includeUnverified ? r.vaults : r.vaults.filter((v) => !v.unverified), opts);
    const filesAmbiguous = r.report.ambiguousFiles ?? 0;
    return {
      ...result,
      ...(filesAmbiguous ? { filesAmbiguous } : {}),
      ...(skippedUnverified ? { skippedUnverified } : {}),
    };
  }

  /**
   * Where "Keep the original vaults" (`mode: "separate"`) puts each vault of an import: `into` an
   * existing vault, or null for a new one. Vaults marked unverified that `importResult` would skip
   * are left out (see its `includeUnverified`).
   */
  async importTargets(
    r: ImportResult,
    opts: { includeUnverified?: boolean } = {},
  ): Promise<{ name: string; items: number; into: { vaultId: string; name: string } | null }[]> {
    const out = [];
    for (const v of r.vaults) {
      if (!v.items.length || (v.unverified && !opts.includeUnverified)) continue;
      const x = await this.sameNameVault(v.name);
      out.push({ name: v.name, items: v.items.length, into: x ? { vaultId: x.id, name: x.name } : null });
    }
    return out;
  }

  /**
   * A source vault whose name matches one of mine (e.g. Proton's "Personal") goes into it instead
   * of a duplicate, but only into a vault nobody else can read: my personal vault, or a vault of
   * mine whose owner-signed manifest lists me alone. A name match must never put an import (and
   * its files) where other members see it.
   */
  private async sameNameVault(name: string): Promise<VaultInfo | undefined> {
    const key = name.trim().toLowerCase();
    for (const x of this.vaults()) {
      if (x.ownerId !== this.userId || this.untrusted.has(x.id) || x.name.trim().toLowerCase() !== key) continue;
      if (x.kind === "personal" && x.id === this.personalVaultId) return x;
      const sm = x.kind === "shared" ? await this.manifestValid(this.vaultCaches.get(x.id)!) : null;
      if (sm && sm.m.members.length === 1 && sm.m.members[0]!.userId === this.userId) return x;
    }
    return undefined;
  }

  private async importVaults(
    vaults: ImportResult["vaults"],
    opts: { mode: "separate" | "merge"; targetVaultId?: string; onProgress?: (done: number, total: number) => void },
  ): Promise<{ created: number; trashed: number; files?: number; filesNotRestored?: number }> {
    const r = { vaults };
    const total = r.vaults.reduce((n, v) => n + v.items.length, 0);
    const withFiles = r.vaults.some((v) => v.files?.some((f) => f.length));
    const canAttach = withFiles && (await this.attachmentsEnabled().catch(() => false));
    let done = 0;
    let trashed = 0;
    let files = 0;
    let filesNotRestored = 0;
    for (const v of r.vaults) {
      if (!v.items.length) continue;
      const sameName = opts.mode === "separate" ? await this.sameNameVault(v.name) : undefined;
      const vaultId =
        opts.mode === "merge"
          ? (opts.targetVaultId ??
            this.personalVaultId ??
            (() => {
              throw new Error("personal vault unavailable (failed verification)");
            })())
          : (sameName?.id ?? (await this.createVault(v.name)));
      const clean = v.items.map((i) => ({ ...i, tags: i.tags?.filter((t) => t !== TRASHED_TAG) }));
      const ids = await this.createItems(vaultId, clean, (n) => opts.onProgress?.(done + n, total));
      done += v.items.length;
      for (let k = 0; k < v.items.length; k++) {
        for (const f of v.files?.[k] ?? []) {
          if (!canAttach) {
            filesNotRestored++;
            continue;
          }
          try {
            await this.addAttachment(ids[k]!, f);
            files++;
          } catch {
            filesNotRestored++;
          }
        }
        // Items that were in the source's trash go to our trash.
        if (v.items[k]!.tags?.includes(TRASHED_TAG)) {
          await this.trashItem(ids[k]!);
          trashed++;
        }
      }
    }
    return withFiles ? { created: done, trashed, files, filesNotRestored } : { created: done, trashed };
  }
}
