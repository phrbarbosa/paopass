import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { loadAmoCredentials, signUnlisted } from "./amo.mjs";

const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "paopass-amo-test-"));
after(() => rmSync(dir, { recursive: true, force: true }));
// Made-up values in the format AMO uses; nothing here is a real credential.
const KEY = "user:12345:67";
const SECRET = "0".repeat(64);

function credFile(name, body, mode = 0o600) {
  const f = join(dir, name);
  writeFileSync(f, body, { mode });
  return f;
}

describe("loadAmoCredentials (~/.amo-credentials, never the command line)", () => {
  it("reads both values from a file only the user can read", () => {
    const file = credFile("ok", `WEB_EXT_API_KEY=${KEY}\nWEB_EXT_API_SECRET="${SECRET}"\n`);
    assert.deepEqual(loadAmoCredentials({ file, env: {} }), { WEB_EXT_API_KEY: KEY, WEB_EXT_API_SECRET: SECRET });
  });
  it("takes them from the environment when both are set", () => {
    const env = { WEB_EXT_API_KEY: KEY, WEB_EXT_API_SECRET: SECRET };
    assert.deepEqual(loadAmoCredentials({ file: join(dir, "missing"), env }), env);
  });
  it(
    "refuses a missing file, a file others can read, an incomplete file and a malformed key",
    { skip: process.platform === "win32" },
    () => {
      assert.throws(() => loadAmoCredentials({ file: join(dir, "missing"), env: {} }), /no credentials/);
      assert.throws(
        () => loadAmoCredentials({ file: credFile("open", `WEB_EXT_API_KEY=${KEY}\nWEB_EXT_API_SECRET=${SECRET}\n`, 0o644), env: {} }),
        /chmod 600/,
      );
      assert.throws(() => loadAmoCredentials({ file: credFile("half", `WEB_EXT_API_KEY=${KEY}\n`), env: {} }), /must define/);
      assert.throws(
        () => loadAmoCredentials({ file: credFile("bad", `WEB_EXT_API_KEY=12345\nWEB_EXT_API_SECRET=${SECRET}\n`), env: {} }),
        /user:12345:67/,
      );
    },
  );
  it("never puts the secret in an error message", () => {
    try {
      loadAmoCredentials({ file: credFile("bad2", `WEB_EXT_API_KEY=nope\nWEB_EXT_API_SECRET=${SECRET}\n`), env: {} });
      assert.fail("should throw");
    } catch (e) {
      assert.doesNotMatch(String(e.message), new RegExp(SECRET));
    }
  });
});

describe("signUnlisted (web-ext sign --channel unlisted, mocked)", () => {
  it("passes the credentials only through web-ext's environment and returns the new .xpi", () => {
    const out = join(dir, "signed");
    const calls = [];
    const exec = (cmd, args, o) => {
      calls.push({ cmd, args, env: o.env });
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, "paopass-0.2.0.1.xpi"), "signed");
    };
    const xpi = signUnlisted({
      root: dir,
      sourceDir: join(dir, "src"),
      artifactsDir: out,
      credentials: { WEB_EXT_API_KEY: KEY, WEB_EXT_API_SECRET: SECRET },
      env: { PATH: "/usr/bin" },
      exec,
    });
    assert.equal(xpi, join(out, "paopass-0.2.0.1.xpi"));
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].args.slice(0, 5), ["exec", "web-ext", "sign", "--channel", "unlisted"]);
    // nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_secret -- SECRET is a made-up test value
    assert.ok(!calls[0].args.join(" ").includes(SECRET), "the API key must not be on the command line");
    assert.equal(calls[0].env.WEB_EXT_API_SECRET, SECRET);
    assert.equal(calls[0].env.PATH, "/usr/bin");
  });
  it("tells a refused upload (count nothing) from a sign that left no .xpi (Mozilla has the version)", () => {
    const o = {
      root: dir,
      sourceDir: join(dir, "src"),
      artifactsDir: join(dir, "empty"),
      credentials: { WEB_EXT_API_KEY: KEY, WEB_EXT_API_SECRET: SECRET },
      env: {},
    };
    assert.throws(
      () =>
        signUnlisted({
          ...o,
          exec: () => {
            throw new Error("exit 1");
          },
        }),
      (e) => e.signed === false,
    );
    assert.throws(
      () => signUnlisted({ ...o, exec: () => {} }),
      (e) => e.signed === true && /no \.xpi/.test(e.message),
    );
  });
});
