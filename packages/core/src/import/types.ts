import type { ItemPayload } from "../items/model.ts";
import { sanitizePayload } from "../items/sanitize.ts";

/** An attachment file carried by an export (PaoPass exports with `files`), to upload again on import. */
export interface ImportedFile {
  name: string;
  mime: string;
  bytes: Uint8Array;
}

export interface ImportedVault {
  name: string;
  items: ItemPayload[];
  /**
   * Attachment files for `items[i]`, index-aligned with `items`. Present only when the source
   * carried files; the item payloads never keep attachment references (ids and keys of the old
   * server), so each file is re-encrypted under a fresh key and id when it is stored.
   */
  files?: ImportedFile[][];
  /**
   * The source marked this vault as not verified by whoever exported it (a PaoPass export of a
   * shared vault whose owner they never confirmed): its items may come from a malicious server.
   * `Session.importResult` skips such vaults unless told otherwise.
   */
  unverified?: true;
}

export interface ImportReport {
  source: string;
  vaults: number;
  items: number;
  byType: Record<string, number>;
  trashed: number;
  /** Attachment files that will be uploaded again (only when the source carried any). */
  files?: { count: number; bytes: number };
  /**
   * Files the source carries but attaches to no item, because more than one item claims them
   * (a PaoPass export made before each file was bound to one item; crypto-spec §6.2). Only when
   * there are any.
   */
  ambiguousFiles?: number;
  /** Vaults marked `unverified` and the items in them (only when there are any). */
  unverified?: { vaults: number; items: number };
  /** Human-readable notes about anything that could not be carried over 1:1. */
  warnings: string[];
}

export interface ImportResult {
  vaults: ImportedVault[];
  report: ImportReport;
}

export class ImportError extends Error {
  constructor(
    message: string,
    public readonly code: "unsupported" | "encrypted" | "bad_password" | "corrupt",
  ) {
    super(message);
    this.name = "ImportError";
  }
}

export function emptyReport(source: string): ImportReport {
  return { source, vaults: 0, items: 0, byType: {}, trashed: 0, warnings: [] };
}

/**
 * Every importer ends here. Import files are untrusted: each item is normalised to the item
 * model (wrong types dropped, unknown item types skipped), and attachment references are
 * removed (they name files and keys on the old server). Files the export does carry
 * (`input[].files`, aligned with `items`) stay aligned with their item and are uploaded again.
 */
export function finalize(source: string, input: ImportedVault[], warnings: string[], trashed: number): ImportResult {
  const now = Date.now();
  let skipped = 0;
  let missing = 0;
  let fileCount = 0;
  let fileBytes = 0;
  const vaults: ImportedVault[] = input.map((v) => {
    const items: ItemPayload[] = [];
    const files: ImportedFile[][] = [];
    (Array.isArray(v.items) ? v.items : []).forEach((raw: unknown, i) => {
      try {
        const { attachments: att, ...p } = sanitizePayload(raw, now);
        JSON.stringify(p); // absurdly deep values in unknown fields: skip the item instead of failing later
        const f = v.files?.[i] ?? [];
        missing += Math.max(0, (att?.length ?? 0) - f.length);
        fileCount += f.length;
        for (const x of f) fileBytes += x.bytes.length;
        items.push(p as ItemPayload);
        files.push(f);
      } catch {
        skipped++;
      }
    });
    const name = typeof v.name === "string" && v.name.trim() ? v.name : "Imported";
    return {
      name,
      items,
      ...(files.some((f) => f.length) ? { files } : {}),
      ...(v.unverified === true ? { unverified: true as const } : {}),
    };
  });
  if (skipped) warnings.push(`${skipped} item(s) could not be read and were skipped.`);
  // References whose file the source does carry but can't give to one item are taken out by the
  // importer before this (and reported as claimed by more than one item): these files are absent.
  if (missing) warnings.push(`${missing} attachment reference(s) were not imported: their files are not in the export.`);
  const report = emptyReport(source);
  if (fileCount) report.files = { count: fileCount, bytes: fileBytes };
  const unverified = vaults.filter((v) => v.unverified);
  if (unverified.length) report.unverified = { vaults: unverified.length, items: unverified.reduce((n, v) => n + v.items.length, 0) };
  report.vaults = vaults.length;
  report.trashed = trashed;
  report.warnings = warnings;
  for (const v of vaults)
    for (const i of v.items) {
      report.items++;
      report.byType[i.type] = (report.byType[i.type] ?? 0) + 1;
    }
  return { vaults, report };
}
