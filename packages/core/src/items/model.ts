/**
 * Item payloads: the plaintext that lives inside `content` (crypto-spec §4.2).
 * Everything here is encrypted client-side; the server never sees any of it.
 */

export type ItemType = "login" | "note" | "card" | "identity" | "sshKey" | "wifi" | "alias" | "custom";

export type FieldKind = "text" | "hidden" | "totp" | "date" | "url" | "email" | "phone";

export interface CustomField {
  name: string;
  kind: FieldKind;
  value: string;
}

export type UrlMatch = "domain" | "host" | "exact" | "startsWith" | "never";

export interface LoginUrl {
  url: string;
  match?: UrlMatch; // default "domain" (eTLD+1)
}

export interface Passkey {
  credentialId: string; // b64u
  rpId: string;
  rpName?: string;
  userHandle: string; // b64u
  userName: string;
  userDisplayName?: string;
  /** PKCS#8 private key (b64u). Only present for passkeys created/imported by PaoPass. */
  privateKey?: string;
  algorithm: -7 | -8 | -257;
  signCount: number;
  createdAt: number;
}

export interface Attachment {
  id: string;
  name: string;
  size: number;
  mime: string;
  /** File key (b64u, 32 bytes), see crypto-spec §4.3. */
  key: string;
  chunks: number;
}

interface Base<T extends ItemType> {
  type: T;
  title: string;
  note?: string;
  favorite?: boolean;
  /** Pinned to the top of the authenticator view (its one-time codes). Independent of `favorite`. */
  totpFavorite?: boolean;
  folder?: string;
  tags?: string[];
  fields?: CustomField[];
  attachments?: Attachment[];
  createdAt: number;
  updatedAt: number;
  /** Where this item came from, e.g. "protonpass". Informational. */
  importedFrom?: string;
}

export interface LoginItem extends Base<"login"> {
  username?: string;
  email?: string;
  password?: string;
  urls?: LoginUrl[];
  /** otpauth:// URI or bare base32 secret. */
  totp?: string;
  passkeys?: Passkey[];
  /** Alias address generated for this login, if any. */
  alias?: string;
  passwordUpdatedAt?: number;
}

export type NoteItem = Base<"note">;

export interface CardItem extends Base<"card"> {
  cardholder?: string;
  number?: string;
  expMonth?: string;
  expYear?: string;
  cvv?: string;
  pin?: string;
  brand?: string;
}

export interface IdentityItem extends Base<"identity"> {
  fullName?: string;
  firstName?: string;
  middleName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  birthdate?: string;
  gender?: string;
  company?: string;
  jobTitle?: string;
  address1?: string;
  address2?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  /** National identifiers (CPF, SSN, passport...) as labelled hidden fields live in `fields`. */
}

export interface SshKeyItem extends Base<"sshKey"> {
  privateKey?: string;
  publicKey?: string;
  fingerprint?: string;
}

export interface WifiItem extends Base<"wifi"> {
  ssid?: string;
  password?: string;
  /** "wpa" | "wpa2" | "wpa3" | "wep" | "none", or any other value from an import. */
  security?: string;
}

/** An e-mail alias that forwards to the user's mailbox (managed by /aliases). */
export interface AliasItem extends Base<"alias"> {
  address: string;
}

export type CustomItem = Base<"custom">;

export type ItemPayload = LoginItem | NoteItem | CardItem | IdentityItem | SshKeyItem | WifiItem | AliasItem | CustomItem;

export const ITEM_TYPES: readonly ItemType[] = ["login", "note", "card", "identity", "sshKey", "wifi", "alias", "custom"];

/** Strings that a search box should match against. Secrets are deliberately excluded. */
export function searchableText(p: ItemPayload): string {
  const parts: (string | undefined)[] = [p.title, p.folder, ...(p.tags ?? [])];
  switch (p.type) {
    case "login":
      parts.push(p.username, p.email, p.alias, ...(p.urls ?? []).map((u) => u.url));
      break;
    case "card":
      parts.push(p.cardholder, p.brand, p.number ? p.number.slice(-4) : undefined);
      break;
    case "identity":
      parts.push(p.fullName, p.firstName, p.lastName, p.email, p.company);
      break;
    case "wifi":
      parts.push(p.ssid);
      break;
    case "alias":
      parts.push(p.address);
      break;
  }
  for (const f of p.fields ?? []) if (f.kind !== "hidden" && f.kind !== "totp") parts.push(f.name, f.value);
  return parts.filter(Boolean).join(" \u0001 ").toLowerCase();
}
