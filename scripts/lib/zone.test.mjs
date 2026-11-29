import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { zoneOf } from "./zone.mjs";

describe("zoneOf", () => {
  it("is the registrable domain of the vault host (Public Suffix List)", () => {
    assert.equal(zoneOf("pass.example.com"), "example.com");
    assert.equal(zoneOf("example.com"), "example.com");
    assert.equal(zoneOf("pass.example.com.br"), "example.com.br");
    assert.equal(zoneOf("vault.family.example.co.uk"), "example.co.uk");
  });
  it("takes --zone as given (e.g. a delegated subdomain zone)", () => {
    assert.equal(zoneOf("pass.home.example.com", "home.example.com"), "home.example.com");
  });
  it("refuses a --zone that the host is not inside", () => {
    assert.throws(() => zoneOf("pass.example.com", "example.org"), /not inside/);
    assert.throws(() => zoneOf("pass.example.com", "ample.com"), /not inside/);
  });
  it("refuses a host without a registrable domain", () => {
    assert.throws(() => zoneOf("com.br"), /--zone/);
  });
});
