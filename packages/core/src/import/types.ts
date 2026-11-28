import type { ItemPayload } from "../items/model.ts";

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

export function finalize(source: string, vaults: ImportedVault[], warnings: string[], trashed: number): ImportResult {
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
