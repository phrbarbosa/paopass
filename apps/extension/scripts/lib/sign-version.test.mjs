import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { nextSignVersion, recordSigned, signedVersion } from "./sign-version.mjs";

const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "paopass-signver-test-"));
after(() => rmSync(dir, { recursive: true, force: true }));

describe("signedVersion", () => {
  it("adds a fourth numeric part to the package version (Firefox accepts up to four)", () => {
    assert.equal(signedVersion("0.2.0", 1), "0.2.0.1");
    assert.equal(signedVersion("1.10.3", 42), "1.10.3.42");
  });
  it("refuses versions Firefox or this scheme can't use", () => {
    for (const v of ["0.2.0-beta.1", "1.2.3.4", "1.2", "01.2.3", "v1.2.3", ""]) assert.throws(() => signedVersion(v, 1), /version/, v);
    for (const n of [0, -1, 1.5, 1e10]) assert.throws(() => signedVersion("0.2.0", n), /counter/, String(n));
  });
});

describe("sign counter (gitignored, next to .gecko-id)", () => {
  it("starts at 1 without a file and writes nothing until a sign succeeds", () => {
    const file = join(dir, "fresh", ".sign-counter");
    assert.deepEqual(nextSignVersion({ file, pkgVersion: "0.2.0" }), { version: "0.2.0.1", n: 1 });
    assert.deepEqual(nextSignVersion({ file, pkgVersion: "0.2.0" }), { version: "0.2.0.1", n: 1 });
    assert.throws(() => readFileSync(file));
  });
  it("counts up per successful sign, across package version bumps", () => {
    const file = join(dir, "count", ".sign-counter");
    recordSigned(file, 1);
    assert.equal(readFileSync(file, "utf8").trim(), "1");
    assert.deepEqual(nextSignVersion({ file, pkgVersion: "0.2.0" }), { version: "0.2.0.2", n: 2 });
    recordSigned(file, 2);
    assert.deepEqual(nextSignVersion({ file, pkgVersion: "0.3.0" }), { version: "0.3.0.3", n: 3 });
  });
  it("refuses a damaged counter instead of reusing a version", () => {
    const file = join(dir, "bad-counter");
    writeFileSync(file, "seven\n");
    assert.throws(() => nextSignVersion({ file, pkgVersion: "0.2.0" }), /counter/);
  });
});
