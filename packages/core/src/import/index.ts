import { importProtonPass, type ProtonImportOptions } from "./protonpass.ts";
import { importBitwardenJson, importBrowserCsv } from "./others.ts";
import { ImportError, type ImportResult } from "./types.ts";
import { decryptExport, fromPaoPassExport, isEncryptedExport } from "./paopass.ts";

export * from "./types.ts";
export { importProtonPass, TRASHED_TAG } from "./protonpass.ts";
export { importBitwardenJson, importBrowserCsv } from "./others.ts";
export type { DecryptPgp, ProtonImportOptions } from "./protonpass.ts";
export { encryptExport, decryptExport, isEncryptedExport, fromPaoPassExport, type ExportFile } from "./paopass.ts";

export type ImportFormat = "auto" | "protonpass" | "bitwarden" | "browser-csv";

/**
 * Detects the format from content (not the file name) and imports it. The file is untrusted:
 * anything it makes a parser trip over (malformed JSON, wrong types, absurd nesting) is
 * reported as an `ImportError` ("corrupt"), never as an internal error.
 */
export async function importFile(bytes: Uint8Array, format: ImportFormat = "auto", opts: ProtonImportOptions = {}): Promise<ImportResult> {
  try {
    return await detectAndImport(bytes, format, opts);
  } catch (e) {
    if (e instanceof ImportError) throw e;
    throw new ImportError("The file looks damaged.", "corrupt");
  }
}

async function detectAndImport(bytes: Uint8Array, format: ImportFormat, opts: ProtonImportOptions): Promise<ImportResult> {
  if (format === "protonpass") return importProtonPass(bytes, opts);
  if (isEncryptedExport(bytes)) {
    if (!opts.passphrase) throw new ImportError("This PaoPass export is encrypted. Enter its password.", "encrypted");
    return fromPaoPassExport(await decryptExport(bytes, opts.passphrase));
  }
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return importProtonPass(bytes, opts); // ZIP → Proton
  const text = new TextDecoder().decode(bytes);
  const t = text.trimStart();
  if (format === "bitwarden") return importBitwardenJson(text);
  if (format === "browser-csv") return importBrowserCsv(text);
  if (t.startsWith("-----BEGIN PGP")) return importProtonPass(bytes, opts);
  if (t.startsWith("{")) {
    const j = JSON.parse(t);
    if (j && typeof j === "object" && j.format === "paopass-export") return fromPaoPassExport(j);
    if (j && typeof j === "object" && "vaults" in j) return importProtonPass(text, opts);
    if (j && typeof j === "object" && Array.isArray(j.items)) return importBitwardenJson(text);
    throw new ImportError("Unknown JSON export format.", "unsupported");
  }
  const header = t.split(/\r?\n/, 1)[0]!.toLowerCase();
  if (header.includes("type") && header.includes("vault")) return importProtonPass(text, opts);
  return importBrowserCsv(text);
}
