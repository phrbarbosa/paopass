import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseSecretNames, secretsPlan, workerNotFound } from "./secrets-plan.mjs";

/** The action secretsPlan decides. */
const decide = (listing, context) => secretsPlan(listing, context).action;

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
    assert.equal(decide(ok(["TOKEN_KEY", "OPAQUE_SERVER_SETUP"]), ctx), "keep");
    assert.equal(decide(ok(["OPAQUE_SERVER_SETUP"]), { ...ctx, hadProdConfig: true }), "keep");
  });

  it("generates only on a first deploy: the Worker provably doesn't exist and no earlier config", () => {
    assert.equal(decide(notFound, ctx), "generate");
  });

  it("asks for confirmation when the Worker doesn't exist but setup ran here before", () => {
    assert.equal(decide(notFound, { ...ctx, hadProdConfig: true }), "confirm");
  });

  it("asks for confirmation when the Worker exists without OPAQUE_SERVER_SETUP", () => {
    assert.equal(decide(ok([]), ctx), "confirm");
    // nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_secret -- secret names, not values
    assert.equal(decide(ok(["TOKEN_KEY", "TURNSTILE_SECRET"]), { ...ctx, hadProdConfig: true }), "confirm");
  });

  it("fails closed on a failed listing (network, auth, rate limit, unknown error)", () => {
    for (const l of [
      { status: 1, stdout: "", stderr: "fetch failed" },
      { status: 1, stdout: "", stderr: "Authentication error [code: 10000]" },
      { status: null, stdout: "", stderr: "" },
      { status: 1, stdout: "", stderr: 'Worker "someone-else" not found.' },
    ]) {
      assert.equal(decide(l, ctx), "fatal", l.stderr);
      assert.equal(decide(l, { ...ctx, hadProdConfig: true }), "fatal", l.stderr);
    }
  });

  it("fails closed on an unparseable listing, even with exit status 0", () => {
    for (const stdout of ["", "Secret Name: OPAQUE_SERVER_SETUP\n", "{}", "garbage"])
      assert.equal(decide({ status: 0, stdout, stderr: "" }, ctx), "fatal", stdout);
  });

  it("never matches the name inside another secret's name", () => {
    assert.equal(decide(ok(["OLD_OPAQUE_SERVER_SETUP"]), ctx), "confirm");
  });

  it("always explains itself", () => {
    for (const l of [ok(["OPAQUE_SERVER_SETUP"]), ok([]), notFound, { status: 1, stdout: "", stderr: "x" }])
      assert.ok(secretsPlan(l, ctx).reason.length > 10);
  });
});
