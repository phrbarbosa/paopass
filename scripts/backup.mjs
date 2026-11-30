#!/usr/bin/env node
// Encrypted off-site backup of the instance database (ciphertext + metadata only; see
// docs/security/backup-restore.md). Attachments in R2 are copied separately (rclone/S3 API).
//
//   pnpm run backup                    → backups/paopass-<UTC timestamp>.sql.ppb (asks for a passphrase)
//   pnpm run backup --decrypt <file>   → writes <file>.sql next to it
//
// Format "PPB1": magic(4) ‖ scrypt salt(16) ‖ AES-256-GCM nonce(12) ‖ ciphertext+tag.
// Key = scrypt(passphrase, salt, N=2^17, r=8, p=1). Nothing here is sent anywhere.
import { execFileSync } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stdin, stdout } from "node:process";
import { gunzipSync, gzipSync } from "node:zlib";
import { parseJsonc } from "./jsonc.mjs";
import { backupName, parseBackupArgs } from "./lib/backup-args.mjs";

const root = new URL("..", import.meta.url).pathname;
const server = join(root, "apps/server");
const MAGIC = Buffer.from("PPB1");
const kdf = (pw, salt) => scryptSync(pw.normalize("NFKC"), salt, 32, { N: 1 << 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 });

async function askHidden(q) {
  stdout.write(q);
  stdin.setRawMode?.(true);
  stdin.resume();
  let s = "";
  for await (const chunk of stdin) {
    for (const ch of chunk.toString("utf8")) {
      if (ch === "\r" || ch === "\n") {
        stdin.setRawMode?.(false);
        stdin.pause();
        stdout.write("\n");
        return s;
      }
      if (ch === "\u0003") process.exit(130);
      s = ch === "\u007f" ? s.slice(0, -1) : s + ch;
    }
  }
  return s;
}

const args = parseBackupArgs(process.argv.slice(2));
if (args.mode === "decrypt") {
  const file = args.file;
  const buf = readFileSync(file);
  if (!buf.subarray(0, 4).equals(MAGIC)) throw new Error("not a PaoPass backup (PPB1)");
  const key = kdf(await askHidden("Backup passphrase: "), buf.subarray(4, 20));
  const d = createDecipheriv("aes-256-gcm", key, buf.subarray(20, 32), { authTagLength: 16 });
  d.setAuthTag(buf.subarray(buf.length - 16));
  const sql = gunzipSync(Buffer.concat([d.update(buf.subarray(32, buf.length - 16)), d.final()]));
  const out = `${file}.sql`;
  try {
    writeFileSync(out, sql, { mode: 0o600, flag: "wx" });
  } catch (e) {
    if (e?.code === "EEXIST") throw new Error(`${out} already exists; not overwriting it (move or delete it first)`, { cause: e });
    throw e;
  }
  console.log(`decrypted → ${out}`);
  console.log("restore: load it into a NEW, empty database (docs/security/backup-restore.md, procedure B), never over the live one.");
  process.exit(0);
}

const cfg = join(server, "wrangler.production.jsonc");
if (!existsSync(cfg)) throw new Error("apps/server/wrangler.production.jsonc not found (run the setup script first)");
const db = parseJsonc(readFileSync(cfg, "utf8")).d1_databases[0].database_name;
const pw = await askHidden("Choose a backup passphrase (min. 12 characters): ");
if (pw.length < 12) throw new Error("passphrase too short");
if ((await askHidden("Repeat it: ")) !== pw) throw new Error("passphrases don't match");

mkdirSync(join(root, "backups"), { recursive: true });
const tmp = join(root, "backups", `.export-${randomBytes(6).toString("hex")}.sql`);
process.umask(0o077); // the temporary plaintext export (and anything wrangler writes) is owner-only
for (const sig of ["SIGINT", "SIGTERM"])
  process.on(sig, () => {
    rmSync(tmp, { force: true });
    process.exit(130);
  });
try {
  execFileSync("npx", ["wrangler", "d1", "export", db, "--remote", "--output", tmp, "-c", cfg], { cwd: server, stdio: "inherit" });
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", kdf(pw, salt), nonce, { authTagLength: 16 });
  const ct = Buffer.concat([c.update(gzipSync(readFileSync(tmp))), c.final()]);
  const out = join(root, "backups", backupName());
  // wx: a backup never overwrites another one.
  writeFileSync(out, Buffer.concat([MAGIC, salt, nonce, ct, c.getAuthTag()]), { mode: 0o600, flag: "wx" });
  console.log(`backup → ${out}\nKeep the passphrase apart from the file. Test a restore: pnpm run backup --decrypt ${out}`);
} finally {
  rmSync(tmp, { force: true });
}
