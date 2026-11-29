import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { DEFAULT_GECKO_ID, isGeckoId, operatorGeckoId } from "./gecko-id.mjs";

const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "paopass-gecko-test-"));
after(() => rmSync(dir, { recursive: true, force: true }));

describe("isGeckoId", () => {
  it("accepts the two forms AMO accepts: {GUID} and name@domain", () => {
    for (const id of ["{2f1c7c3e-5c1e-4d0a-9e43-1b2c3d4e5f60}", "paopass@paopass.dev", "vault@family.example"])
      assert.equal(isGeckoId(id), true, id);
    for (const id of ["", "2f1c7c3e-5c1e-4d0a-9e43-1b2c3d4e5f60", "{not-a-guid}", "paopass", "a b@c.d", "@paopass.dev"])
      assert.equal(isGeckoId(id), false, id);
  });
});

describe("operatorGeckoId", () => {
  it("generates a {GUID} once, stores it (gitignored file) and reuses it", () => {
    const file = join(dir, "first", ".gecko-id");
    const a = operatorGeckoId({ file, env: {} });
    assert.match(a.id, /^\{[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\}$/);
    assert.equal(a.created, true);
    assert.notEqual(a.id, DEFAULT_GECKO_ID);
    assert.equal(readFileSync(file, "utf8").trim(), a.id);
    assert.equal(statSync(file).mode & 0o022, 0);
    const b = operatorGeckoId({ file, env: {} });
    assert.deepEqual(b, { id: a.id, created: false, source: file });
  });

  it("PAOPASS_GECKO_ID wins over the file and writes nothing", () => {
    const file = join(dir, "env", ".gecko-id");
    const r = operatorGeckoId({ file, env: { PAOPASS_GECKO_ID: "vault@family.example" } });
    assert.deepEqual(r, { id: "vault@family.example", created: false, source: "PAOPASS_GECKO_ID" });
    assert.throws(() => statSync(file));
  });

  it("refuses the reserved official ID and malformed IDs", () => {
    assert.throws(() => operatorGeckoId({ file: join(dir, "x"), env: { PAOPASS_GECKO_ID: DEFAULT_GECKO_ID } }), /reserved/);
    assert.throws(() => operatorGeckoId({ file: join(dir, "x"), env: { PAOPASS_GECKO_ID: "nope" } }), /add-on ID/);
    const bad = join(dir, "bad-id");
    writeFileSync(bad, "garbage\n");
    assert.throws(() => operatorGeckoId({ file: bad, env: {} }), /add-on ID/);
  });
});
