// Argument parsing for scripts/backup.mjs. pnpm 11 passes a literal "--" through to the script
// (`pnpm run backup -- --decrypt f` → ["--", "--decrypt", "f"]), so it is dropped here; anything
// unexpected is an error, never a silent fallback to creating a backup.

/**
 * @param {string[]} argv process.argv.slice(2)
 * @returns {{ mode: "create" } | { mode: "decrypt", file: string }}
 */
export function parseBackupArgs(argv) {
  const args = argv.filter((a) => a !== "--");
  if (args.length === 0) return { mode: "create" };
  if (args[0] === "--decrypt") {
    if (args.length !== 2 || args[1].startsWith("--"))
      throw new Error("--decrypt needs exactly one file: pnpm run backup --decrypt <file>");
    return { mode: "decrypt", file: args[1] };
  }
  throw new Error(`unknown argument ${args[0]} (usage: pnpm run backup  |  pnpm run backup --decrypt <file>)`);
}

/** backups/paopass-2026-11-29T21-05-09Z.sql.ppb: unique to the second, sorts by date. */
export const backupName = (now = new Date()) => `paopass-${now.toISOString().slice(0, 19).replace(/:/g, "-")}Z.sql.ppb`;
