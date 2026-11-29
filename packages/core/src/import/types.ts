import type { ItemPayload } from "../items/model.ts";
import { sanitizePayload } from "../items/sanitize.ts";

export interface ImportedVault {
  name: string;
  items: ItemPayload[];
}

export interface ImportReport {
  source: string;
  vaults: number;
  items: number;
  byType: Record<string, number>;
  trashed: number;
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
 * removed, since an export never contains the files themselves.
 */
export function finalize(source: string, input: ImportedVault[], warnings: string[], trashed: number): ImportResult {
  const now = Date.now();
  let skipped = 0;
  let attachments = 0;
  const vaults: ImportedVault[] = input.map((v) => ({
    name: typeof v.name === "string" && v.name.trim() ? v.name : "Imported",
    items: (Array.isArray(v.items) ? v.items : []).flatMap((raw: unknown) => {
      try {
        const { attachments: att, ...p } = sanitizePayload(raw, now);
        attachments += att?.length ?? 0;
        JSON.stringify(p); // absurdly deep values in unknown fields: skip the item instead of failing later
        return [p as ItemPayload];
      } catch {
        skipped++;
        return [];
      }
    }),
  }));
  if (skipped) warnings.push(`${skipped} item(s) could not be read and were skipped.`);
  if (attachments) warnings.push(`${attachments} attachment reference(s) were not imported: the export does not contain the files.`);
  const report = emptyReport(source);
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
