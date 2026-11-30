import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bakedServer, geckoUpdateUrl } from "./build-env.mjs";

describe("PAOPASS_SERVER (server baked into an instance's own build)", () => {
  it("is optional: unset or blank means a build that asks for the server", () => {
    assert.equal(bakedServer(undefined), undefined);
    assert.equal(bakedServer(""), undefined);
    assert.equal(bakedServer("   "), undefined);
  });
  it("is reduced to an https origin", () => {
    assert.equal(bakedServer("https://pass.example.com"), "https://pass.example.com");
    assert.equal(bakedServer(" https://Pass.Example.com/ "), "https://pass.example.com");
    assert.equal(bakedServer("https://pass.example.com:8443"), "https://pass.example.com:8443");
  });
  it("allows plain http only on this computer (test and dev builds)", () => {
    assert.equal(bakedServer("http://localhost:8789"), "http://localhost:8789");
    assert.equal(bakedServer("http://127.0.0.1:8787/"), "http://127.0.0.1:8787");
    assert.throws(() => bakedServer("http://pass.example.com"), /https/);
  });
  it("refuses anything that is not exactly an origin", () => {
    for (const v of [
      "pass.example.com",
      "https://pass.example.com/vault",
      "https://pass.example.com/?x=1",
      "https://pass.example.com/#x",
      "https://user:pw@pass.example.com",
      "ftp://pass.example.com",
      "data:text/plain,pass.example.com",
    ])
      assert.throws(() => bakedServer(v), /PAOPASS_SERVER/, v);
  });
});

describe("PAOPASS_GECKO_UPDATE_URL (Firefox update manifest on the instance)", () => {
  it("is optional", () => {
    assert.equal(geckoUpdateUrl(undefined), undefined);
    assert.equal(geckoUpdateUrl(""), undefined);
  });
  it("must be an https URL without credentials", () => {
    assert.equal(geckoUpdateUrl("https://pass.example.com/ext/firefox/updates.json"), "https://pass.example.com/ext/firefox/updates.json");
    for (const v of ["http://pass.example.com/u.json", "https://u:p@pass.example.com/u.json", "/ext/firefox/updates.json", "nope"])
      assert.throws(() => geckoUpdateUrl(v), /PAOPASS_GECKO_UPDATE_URL/, v);
  });
});
