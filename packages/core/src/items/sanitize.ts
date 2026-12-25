/**
 * Item payloads are not trusted to be well-formed. They come from other members of a shared
 * vault (anyone with write access can encrypt any JSON under the vault key), from import files
 * and from older or newer clients, while everything that consumes them (lists, search, URL
 * matching, autofill, attachment requests) assumes the shapes in model.ts. So a payload is
 * normalised once, where it enters: after decryption and at the end of every importer.
 *
 *  - an unknown item type, or something that is not an object, is rejected;
 *  - a known field of the wrong type is dropped (required ones get a default);
 *  - list entries that can't be repaired are dropped;
 *  - attachment ids must be UUIDs: they become part of API paths;
 *  - unknown fields are kept as they are (forward compatibility), except keys that could
 *    change an object's prototype.
 */
import { ITEM_TYPES, type FieldKind, type ItemPayload, type UrlMatch } from "./model.ts";

type Obj = Record<string, unknown>;

const FIELD_KINDS: readonly FieldKind[] = ["text", "hidden", "totp", "date", "url", "email", "phone"];
const URL_MATCHES: readonly UrlMatch[] = ["domain", "host", "exact", "startsWith", "never"];
const PASSKEY_ALGS = [-7, -8, -257] as const;
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
/** Largest timestamp a Date can hold (ms). */
const MAX_TIME = 8.64e15;
/** Attachment ids are generated with crypto.randomUUID() and used in request paths. */
export const ATTACHMENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const STRINGS: Record<string, readonly string[]> = {
  login: ["username", "email", "password", "totp", "alias"],
  card: ["cardholder", "number", "expMonth", "expYear", "cvv", "pin", "brand"],
  identity: [
    "fullName",
    "firstName",
    "middleName",
    "lastName",
    "email",
    "phone",
    "birthdate",
    "gender",
    "company",
    "jobTitle",
    "address1",
    "address2",
    "city",
    "state",
    "postalCode",
    "country",
  ],
  sshKey: ["privateKey", "publicKey", "fingerprint"],
  wifi: ["ssid", "password", "security"],
  alias: [],
  note: [],
  custom: [],
};

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** A string, or a finite number / boolean written as one (sloppy exports); otherwise undefined. */
function text(v: unknown): string | undefined {
  if (typeof v === "string") return v;
  if ((typeof v === "number" && Number.isFinite(v)) || typeof v === "bigint" || typeof v === "boolean") return String(v);
  return undefined;
}

const time = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= MAX_TIME ? v : undefined);

function list<T>(v: unknown, f: (x: unknown) => T | undefined): T[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: T[] = [];
  for (const x of v) {
    const y = f(x);
    if (y !== undefined) out.push(y);
  }
  return out;
}

function field(v: unknown) {
  if (!isObj(v)) return undefined;
  const value = text(v.value);
  if (value === undefined) return undefined;
  const kind = FIELD_KINDS.includes(v.kind as FieldKind) ? (v.kind as FieldKind) : "text";
  return { name: text(v.name) ?? "Field", kind, value };
}

function loginUrl(v: unknown) {
  if (!isObj(v) || typeof v.url !== "string") return undefined;
  return URL_MATCHES.includes(v.match as UrlMatch) ? { url: v.url, match: v.match as UrlMatch } : { url: v.url };
}

function attachment(v: unknown) {
  if (!isObj(v) || typeof v.id !== "string" || !ATTACHMENT_ID.test(v.id) || typeof v.key !== "string") return undefined;
  const size = typeof v.size === "number" && Number.isSafeInteger(v.size) && v.size >= 0 ? v.size : 0;
  const chunks = typeof v.chunks === "number" && Number.isSafeInteger(v.chunks) && v.chunks >= 0 ? v.chunks : 0;
  return { id: v.id, name: text(v.name) ?? "file", size, mime: text(v.mime) ?? "application/octet-stream", key: v.key, chunks };
}

function passkey(v: unknown, now: number) {
  if (!isObj(v)) return undefined;
  const credentialId = text(v.credentialId);
  const rpId = text(v.rpId);
  if (credentialId === undefined || rpId === undefined) return undefined;
  const out: Obj = {
    credentialId,
    rpId,
    userHandle: text(v.userHandle) ?? "",
    userName: text(v.userName) ?? "",
    algorithm: PASSKEY_ALGS.includes(v.algorithm as -7) ? v.algorithm : -7,
    signCount: typeof v.signCount === "number" && Number.isSafeInteger(v.signCount) && v.signCount >= 0 ? v.signCount : 0,
    createdAt: time(v.createdAt) ?? now,
  };
  for (const k of ["rpName", "userDisplayName", "privateKey"]) {
    const s = text(v[k]);
    if (s !== undefined) out[k] = s;
  }
  return out;
}

/**
 * Normalise an untrusted payload (see above). Throws a TypeError for something that is not an
 * item of a known type. `now` is the default for missing or invalid timestamps.
 */
export function sanitizePayload(raw: unknown, now = Date.now()): ItemPayload {
  if (!isObj(raw)) throw new TypeError("malformed item");
  const type = raw.type;
  if (typeof type !== "string" || !(ITEM_TYPES as readonly string[]).includes(type)) throw new TypeError("unsupported item type");
  const out: Obj = {};
  for (const k of Object.keys(raw)) if (!UNSAFE_KEYS.has(k)) out[k] = raw[k];
  const set = (k: string, v: unknown) => {
    if (v === undefined) delete out[k];
    else out[k] = v;
  };

  set("title", text(raw.title) ?? "Untitled");
  set("createdAt", time(raw.createdAt) ?? now);
  set("updatedAt", time(raw.updatedAt) ?? now);
  for (const k of ["note", "folder", "importedFrom"]) if (Object.hasOwn(raw, k)) set(k, text(raw[k]));
  if (Object.hasOwn(raw, "favorite")) set("favorite", typeof raw.favorite === "boolean" ? raw.favorite : undefined);
  if (Object.hasOwn(raw, "totpFavorite")) set("totpFavorite", typeof raw.totpFavorite === "boolean" ? raw.totpFavorite : undefined);
  if (Object.hasOwn(raw, "tags"))
    set(
      "tags",
      list(raw.tags, (x) => (typeof x === "string" ? x : undefined)),
    );
  if (Object.hasOwn(raw, "fields")) set("fields", list(raw.fields, field));
  if (Object.hasOwn(raw, "attachments")) set("attachments", list(raw.attachments, attachment));

  for (const k of STRINGS[type]!) if (Object.hasOwn(raw, k)) set(k, text(raw[k]));
  if (type === "login") {
    if (Object.hasOwn(raw, "urls")) set("urls", list(raw.urls, loginUrl));
    if (Object.hasOwn(raw, "passkeys"))
      set(
        "passkeys",
        list(raw.passkeys, (x) => passkey(x, now)),
      );
    if (Object.hasOwn(raw, "passwordUpdatedAt")) set("passwordUpdatedAt", time(raw.passwordUpdatedAt));
  }
  if (type === "alias") set("address", text(raw.address) ?? "");
  return out as unknown as ItemPayload;
}
