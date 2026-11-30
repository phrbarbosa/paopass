import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { newSetupToken, removeSetupToken, saveSetupToken, setupTokenPath } from "./setup-token.mjs";

const home = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "paopass-token-test-"));
after(() => rmSync(home, { recursive: true, force: true }));

describe("setup token", () => {
  it("is 24 base64url characters and fresh every time", () => {
    const a = newSetupToken();
    assert.match(a, /^[A-Za-z0-9_-]{24}$/);
    assert.notEqual(a, newSetupToken());
  });

  it("is saved to ~/paopass-setup-token-<host>.txt, readable only by the owner", () => {
    const token = newSetupToken();
    const path = saveSetupToken("pass.example.com", token, home);
    assert.equal(path, join(home, "paopass-setup-token-pass.example.com.txt"));
    const text = readFileSync(path, "utf8");
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.ok(text.split("\n").includes(token));
    assert.match(text, /^PaoPass setup token for https:\/\/pass\.example\.com \(/);
    assert.match(text, /run bootstrap --done/);
  });

  it("replaces an older file, and never writes through a symlink", () => {
    const victim = join(home, "victim.txt");
    writeFileSync(victim, "keep me");
    const path = setupTokenPath("link.example.com", home);
    symlinkSync(victim, path);
    saveSetupToken("link.example.com", "tokentokentokentokentoke", home);
    assert.equal(readFileSync(victim, "utf8"), "keep me");
    assert.ok(readFileSync(path, "utf8").includes("tokentokentokentokentoke"));
  });

  it("is removed after sign-up", () => {
    saveSetupToken("gone.example.com", newSetupToken(), home);
    assert.equal(removeSetupToken("gone.example.com", home), true);
    assert.equal(existsSync(setupTokenPath("gone.example.com", home)), false);
    assert.equal(removeSetupToken("gone.example.com", home), false);
  });
});
