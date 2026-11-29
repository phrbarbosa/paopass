import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseSecretNames, secretsPlan, workerNotFound } from "./secrets-plan.mjs";

const ok = (names) => ({
  status: 0,
  stdout: JSON.stringify(
    names.map((name) => ({ name, type: "secret_text" })),
    null,
    "  ",
  ),
  stderr: "",
});
const notFound = {
  status: 1,
  stdout: "",
  stderr:
    '\u001b[31m✘ \u001b[41;31m[\u001b[41;97mERROR\u001b[41;31m]\u001b[0m Worker "paopass" not found.\n\nIf this is a new Worker, run `wrangler deploy` first to create it.\n',
};
const ctx = { workerName: "paopass", hadProdConfig: false };

describe("parseSecretNames", () => {
  it("reads the names from `wrangler secret list --format json`", () => {
    assert.deepEqual(parseSecretNames(ok(["OPAQUE_SERVER_SETUP", "TOKEN_KEY"]).stdout), ["OPAQUE_SERVER_SETUP", "TOKEN_KEY"]);
    assert.deepEqual(parseSecretNames("[]"), []);
  });
  it("returns null for anything that is not a list of named secrets", () => {
    for (const s of ["", "Secret Name: OPAQUE_SERVER_SETUP", "{}", "[1]", '[{"type":"secret_text"}]', "null", "[", "OPAQUE_SERVER_SETUP"])
      assert.equal(parseSecretNames(s), null, s);
  });
});

describe("workerNotFound", () => {
  it("recognises wrangler's message for this Worker only", () => {
    assert.equal(workerNotFound(notFound.stderr, "paopass"), true);
    assert.equal(workerNotFound(notFound.stderr, "other"), false);
    assert.equal(workerNotFound('Worker "paopass" (env: production) not found.', "paopass"), true);
    assert.equal(workerNotFound("Authentication error [code: 10000]", "paopass"), false);
    assert.equal(workerNotFound('Worker "pao.pass" not found.', "paoXpass"), false);
  });
});

describe("secretsPlan", () => {
  it("keeps the secrets when OPAQUE_SERVER_SETUP is listed", () => {
    assert.equal(secretsPlan(ok(["TOKEN_KEY", "OPAQUE_SERVER_SETUP"]), ctx).action, "keep");
    assert.equal(secretsPlan(ok(["OPAQUE_SERVER_SETUP"]), { ...ctx, hadProdConfig: true }).action, "keep");
  });

  it("generates only on a first deploy: the Worker provably doesn't exist and no earlier config", () => {
    assert.equal(secretsPlan(notFound, ctx).action, "generate");
  });

  it("asks for confirmation when the Worker doesn't exist but setup ran here before", () => {
    assert.equal(secretsPlan(notFound, { ...ctx, hadProdConfig: true }).action, "confirm");
  });

  it("asks for confirmation when the Worker exists without OPAQUE_SERVER_SETUP", () => {
    assert.equal(secretsPlan(ok([]), ctx).action, "confirm");
    assert.equal(secretsPlan(ok(["TOKEN_KEY", "TURNSTILE_SECRET"]), { ...ctx, hadProdConfig: true }).action, "confirm");
  });

  it("fails closed on a failed listing (network, auth, rate limit, unknown error)", () => {
    for (const l of [
      { status: 1, stdout: "", stderr: "fetch failed" },
      { status: 1, stdout: "", stderr: "Authentication error [code: 10000]" },
      { status: null, stdout: "", stderr: "" },
      { status: 1, stdout: "", stderr: 'Worker "someone-else" not found.' },
    ]) {
      assert.equal(secretsPlan(l, ctx).action, "fatal", l.stderr);
      assert.equal(secretsPlan(l, { ...ctx, hadProdConfig: true }).action, "fatal", l.stderr);
    }
  });

  it("fails closed on an unparseable listing, even with exit status 0", () => {
    for (const stdout of ["", "Secret Name: OPAQUE_SERVER_SETUP\n", "{}", "garbage"])
      assert.equal(secretsPlan({ status: 0, stdout, stderr: "" }, ctx).action, "fatal", stdout);
  });

  it("never matches the name inside another secret's name", () => {
    assert.equal(secretsPlan(ok(["OLD_OPAQUE_SERVER_SETUP"]), ctx).action, "confirm");
  });

  it("always explains itself", () => {
    for (const l of [ok(["OPAQUE_SERVER_SETUP"]), ok([]), notFound, { status: 1, stdout: "", stderr: "x" }])
      assert.ok(secretsPlan(l, ctx).reason.length > 10);
  });
});
