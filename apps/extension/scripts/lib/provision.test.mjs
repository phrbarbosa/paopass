import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { bundleHasLiteral, compareVersions, provisionExtension, publish, updatesManifest } from "./provision.mjs";
import { zipDir, zipEntries } from "./zip.mjs";

const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "paopass-provision-test-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const sha = (b) => createHash("sha256").update(b).digest("hex");
const ID = "{2f1c7c3e-5c1e-4d0a-9e43-1b2c3d4e5f60}";
const ORIGIN = "https://pass.example.com";
// Made-up values in the format AMO uses; nothing here is a real credential.
const KEY = "user:12345:67";
const SECRET = "f".repeat(64);

function fakeZip(name, files) {
  const d = join(dir, "trees", name);
  for (const [p, body] of Object.entries(files)) {
    mkdirSync(join(d, p, ".."), { recursive: true });
    writeFileSync(join(d, p), body);
  }
  return zipDir(d);
}
const signedXpi = (v) => fakeZip(`signed-${v}`, { "manifest.json": `{"version":"${v}"}`, "META-INF/cose.sig": "sig" });
const unsignedXpi = (v) => fakeZip(`unsigned-${v}`, { "manifest.json": `{"version":"${v}"}` });

describe("compareVersions", () => {
  it("compares numerically, part by part", () => {
    assert.ok(compareVersions("0.2.0.10", "0.2.0.9") > 0);
    assert.ok(compareVersions("0.3.0.1", "0.2.0.9") > 0);
    assert.equal(compareVersions("0.2.0.1", "0.2.0.1"), 0);
  });
});

describe("updatesManifest (Firefox's update manifest format)", () => {
  it("lists each signed package with an https link and its sha256", () => {
    assert.deepEqual(
      updatesManifest({
        geckoId: ID,
        origin: ORIGIN,
        xpis: [
          { version: "0.2.0.2", name: "paopass-0.2.0.2.xpi", sha256: "b".repeat(64) },
          { version: "0.2.0.1", name: "paopass-0.2.0.1.xpi", sha256: "a".repeat(64) },
        ],
      }),
      {
        addons: {
          [ID]: {
            updates: [
              { version: "0.2.0.1", update_link: `${ORIGIN}/ext/paopass-0.2.0.1.xpi`, update_hash: `sha256:${"a".repeat(64)}` },
              { version: "0.2.0.2", update_link: `${ORIGIN}/ext/paopass-0.2.0.2.xpi`, update_hash: `sha256:${"b".repeat(64)}` },
            ],
          },
        },
      },
    );
  });
});

describe("publish (the folder the web build copies to /ext/)", () => {
  const common = { origin: ORIGIN, geckoId: ID, commit: "c".repeat(40), dirty: false, builtAt: "2026-11-29T00:00:00.000Z" };

  it("writes the packages, updates.json and index.json, and keeps only the latest N .xpi", () => {
    const out = join(dir, "out-keep");
    for (const n of [1, 2, 3, 4])
      publish({
        ...common,
        outDir: out,
        version: `0.2.0.${n}`,
        xpi: signedXpi(`0.2.0.${n}`),
        chromeZip: Buffer.from(`chrome ${n}`),
        keep: 3,
      });
    assert.deepEqual(readdirSync(out).sort(), [
      "firefox",
      "index.json",
      "paopass-0.2.0.2.xpi",
      "paopass-0.2.0.3.xpi",
      "paopass-0.2.0.4-chrome.zip",
      "paopass-0.2.0.4.xpi",
    ]);
    const updates = JSON.parse(readFileSync(join(out, "firefox/updates.json"), "utf8"));
    assert.deepEqual(
      updates.addons[ID].updates.map((u) => u.version),
      ["0.2.0.2", "0.2.0.3", "0.2.0.4"],
    );
    for (const u of updates.addons[ID].updates)
      assert.equal(u.update_hash, `sha256:${sha(readFileSync(join(out, new URL(u.update_link).pathname.slice("/ext/".length))))}`);
    const index = JSON.parse(readFileSync(join(out, "index.json"), "utf8"));
    assert.deepEqual(index, {
      version: "0.2.0.4",
      commit: common.commit,
      dirty: false,
      builtAt: common.builtAt,
      server: ORIGIN,
      geckoId: ID,
      files: [
        {
          browser: "firefox",
          name: "paopass-0.2.0.4.xpi",
          sha256: sha(signedXpi("0.2.0.4")),
          size: signedXpi("0.2.0.4").length,
          signed: true,
        },
        { browser: "chrome", name: "paopass-0.2.0.4-chrome.zip", sha256: sha(Buffer.from("chrome 4")), size: 8 },
      ],
    });
  });

  it("never offers Firefox an unsigned package (a --no-sign dry run)", () => {
    const out = join(dir, "out-unsigned");
    publish({ ...common, outDir: out, version: "0.2.0.1", xpi: signedXpi("0.2.0.1"), chromeZip: Buffer.from("c1") });
    const r = publish({ ...common, outDir: out, version: "0.2.0.2", xpi: unsignedXpi("0.2.0.2"), chromeZip: Buffer.from("c2") });
    assert.deepEqual(
      r.updates.addons[ID].updates.map((u) => u.version),
      ["0.2.0.1"],
    );
    assert.equal(r.index.files[0].signed, false);
  });

  it("refuses to publish a version below one already there (Firefox would never take it)", () => {
    const out = join(dir, "out-lower");
    publish({ ...common, outDir: out, version: "0.3.0.5", xpi: signedXpi("0.3.0.5"), chromeZip: Buffer.from("c") });
    assert.throws(
      () => publish({ ...common, outDir: out, version: "0.2.0.6", xpi: signedXpi("0.2.0.6"), chromeZip: Buffer.from("c") }),
      /lower than 0\.3\.0\.5/,
    );
  });
});

describe("provisionExtension (builds and AMO mocked)", () => {
  function setup(name) {
    const repo = join(dir, name);
    const root = join(repo, "apps/extension");
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, "package.json"), JSON.stringify({ version: "0.2.0" }));
    mkdirSync(join(repo, "apps/server"), { recursive: true });
    writeFileSync(
      join(repo, "apps/server/wrangler.production.jsonc"),
      `{\n  // written by the setup script\n  "vars": { "INSTANCE_ORIGIN": "${ORIGIN}" },\n}\n`,
    );
    const calls = [];
    const exec = (cmd, args, o = {}) => {
      calls.push({ cmd, args, env: o.env ?? {} });
      if (cmd === "git") return Buffer.from(args[0] === "rev-parse" ? "c".repeat(40) : args[0] === "log" ? "1796000000" : "");
      if (args.includes("wxt")) {
        // What wxt.config.ts does with the variables provision passes.
        const firefox = args.includes("firefox");
        const d = join(root, ".output", firefox ? "firefox-mv3" : "chrome-mv3");
        mkdirSync(d, { recursive: true });
        const e = o.env;
        const manifest = {
          version: e.PAOPASS_EXT_VERSION,
          ...(firefox ? { browser_specific_settings: { gecko: { id: e.PAOPASS_GECKO_ID, update_url: e.PAOPASS_GECKO_UPDATE_URL } } } : {}),
        };
        writeFileSync(join(d, "manifest.json"), JSON.stringify(manifest));
        writeFileSync(join(d, "background.js"), `const s=${JSON.stringify(e.PAOPASS_SERVER)};`);
        return null;
      }
      if (args.includes("web-ext")) {
        const out = args[args.indexOf("--artifacts-dir") + 1];
        mkdirSync(out, { recursive: true });
        writeFileSync(join(out, "built.xpi"), signedXpi("signed-by-amo"));
        return null;
      }
      throw new Error(`unexpected ${cmd} ${args.join(" ")}`);
    };
    const env = { PATH: "/usr/bin", PAOPASS_GECKO_ID: ID, WEB_EXT_API_KEY: KEY, WEB_EXT_API_SECRET: SECRET, WXT_CLIP_CLEAR_MS: "3000" };
    return { repo, root, calls, exec, env, out: join(repo, "apps/web/ext") };
  }

  it("builds both browsers for the instance in wrangler.production.jsonc, signs unlisted and counts the build", async () => {
    const s = setup("signed");
    const r = await provisionExtension({ root: s.root, repo: s.repo, args: [], env: s.env, exec: s.exec, log: () => {} });
    assert.equal(r.index.version, "0.2.0.1");
    assert.equal(readFileSync(join(s.root, ".sign-counter"), "utf8").trim(), "1");
    const builds = s.calls.filter((c) => c.args.includes("wxt"));
    assert.equal(builds.length, 2);
    for (const b of builds) {
      assert.equal(b.env.PAOPASS_SERVER, ORIGIN);
      assert.equal(b.env.PAOPASS_GECKO_UPDATE_URL, `${ORIGIN}/ext/firefox/updates.json`);
      assert.equal(b.env.SOURCE_DATE_EPOCH, "1796000000");
      // Neither the test clipboard timer nor the AMO credentials reach a build.
      assert.equal(b.env.WXT_CLIP_CLEAR_MS, undefined);
      assert.equal(b.env.WEB_EXT_API_SECRET, undefined);
    }
    const sign = s.calls.filter((c) => c.args.includes("web-ext"));
    assert.equal(sign.length, 1);
    assert.ok(!sign[0].args.join(" ").includes(SECRET));
    assert.equal(sign[0].env.WEB_EXT_API_SECRET, SECRET);
    // The Chrome zip is the build folder, zipped reproducibly.
    const zip = readFileSync(join(s.out, "paopass-0.2.0.1-chrome.zip"));
    assert.deepEqual(zip, zipDir(join(s.root, ".output/chrome-mv3")));
    assert.deepEqual(
      zipEntries(zip).map((e) => e.name),
      ["background.js", "manifest.json"],
    );
    assert.equal(JSON.parse(readFileSync(join(s.out, "firefox/updates.json"), "utf8")).addons[ID].updates.length, 1);
    for (const f of readdirSync(s.out, { recursive: true }))
      if (f.endsWith(".json")) assert.doesNotMatch(readFileSync(join(s.out, f), "utf8"), new RegExp(SECRET));
  });

  it("--no-sign: an unsigned dry run that leaves the sign counter alone and contacts nobody", async () => {
    const s = setup("dry");
    const env = { ...s.env };
    delete env.WEB_EXT_API_KEY;
    delete env.WEB_EXT_API_SECRET;
    const r = await provisionExtension({
      root: s.root,
      repo: s.repo,
      args: ["--no-sign", "--server", "https://other.example.org/"],
      env,
      exec: s.exec,
      log: () => {},
    });
    assert.equal(r.index.server, "https://other.example.org");
    assert.equal(r.index.files[0].signed, false);
    assert.equal(existsSync(join(s.root, ".sign-counter")), false);
    assert.equal(s.calls.filter((c) => c.args.includes("web-ext")).length, 0);
  });

  it("refuses a server that isn't https and a missing instance config", async () => {
    const s = setup("bad");
    await assert.rejects(
      provisionExtension({
        root: s.root,
        repo: s.repo,
        args: ["--no-sign", "--server", "http://pass.example.com"],
        env: s.env,
        exec: s.exec,
        log: () => {},
      }),
      /https/,
    );
    rmSync(join(s.repo, "apps/server/wrangler.production.jsonc"));
    await assert.rejects(
      provisionExtension({ root: s.root, repo: s.repo, args: ["--no-sign"], env: s.env, exec: s.exec, log: () => {} }),
      /--server/,
    );
  });
});

it("the baked server is found whatever quote the minifier chose", () => {
  const o = "https://vault.example.com";
  for (const code of [`x="${o}"`, `x='${o}'`, "x=`" + o + "`"]) assert.equal(bundleHasLiteral(code, o), true, code);
  assert.equal(bundleHasLiteral(`x="${o}.evil"`, o), false);
});
