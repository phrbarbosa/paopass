import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { isMozillaSigned, zipDir, zipEntries } from "./zip.mjs";

const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "paopass-zip-test-"));
after(() => rmSync(dir, { recursive: true, force: true }));

function tree(name, files) {
  const root = join(dir, name);
  for (const [p, body] of Object.entries(files)) {
    mkdirSync(join(root, p, ".."), { recursive: true });
    writeFileSync(join(root, p), body);
  }
  return root;
}

describe("zipDir (the Chrome zip people load unpacked, and the unsigned dry-run .xpi)", () => {
  const files = { "manifest.json": '{"name":"x"}', "chunks/b.js": "b()", "chunks/a.js": "a()", "icon.png": Buffer.from([0, 1, 2, 255]) };

  it("holds every file, sorted, with its exact bytes", () => {
    const entries = zipEntries(zipDir(tree("one", files)));
    assert.deepEqual(
      entries.map((e) => e.name),
      ["chunks/a.js", "chunks/b.js", "icon.png", "manifest.json"],
    );
    for (const e of entries) assert.deepEqual(e.data, Buffer.from(files[e.name]));
  });

  it("is byte-for-byte reproducible: same files, same zip, whatever the timestamps", () => {
    const a = tree("a", files);
    const b = tree("b", files);
    utimesSync(join(b, "manifest.json"), new Date(2001, 1, 1), new Date(2001, 1, 1));
    assert.deepEqual(zipDir(a), zipDir(b));
    assert.notDeepEqual(zipDir(a), zipDir(tree("c", { ...files, "chunks/a.js": "A()" })));
  });

  it("is a zip other tools read", (t) => {
    try {
      execFileSync("unzip", ["-v"], { stdio: "ignore" });
    } catch {
      return t.skip("unzip not installed");
    }
    writeFileSync(join(dir, "check.zip"), zipDir(tree("tool", files)));
    execFileSync("unzip", ["-t", "-qq", join(dir, "check.zip")]);
  });
});

describe("isMozillaSigned", () => {
  it("looks for Mozilla's signature files in META-INF", () => {
    assert.equal(isMozillaSigned(zipDir(tree("unsigned", { "manifest.json": "{}" }))), false);
    assert.equal(isMozillaSigned(zipDir(tree("cose", { "manifest.json": "{}", "META-INF/cose.sig": "s" }))), true);
    assert.equal(isMozillaSigned(zipDir(tree("pkcs7", { "manifest.json": "{}", "META-INF/mozilla.rsa": "s" }))), true);
    assert.equal(isMozillaSigned(Buffer.from("not a zip")), false);
  });
});
