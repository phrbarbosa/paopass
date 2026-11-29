import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { backupName, parseBackupArgs } from "./backup-args.mjs";

const script = new URL("../backup.mjs", import.meta.url).pathname;
const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "paopass-backup-test-"));
after(() => rmSync(dir, { recursive: true, force: true }));

describe("parseBackupArgs", () => {
  it("creates a backup without arguments", () => {
    assert.deepEqual(parseBackupArgs([]), { mode: "create" });
    assert.deepEqual(parseBackupArgs(["--"]), { mode: "create" });
  });
  it("decrypts with --decrypt <file>, with or without the `--` pnpm 11 passes through", () => {
    assert.deepEqual(parseBackupArgs(["--decrypt", "f.ppb"]), { mode: "decrypt", file: "f.ppb" });
    assert.deepEqual(parseBackupArgs(["--", "--decrypt", "f.ppb"]), { mode: "decrypt", file: "f.ppb" });
  });
  it("refuses unknown arguments and a missing file instead of falling back to creating a backup", () => {
    assert.throws(() => parseBackupArgs(["--decrypt"]), /--decrypt needs/);
    assert.throws(() => parseBackupArgs(["--decrypt", "--"]), /--decrypt needs/);
    assert.throws(() => parseBackupArgs(["--decrpyt", "f"]), /unknown argument/);
    assert.throws(() => parseBackupArgs(["f.ppb"]), /unknown argument/);
  });
});

describe("backupName", () => {
  it("is timestamped to the second, so two backups never share a name", () => {
    assert.equal(backupName(new Date("2026-11-29T21:05:09.123Z")), "paopass-2026-11-29T21-05-09Z.sql.ppb");
  });
});

describe("backup.mjs", () => {
  it("takes the decrypt path when run as `pnpm run backup -- --decrypt <file>`", () => {
    const bad = join(dir, "bad.ppb");
    writeFileSync(bad, "garbage");
    const r = spawnSync(process.execPath, [script, "--", "--decrypt", bad], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /not a PaoPass backup/);
    assert.doesNotMatch(r.stderr, /wrangler\.production\.jsonc/);
  });
});
