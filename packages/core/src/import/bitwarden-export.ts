/**
 * "Export for another password manager": Bitwarden's unencrypted JSON export, which Bitwarden,
 * Vaultwarden, Proton Pass and KeePassXC (2.7.7+) can import. Leaving PaoPass must not require
 * writing a converter.
 *
 * Field names follow Bitwarden's own export models (bitwarden/clients, libs/common/src/models/
 * export/: cipher.export.ts, login.export.ts, card.export.ts, identity.export.ts,
 * ssh-key.export.ts, field.export.ts, folder.export.ts; CipherType in libs/common/src/vault/enums/
 * cipher-type.ts: Login 1, SecureNote 2, Card 3, Identity 4, SshKey 5; FieldType Text 0,
 * Hidden 1) and the example file in https://bitwarden.com/help/condition-bitwarden-import/.
 *
 * Mapping: logins (uris, totp, fields) → type 1; notes → 2; cards → 3; identities → 4; SSH keys →
 * Bitwarden's type 5. Wi-Fi, alias and custom items become secure notes with their values as
 * custom fields. Each vault becomes a folder; an item's own folder becomes "Vault/Folder" (KeePassXC
 * nests on "/"). Not representable, so left out and counted: items in the Trash, attachments
 * (Bitwarden exports files separately), passkeys (Bitwarden's fido2Credentials needs a key
 * format PaoPass doesn't store for imported passkeys) and tags. KeePassXC's reader ignores the
 * `sshKey` object, so SSH keys only carry over to Bitwarden-compatible managers.
 *
 * Shared vaults whose owner the exporter never confirmed (`unverified`, crypto-spec §4.4) are left
 * out and counted unless asked for: the format has no way to mark them, and once imported elsewhere
 * content a malicious server planted would look like the user's own.
 */
import type { CustomField, ItemPayload } from "../items/model.ts";

export interface BitwardenField {
  name: string;
  value: string;
  type: 0 | 1;
  linkedId: null;
}

export interface BitwardenItem {
  id: string;
  organizationId: null;
  folderId: string | null;
  type: 1 | 2 | 3 | 4 | 5;
  reprompt: 0;
  name: string;
  notes: string | null;
  favorite: boolean;
  fields: BitwardenField[];
  collectionIds: null;
  creationDate: string;
  revisionDate: string;
  login?: {
    uris: { match: null; uri: string }[];
    username: string | null;
    password: string | null;
    totp: string | null;
    fido2Credentials: [];
  };
  secureNote?: { type: 0 };
  card?: {
    cardholderName: string | null;
    brand: string | null;
    number: string | null;
    expMonth: string | null;
    expYear: string | null;
    code: string | null;
  };
  identity?: Record<
    | "title"
    | "firstName"
    | "middleName"
    | "lastName"
    | "address1"
    | "address2"
    | "address3"
    | "city"
    | "state"
    | "postalCode"
    | "country"
    | "company"
    | "email"
    | "phone"
    | "ssn"
    | "username"
    | "passportNumber"
    | "licenseNumber",
    string | null
  >;
  sshKey?: { privateKey: string | null; publicKey: string | null; keyFingerprint: string | null };
}

export interface BitwardenExport {
  encrypted: false;
  folders: { id: string; name: string }[];
  items: BitwardenItem[];
}

export interface BitwardenExportSummary {
  items: number;
  /** Left out: Bitwarden has no Trash in its export. */
  trashed: number;
  /** Attachment files that are not in the file (Bitwarden exports them separately). */
  attachments: number;
  passkeys: number;
  /** Items (Trash included) of unverified shared vaults left out; 0 when they were asked for. */
  unverified: number;
}

export interface ExportSourceItem {
  vaultName: string;
  trashed: boolean;
  /** In a shared vault whose owner the exporter never confirmed: left out unless asked for. */
  unverified?: boolean;
  payload: ItemPayload;
}

const n = (x: string | undefined) => (x === undefined || x === "" ? null : x);
const field = (name: string, value: string | undefined, hidden = false): BitwardenField[] =>
  value ? [{ name, value, type: hidden ? 1 : 0, linkedId: null }] : [];
const custom = (fields: CustomField[] | undefined): BitwardenField[] =>
  (fields ?? []).map((f) => ({ name: f.name, value: f.value, type: f.kind === "hidden" || f.kind === "totp" ? 1 : 0, linkedId: null }));
const iso = (ms: number) => new Date(Number.isFinite(ms) && ms > 0 ? ms : Date.now()).toISOString();

export function toBitwardenExport(
  source: ExportSourceItem[],
  newId: () => string = () => crypto.randomUUID(),
  opts: { includeUnverified?: boolean } = {},
): { data: BitwardenExport; summary: BitwardenExportSummary } {
  const folders = new Map<string, string>();
  const folderId = (name: string) => {
    if (!folders.has(name)) folders.set(name, newId());
    return folders.get(name)!;
  };
  const summary: BitwardenExportSummary = { items: 0, trashed: 0, attachments: 0, passkeys: 0, unverified: 0 };
  const items: BitwardenItem[] = [];
  for (const { vaultName, trashed, unverified, payload: p } of source) {
    if (unverified && !opts.includeUnverified) {
      summary.unverified++;
      continue;
    }
    if (trashed) {
      summary.trashed++;
      continue;
    }
    summary.attachments += p.attachments?.length ?? 0;
    const base = {
      id: newId(),
      organizationId: null,
      folderId: folderId(p.folder ? `${vaultName}/${p.folder}` : vaultName),
      reprompt: 0 as const,
      name: p.title || "Untitled",
      notes: n(p.note),
      favorite: p.favorite === true,
      fields: custom(p.fields),
      collectionIds: null,
      creationDate: iso(p.createdAt),
      revisionDate: iso(p.updatedAt),
    };
    let item: BitwardenItem;
    switch (p.type) {
      case "login": {
        summary.passkeys += p.passkeys?.length ?? 0;
        const user = p.username || p.email;
        item = {
          ...base,
          type: 1,
          fields: [...base.fields, ...(p.username ? field("E-mail", p.email) : []), ...field("Alias", p.alias)],
          login: {
            uris: (p.urls ?? []).map((u) => ({ match: null, uri: u.url })),
            username: n(user),
            password: n(p.password),
            totp: n(p.totp),
            fido2Credentials: [],
          },
        };
        break;
      }
      case "card":
        item = {
          ...base,
          type: 3,
          fields: [...base.fields, ...field("PIN", p.pin, true)],
          card: {
            cardholderName: n(p.cardholder),
            brand: n(p.brand),
            number: n(p.number),
            expMonth: n(p.expMonth),
            expYear: n(p.expYear),
            code: n(p.cvv),
          },
        };
        break;
      case "identity":
        item = {
          ...base,
          type: 4,
          fields: [
            ...base.fields,
            ...field("Full name", p.fullName),
            ...field("Birth date", p.birthdate),
            ...field("Gender", p.gender),
            ...field("Job title", p.jobTitle),
          ],
          identity: {
            title: null,
            firstName: n(p.firstName),
            middleName: n(p.middleName),
            lastName: n(p.lastName),
            address1: n(p.address1),
            address2: n(p.address2),
            address3: null,
            city: n(p.city),
            state: n(p.state),
            postalCode: n(p.postalCode),
            country: n(p.country),
            company: n(p.company),
            email: n(p.email),
            phone: n(p.phone),
            ssn: null,
            username: null,
            passportNumber: null,
            licenseNumber: null,
          },
        };
        break;
      case "sshKey":
        item = {
          ...base,
          type: 5,
          sshKey: { privateKey: n(p.privateKey), publicKey: n(p.publicKey), keyFingerprint: n(p.fingerprint) },
        };
        break;
      case "wifi":
        item = {
          ...base,
          type: 2,
          secureNote: { type: 0 },
          fields: [
            ...field("Type", "Wi-Fi"),
            ...field("SSID", p.ssid),
            ...field("Password", p.password, true),
            ...field("Security", p.security),
            ...base.fields,
          ],
        };
        break;
      case "alias":
        item = { ...base, type: 2, secureNote: { type: 0 }, fields: [...field("E-mail alias", p.address), ...base.fields] };
        break;
      default: // note, custom
        item = { ...base, type: 2, secureNote: { type: 0 } };
    }
    items.push(item);
    summary.items++;
  }
  return { data: { encrypted: false, folders: [...folders].map(([name, id]) => ({ id, name })), items }, summary };
}
