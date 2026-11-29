/**
 * Proton Pass importer. Accepts:
 *  - the ZIP export ("Proton Pass/data.json"), optionally with "files/" attachments;
 *  - the PGP-encrypted ZIP export ("Proton Pass/data.pgp") — needs `decryptPgp` and the passphrase;
 *  - a bare data.json;
 *  - the CSV export.
 *
 * Everything is parsed locally; nothing leaves the device until it is encrypted.
 */
import { unzipSync, strFromU8 } from "fflate";
import type { CardItem, CustomField, IdentityItem, ItemPayload, LoginItem, Passkey, SshKeyItem, WifiItem } from "../items/model.ts";
import { csvObjects } from "./csv.ts";
import { ImportError, type ImportResult, type ImportedVault, finalize } from "./types.ts";

export type DecryptPgp = (armoredOrBinary: Uint8Array, passphrase: string) => Promise<string>;

export interface ProtonImportOptions {
  passphrase?: string;
  decryptPgp?: DecryptPgp;
  /** Include items that were in Proton's trash (default: true, they land in our trash). */
  includeTrashed?: boolean;
}

/** Returned items that were trashed in Proton carry this tag so the caller can trash them. */
export const TRASHED_TAG = "proton:trashed";

// Untrusted, schemaless import JSON: every field is narrowed with s()/typeof checks before use.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

export async function importProtonPass(input: Uint8Array | string, opts: ProtonImportOptions = {}): Promise<ImportResult> {
  if (typeof input === "string") {
    const t = input.trimStart();
    return t.startsWith("{") ? fromJson(JSON.parse(t), opts, 0) : fromCsv(input);
  }
  const bytes: Uint8Array = input;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return fromZip(bytes, opts);
  const asText = new TextDecoder().decode(bytes).trimStart();
  if (asText.startsWith("{")) return fromJson(JSON.parse(asText), opts, 0);
  if (asText.startsWith("-----BEGIN PGP")) return fromJson(JSON.parse(await decrypt(bytes, opts)), opts, 0);
  return fromCsv(asText);
}

async function decrypt(data: Uint8Array, opts: ProtonImportOptions): Promise<string> {
  if (!opts.decryptPgp) throw new ImportError("This export is encrypted; PGP support is not available here.", "encrypted");
  if (!opts.passphrase) throw new ImportError("This export is encrypted. Enter the passphrase you chose when exporting.", "encrypted");
  try {
    return await opts.decryptPgp(data, opts.passphrase);
  } catch {
    throw new ImportError("Could not decrypt the export: wrong passphrase?", "bad_password");
  }
}

async function fromZip(bytes: Uint8Array, opts: ProtonImportOptions): Promise<ImportResult> {
  // Only ONE data.json / data.pgp is decompressed (attachments are just counted), with a size
  // cap, and the number of entries is capped: a crafted ZIP can't exhaust the tab's memory or
  // CPU. fflate allocates the declared size up front and never inflates past it, so checking
  // the declared size bounds the real one. (The entry count comes from the file: a ZIP64
  // directory can claim billions of entries in a few bytes.)
  const MAX_DATA = 256 * 1024 * 1024;
  const MAX_ENTRIES = 100_000;
  let files: Record<string, Uint8Array>;
  const names: string[] = [];
  let tooBig = false;
  let tooMany = false;
  let picked = false;
  try {
    files = unzipSync(bytes, {
      filter: (f) => {
        if (names.length >= MAX_ENTRIES) {
          tooMany = true;
          throw new Error("too many entries");
        }
        names.push(f.name);
        if (picked || !/(^|\/)data\.(json|pgp)$/i.test(f.name)) return false;
        if (f.originalSize > MAX_DATA) {
          tooBig = true;
          throw new Error("too big");
        }
        picked = true;
        return true;
      },
    });
  } catch {
    if (tooBig) throw new ImportError("The export is larger than 256 MB once decompressed.", "corrupt");
    if (tooMany) throw new ImportError("The ZIP archive has too many files.", "corrupt");
    throw new ImportError("The file is not a valid ZIP archive.", "corrupt");
  }
  const [name, content] = Object.entries(files)[0] ?? [];
  const attachments = names.filter((n) => /(^|\/)files\/.+/i.test(n) && !n.endsWith("/")).length;
  let data: Json;
  if (!name || !content) throw new ImportError("No Proton Pass data found in this ZIP.", "unsupported");
  else if (/\.json$/i.test(name)) data = JSON.parse(strFromU8(content));
  else data = JSON.parse(await decrypt(content, opts));
  return fromJson(data, opts, attachments);
}

function fromJson(data: Json, opts: ProtonImportOptions, attachmentFiles: number): ImportResult {
  if (!data || typeof data !== "object" || typeof data.vaults !== "object") {
    throw new ImportError("This does not look like a Proton Pass export.", "unsupported");
  }
  if (data.encrypted === true) {
    throw new ImportError("This JSON is still encrypted; export again or use the .pgp file.", "encrypted");
  }
  const warnings: string[] = [];
  let trashed = 0;
  let passkeysNeedingReenrol = 0;
  let filesReferenced = 0;
  const vaults: ImportedVault[] = [];
  for (const v of Object.values<Json>(data.vaults)) {
    const items: ItemPayload[] = [];
    for (const it of (v.items ?? []) as Json[]) {
      const isTrashed = it.state === 2;
      if (isTrashed) {
        trashed++;
        if (opts.includeTrashed === false) continue;
      }
      filesReferenced += Array.isArray(it.files) ? it.files.length : 0;
      const mapped = mapItem(it);
      if (!mapped) {
        warnings.push(`Skipped an item of unknown type "${it?.data?.type}".`);
        continue;
      }
      if (isTrashed) mapped.tags = [...(mapped.tags ?? []), TRASHED_TAG];
      if (mapped.type === "login") passkeysNeedingReenrol += (mapped.passkeys ?? []).filter((p) => !p.privateKey).length;
      items.push(mapped);
    }
    vaults.push({ name: String(v.name || "Proton Pass"), items });
  }
  if (passkeysNeedingReenrol) {
    warnings.push(
      `${passkeysNeedingReenrol} passkey(s) were imported as references only: Proton Pass does not export passkey private keys in a portable format. Sign in to those sites and add a new passkey with PaoPass.`,
    );
  }
  const files = Math.max(attachmentFiles, filesReferenced);
  if (files)
    warnings.push(
      `${files} attachment(s) found. PaoPass does not import attachments yet: download them from Proton Pass and add them to the items by hand.`,
    );
  return finalize("protonpass", vaults, warnings, trashed);
}

function ms(t: unknown): number {
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0) return Date.now();
  return n < 1e12 ? n * 1000 : n; // Proton uses seconds
}

function str(x: unknown): string | undefined {
  return typeof x === "string" && x.length > 0 ? x : undefined;
}

function extraFields(list: unknown): CustomField[] {
  if (!Array.isArray(list)) return [];
  const out: CustomField[] = [];
  for (const f of list as Json[]) {
    const name = String(f.fieldName ?? "Field");
    if (f.type === "totp") out.push({ name, kind: "totp", value: String(f.data?.totpUri ?? "") });
    else if (f.type === "timestamp") {
      const ts = f.data?.timestamp;
      const d = typeof ts === "string" || typeof ts === "number" ? new Date(isNaN(Number(ts)) ? ts : ms(ts)) : undefined;
      out.push({ name, kind: "date", value: d && !isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : String(ts ?? "") });
    } else out.push({ name, kind: f.type === "hidden" ? "hidden" : "text", value: String(f.data?.content ?? "") });
  }
  return out;
}

function sections(list: unknown): CustomField[] {
  if (!Array.isArray(list)) return [];
  return (list as Json[]).flatMap((s) =>
    extraFields(s.sectionFields).map((f) => (s.sectionName ? { ...f, name: `${s.sectionName} · ${f.name}` } : f)),
  );
}

function mapPasskeys(list: unknown): Passkey[] {
  if (!Array.isArray(list)) return [];
  return (list as Json[]).map((p) => ({
    credentialId: String(p.credentialId ?? p.keyId ?? ""),
    rpId: String(p.rpId ?? p.domain ?? ""),
    rpName: str(p.rpName),
    userHandle: String(p.userHandle ?? p.userId ?? ""),
    userName: String(p.userName ?? ""),
    userDisplayName: str(p.userDisplayName),
    algorithm: -7,
    signCount: 0,
    createdAt: ms(p.createTime),
  }));
}

const WIFI_SECURITY: Record<number, string> = { 0: "none", 1: "wpa", 2: "wpa2", 3: "wpa3", 4: "wep" };

function mapItem(it: Json): ItemPayload | undefined {
  const d = it.data ?? {};
  const md = d.metadata ?? {};
  const c = d.content ?? {};
  const base = {
    title: String(md.name || "Untitled"),
    note: str(md.note),
    favorite: it.pinned === true || undefined,
    fields: extraFields(d.extraFields),
    createdAt: ms(it.createTime),
    updatedAt: ms(it.modifyTime),
    importedFrom: "protonpass",
  };
  switch (d.type) {
    case "login": {
      const item: LoginItem = {
        ...base,
        type: "login",
        username: str(c.itemUsername),
        email: str(c.itemEmail),
        password: str(c.password),
        urls: Array.isArray(c.urls) ? c.urls.filter(Boolean).map((url: string) => ({ url })) : undefined,
        totp: str(c.totpUri),
        passkeys: mapPasskeys(c.passkeys),
      };
      // Older exports have no itemUsername: Proton's single field was the e-mail.
      if (!item.username && item.email && !String(item.email).includes("@")) {
        item.username = item.email;
        item.email = undefined;
      }
      return item;
    }
    case "alias":
      return { ...base, type: "alias", address: String(it.aliasEmail ?? md.name ?? "") };
    case "note":
      return { ...base, type: "note" };
    case "creditCard": {
      const [y, m] = String(c.expirationDate ?? "").split("-");
      const item: CardItem = {
        ...base,
        type: "card",
        cardholder: str(c.cardholderName),
        number: str(c.number),
        cvv: str(c.verificationNumber),
        pin: str(c.pin),
        expMonth: m && /^\d{1,2}$/.test(m) ? m.padStart(2, "0") : undefined,
        expYear: y && /^\d{4}$/.test(y) ? y : undefined,
      };
      return item;
    }
    case "identity": {
      const fields = [
        ...base.fields,
        ...extraFields(c.extraPersonalDetails),
        ...extraFields(c.extraAddressDetails),
        ...extraFields(c.extraContactDetails),
        ...extraFields(c.extraWorkDetails),
        ...sections(c.extraSections),
      ];
      const extra: [string, unknown, CustomField["kind"]][] = [
        ["Social security number", c.socialSecurityNumber, "hidden"],
        ["Passport number", c.passportNumber, "hidden"],
        ["License number", c.licenseNumber, "hidden"],
        ["Website", c.website, "url"],
        ["Personal website", c.personalWebsite, "url"],
        ["Second phone", c.secondPhoneNumber, "phone"],
        ["Work phone", c.workPhoneNumber, "phone"],
        ["Work e-mail", c.workEmail, "email"],
        ["X", c.xHandle, "text"],
        ["LinkedIn", c.linkedin, "text"],
        ["Reddit", c.reddit, "text"],
        ["Facebook", c.facebook, "text"],
        ["Yahoo", c.yahoo, "text"],
        ["Instagram", c.instagram, "text"],
        ["Floor", c.floor, "text"],
        ["County", c.county, "text"],
      ];
      for (const [name, value, kind] of extra) if (str(value)) fields.push({ name, kind, value: String(value) });
      const item: IdentityItem = {
        ...base,
        fields,
        type: "identity",
        fullName: str(c.fullName),
        firstName: str(c.firstName),
        middleName: str(c.middleName),
        lastName: str(c.lastName),
        email: str(c.email),
        phone: str(c.phoneNumber),
        birthdate: str(c.birthdate),
        gender: str(c.gender),
        company: str(c.company) ?? str(c.organization),
        jobTitle: str(c.jobTitle),
        address1: str(c.streetAddress),
        city: str(c.city),
        state: str(c.stateOrProvince),
        postalCode: str(c.zipOrPostalCode),
        country: str(c.countryOrRegion),
      };
      return item;
    }
    case "sshKey": {
      const item: SshKeyItem = {
        ...base,
        fields: [...base.fields, ...sections(c.sections)],
        type: "sshKey",
        privateKey: str(c.privateKey),
        publicKey: str(c.publicKey),
        fingerprint: str(c.fingerprint),
      };
      return item;
    }
    case "wifi": {
      const item: WifiItem = {
        ...base,
        fields: [...base.fields, ...sections(c.sections)],
        type: "wifi",
        ssid: str(c.ssid),
        password: str(c.password),
        security: WIFI_SECURITY[Number(c.security)] ?? undefined,
      };
      return item;
    }
    case "custom":
      return { ...base, fields: [...base.fields, ...sections(c.sections)], type: "custom" };
    default:
      return undefined;
  }
}

function fromCsv(text: string): ImportResult {
  const rows = csvObjects(text);
  if (!rows.length || !("type" in rows[0]!) || !("name" in rows[0])) {
    throw new ImportError("Unrecognised CSV: expected the Proton Pass CSV export.", "unsupported");
  }
  const byVault = new Map<string, ItemPayload[]>();
  const warnings = [
    "CSV exports from Proton Pass do not include custom fields, identities, cards or passkeys in full. Prefer the ZIP export.",
  ];
  for (const r of rows) {
    const vault = r.vault || "Proton Pass";
    const base = {
      title: r.name || "Untitled",
      note: r.note || undefined,
      createdAt: ms(r.createtime),
      updatedAt: ms(r.modifytime),
      importedFrom: "protonpass",
    };
    let item: ItemPayload;
    if (r.type === "login") {
      item = {
        ...base,
        type: "login",
        username: r.username || undefined,
        email: r.email || undefined,
        password: r.password || undefined,
        urls: r.url
          ? r.url
              .split(/\s*,\s*/)
              .filter(Boolean)
              .map((url) => ({ url }))
          : undefined,
        totp: r.totp || undefined,
      };
    } else if (r.type === "alias") item = { ...base, type: "alias", address: r.email || r.name || "" };
    else item = { ...base, type: "note" };
    if (!byVault.has(vault)) byVault.set(vault, []);
    byVault.get(vault)!.push(item);
  }
  return finalize(
    "protonpass-csv",
    [...byVault].map(([name, items]) => ({ name, items })),
    warnings,
    0,
  );
}
