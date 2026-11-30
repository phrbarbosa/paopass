// Offline decryptor (scripts/decrypt-export.mjs) against frozen exports written by PaoPass:
// fixtures/export-v1-files.ppx (with attachment files) and the PPX1 golden vector of
// packages/core/test/fixtures/v1-golden.json. Run: node --test scripts/test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { aad, decryptPpx, parseHeader } from "../decrypt-export.mjs";

const here = new URL(".", import.meta.url).pathname;
const script = join(here, "../decrypt-export.mjs");
const fixture = readFileSync(join(here, "fixtures/export-v1-files.ppx"));
// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_password
const PASSWORD = "ﬁxture export password";
const sha = (b) => createHash("sha256").update(b).digest("hex");
const pdf = Uint8Array.from({ length: 70_000 }, (_, i) => (i * 13 + 5) & 0xff);
const txt = "synthetic recovery codes\n1111-2222\n";
const tmp = () => mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "ppx-test-"));
const run = (args, input) =>
  spawnSync(process.execPath, [script, ...args], { input, encoding: "utf8", env: { ...process.env, INIT_CWD: "" } });

test("header and AAD follow crypto-spec §6 / §2.1", () => {
  const h = parseHeader(fixture);
  assert.deepEqual({ memKiB: h.memKiB, t: h.t, p: h.p }, { memKiB: 65536, t: 3, p: 4 });
  assert.equal(h.salt.length, 16);
  assert.equal(h.box[0], 0x01);
  assert.equal(aad("export").toString("hex"), Buffer.from("paopass/v1\x00\x00\x00\x06export", "latin1").toString("hex"));
});

test("decrypts the frozen export with files; the password is NFKC-normalised", async () => {
  for (const pw of [PASSWORD, "fixture export password"]) {
    const data = await decryptPpx(fixture, pw);
    assert.equal(data.format, "paopass-export");
    assert.deepEqual(
      data.vaults.map((v) => [v.name, v.items.map((i) => i.title)]),
      [
        ["Personal", ["Example login"]],
        ["Família", ["Notes/with slash"]],
      ],
    );
    assert.equal(data.vaults[0].items[0].password, "fixture-password");
    assert.equal(data.vaults[1].items[0].trashed, true);
    assert.equal(sha(Buffer.from(data.files[0].data, "base64")), sha(pdf));
    assert.equal(Buffer.from(data.files[1].data, "base64").toString(), txt);
  }
});

test("decrypts the PPX1 golden vector written by the v1 code", async () => {
  const g = JSON.parse(readFileSync(join(here, "../../packages/core/test/fixtures/v1-golden.json"), "utf8"));
  const ppx = Buffer.from(g.export.ppx, "base64url");
  assert.deepEqual(await decryptPpx(ppx, g.export.password), g.export.json);
});

test("refuses a wrong password, a modified byte and hostile KDF parameters", async () => {
  await assert.rejects(decryptPpx(fixture, "wrong password"), /wrong password/);
  const flipped = Buffer.from(fixture);
  flipped[flipped.length - 20] ^= 1;
  await assert.rejects(decryptPpx(flipped, PASSWORD), /wrong password, or the file was modified/);
  const salted = Buffer.from(fixture);
  salted[5] ^= 1; // salt is authenticated through the key
  await assert.rejects(decryptPpx(salted, PASSWORD));
  const huge = Buffer.from(fixture);
  huge.writeUInt32BE(0xffffffff, 20);
  await assert.rejects(decryptPpx(huge, PASSWORD), /unsupported export parameters/);
  await assert.rejects(decryptPpx(Buffer.from("PPX2" + "x".repeat(80)), PASSWORD), /not a PaoPass encrypted export/);
});

test("CLI: piped password, JSON written 0600, never overwrites, extracts files safely", () => {
  const dir = tmp();
  const out = join(dir, "export.json");
  const r = run([join(here, "fixtures/export-v1-files.ppx"), "--out", out, "--files", join(dir, "files")], PASSWORD + "\n");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(statSync(out).mode & 0o777, 0o600);
  assert.equal(JSON.parse(readFileSync(out, "utf8")).files.length, 2);
  assert.match(r.stderr, /extracted 2 attachment file\(s\)/);
  const scan = join(dir, "files", "Personal", "Example login", "scan.pdf");
  assert.equal(sha(readFileSync(scan)), sha(pdf));
  assert.equal(statSync(scan).mode & 0o777, 0o600);
  // "/" in an item title never becomes a directory
  assert.deepEqual(readdirSync(join(dir, "files", "Família")), ["Notes_with slash"]);
  assert.equal(readFileSync(join(dir, "files", "Família", "Notes_with slash", "codes.txt"), "utf8"), txt);

  const again = run([join(here, "fixtures/export-v1-files.ppx"), "--out", out], PASSWORD + "\n");
  assert.equal(again.status, 1);
  assert.match(again.stderr, /already exists; not overwriting/);

  const wrong = run([join(here, "fixtures/export-v1-files.ppx"), "--out", join(dir, "w.json")], "nope\n");
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /could not decrypt/);
});

test("CLI: extracts files from a plaintext JSON export too, and refuses a non-empty folder", () => {
  const dir = tmp();
  const json = join(dir, "plain.json");
  writeFileSync(
    json,
    JSON.stringify({
      format: "paopass-export",
      version: 1,
      exportedAt: 0,
      vaults: [],
      files: [{ attachmentId: "x", name: "../../evil", size: 1, data: "QQ==" }],
    }),
  );
  const r = run([json, "--files", join(dir, "f")], "");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readdirSync(join(dir, "f", "_unlinked", "x")), ["_.._evil"]);
  const again = run([json, "--files", join(dir, "f")], "");
  assert.match(again.stderr, /is not empty/);
});

test("CLI: a file more than one item claims goes to _ambiguous/<attachmentId>/, never into either item's folder", () => {
  // An export made before files were bound to one item, where another vault's member planted the
  // victim's attachment id in an item of their own (crypto-spec §6.2).
  const id = "11111111-2222-4333-8444-555555555555";
  const ref = (name) => ({ id, name, size: 3, mime: "x/y", key: "k", chunks: 0 });
  const data = {
    format: "paopass-export",
    version: 1,
    exportedAt: 1,
    vaults: [
      { name: "Alpha", items: [{ type: "note", title: "decoy", attachments: [ref("decoy")] }] },
      // the same id twice in one item is one claim
      { name: "Family", items: [{ type: "note", title: "House deed", attachments: [ref("deed.pdf"), ref("deed.pdf")] }] },
      { name: "Zz hostile", unverified: true, items: [{ type: "note", title: "decoy 2", attachments: [ref("decoy")] }] },
      {
        name: "Mine",
        items: [{ type: "note", title: "Solo", attachments: [{ ...ref("solo.txt"), id: "22222222-2222-4333-8444-555555555555" }] }],
      },
    ],
    files: [
      { attachmentId: id, name: "deed.pdf", mime: "x/y", size: 3, data: Buffer.from("abc").toString("base64") },
      { attachmentId: "22222222-2222-4333-8444-555555555555", name: "solo.txt", mime: "x/y", size: 2, data: "aGk=" },
    ],
  };
  const dir = tmp();
  const json = join(dir, "plain.json");
  writeFileSync(json, JSON.stringify(data));
  const r = run([json, "--files", join(dir, "f")], "");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readdirSync(join(dir, "f")).sort(), ["Mine", "_ambiguous"]);
  assert.equal(readFileSync(join(dir, "f", "_ambiguous", id, "deed.pdf"), "utf8"), "abc");
  assert.equal(readFileSync(join(dir, "f", "Mine", "Solo", "solo.txt"), "utf8"), "hi");
  assert.match(r.stderr, /extracted 2 attachment file\(s\)/);
  assert.match(r.stderr, /1 file\(s\) are claimed by more than one item, .*_ambiguous\/<attachmentId>\//);
});
