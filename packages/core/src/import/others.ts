import type { CustomField, ItemPayload } from "../items/model.ts";
import { csvObjects } from "./csv.ts";
import { ImportError, type ImportResult, finalize } from "./types.ts";

// Untrusted, schemaless import JSON: every field is narrowed with s()/typeof checks before use.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;
const s = (x: unknown) => (typeof x === "string" && x.length ? x : undefined);

/** Bitwarden / Vaultwarden unencrypted JSON export. */
export function importBitwardenJson(text: string): ImportResult {
  const data = JSON.parse(text) as Json;
  if (data.encrypted) throw new ImportError("Encrypted Bitwarden exports are not supported; export as unencrypted JSON.", "encrypted");
  if (!Array.isArray(data.items)) throw new ImportError("Not a Bitwarden JSON export.", "unsupported");
  const folders = new Map<string, string>((data.folders ?? []).map((f: Json) => [f.id, f.name]));
  const items: ItemPayload[] = [];
  const warnings: string[] = [];
  let skipped = 0;
  for (const it of data.items as Json[]) {
    const fields: CustomField[] = (it.fields ?? []).map((f: Json) => ({
      name: String(f.name ?? "Field"),
      kind: f.type === 1 ? "hidden" : "text",
      value: String(f.value ?? ""),
    }));
    const base = {
      title: String(it.name || "Untitled"),
      note: s(it.notes),
      favorite: it.favorite || undefined,
      folder: it.folderId ? folders.get(it.folderId) : undefined,
      fields,
      createdAt: Date.parse(it.creationDate) || Date.now(),
      updatedAt: Date.parse(it.revisionDate) || Date.now(),
      importedFrom: "bitwarden",
    };
    switch (it.type) {
      case 1:
        items.push({
          ...base,
          type: "login",
          username: s(it.login?.username),
          password: s(it.login?.password),
          totp: s(it.login?.totp),
          urls: (it.login?.uris ?? []).filter((u: Json) => u.uri).map((u: Json) => ({ url: u.uri })),
        });
        if (it.login?.fido2Credentials?.length) warnings.push(`"${base.title}": passkeys must be re-created.`);
        break;
      case 2:
        items.push({ ...base, type: "note" });
        break;
      case 3:
        items.push({
          ...base,
          type: "card",
          cardholder: s(it.card?.cardholderName),
          number: s(it.card?.number),
          brand: s(it.card?.brand),
          expMonth: s(it.card?.expMonth),
          expYear: s(it.card?.expYear),
          cvv: s(it.card?.code),
        });
        break;
      case 4: {
        const i = it.identity ?? {};
        items.push({
          ...base,
          type: "identity",
          firstName: s(i.firstName),
          middleName: s(i.middleName),
          lastName: s(i.lastName),
          email: s(i.email),
          phone: s(i.phone),
          company: s(i.company),
          address1: s(i.address1),
          address2: s(i.address2),
          city: s(i.city),
          state: s(i.state),
          postalCode: s(i.postalCode),
          country: s(i.country),
        });
        break;
      }
      case 5:
        items.push({
          ...base,
          type: "sshKey",
          privateKey: s(it.sshKey?.privateKey),
          publicKey: s(it.sshKey?.publicKey),
          fingerprint: s(it.sshKey?.keyFingerprint),
        });
        break;
      default:
        skipped++;
    }
  }
  if (skipped) warnings.push(`${skipped} item(s) of unknown type were skipped.`);
  return finalize("bitwarden", [{ name: "Bitwarden", items }], warnings, 0);
}

/** Chrome / Edge / Firefox / generic "name,url,username,password" CSV. */
export function importBrowserCsv(text: string): ImportResult {
  const rows = csvObjects(text);
  const h = rows[0] ?? {};
  if (!("password" in h) || !("url" in h || "origin" in h)) throw new ImportError("Unrecognised CSV header.", "unsupported");
  const items: ItemPayload[] = rows.map((r) => ({
    type: "login",
    title: r.name || hostOf(r.url || r.origin) || "Untitled",
    username: r.username || undefined,
    password: r.password || undefined,
    urls: r.url || r.origin ? [{ url: r.url || r.origin! }] : undefined,
    note: r.note || r.notes || undefined,
    // Firefox writes milliseconds since the epoch; Chrome has no timestamps.
    createdAt: Number(r.timecreated) || Date.now(),
    updatedAt: Number(r.timepasswordchanged) || Date.now(),
    importedFrom: "browser-csv",
  }));
  return finalize("browser-csv", [{ name: "Browser", items }], [], 0);
}

function hostOf(u: string | undefined): string | undefined {
  try {
    return u ? new URL(u).hostname : undefined;
  } catch {
    return undefined;
  }
}
