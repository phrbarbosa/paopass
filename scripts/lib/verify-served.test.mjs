import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { compareServed, filesToCheck, servedPath } from "./verify-served.mjs";

const sha = (s) => createHash("sha256").update(s).digest("hex");

test("every listed file is compared, the hashed bundle included; _headers is not", async () => {
  const info = { files: { _headers: sha("h"), "index.html": sha("i"), "assets/index-x.js": sha("js") } };
  const list = filesToCheck(info);
  assert.deepEqual(list.map((f) => f.name).sort(), ["assets/index-x.js", "index.html"]);
  const served = { "index.html": sha("i"), "assets/index-x.js": sha("js + injected") };
  const r = await compareServed(list, async (n) => served[n] ?? null);
  assert.deepEqual(r, { checked: 2, differ: ["assets/index-x.js"], missing: [] });
});

test("index.html files are fetched as their folder", () => {
  assert.equal(servedPath("index.html"), "");
  assert.equal(servedPath("docs/index.html"), "docs/");
  assert.equal(servedPath("assets/app.js"), "assets/app.js");
});

test("a build-info.json without a file list is refused, never read as 'all match'", () => {
  assert.throws(() => filesToCheck({ assets: {} }), /no `files` list/);
  assert.throws(() => filesToCheck({ files: {} }), /no files/);
});

test("the CLI flags a tampered bundle served over HTTP", async () => {
  const dir = mkdtempSync(join(tmpdir(), "verify-served-"));
  mkdirSync(join(dir, "assets"));
  const good = { "index.html": "<html>", "assets/app.js": "console.log(1)" };
  for (const [n, c] of Object.entries(good)) writeFileSync(join(dir, n), c);
  writeFileSync(
    join(dir, "build-info.json"),
    JSON.stringify({ files: Object.fromEntries(Object.entries(good).map(([n, c]) => [n, sha(c)])) }),
  );
  // Like Workers static assets: /index.html redirects to /, which serves it.
  const served = { "/": "<html>", "/assets/app.js": "console.log(1);steal()" };
  const server = createServer((req, res) => {
    if (req.url === "/index.html") {
      res.statusCode = 307;
      res.setHeader("location", "/");
    } else if (!served[req.url]) res.statusCode = 404;
    res.end(req.url === "/index.html" ? undefined : served[req.url]);
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const cli = new URL("../verify-served.mjs", import.meta.url).pathname;
  const run = () =>
    new Promise((ok) => {
      const p = spawn(process.execPath, [cli, `http://127.0.0.1:${server.address().port}`, dir]);
      let out = "";
      p.stdout.on("data", (d) => (out += d));
      p.on("close", (code) => ok({ code, out }));
    });
  try {
    let r = await run();
    assert.equal(r.code, 1);
    assert.match(r.out, /DIFFERS {2}assets\/app\.js/);
    served["/assets/app.js"] = "console.log(1)";
    r = await run();
    assert.equal(r.code, 0);
    assert.match(r.out, /all 2 files match/);
  } finally {
    server.close();
  }
});
