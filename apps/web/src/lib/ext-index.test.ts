import { describe, expect, it } from "vitest";
import { parseExtIndex } from "./ext-index.ts";

const good = {
  version: "0.2.0.3",
  commit: "0123456789abcdef0123456789abcdef01234567",
  dirty: false,
  builtAt: "2026-11-29T12:00:00.000Z",
  server: "https://pass.example.com",
  geckoId: "{2f1c7c3e-5c1e-4d0a-9e43-1b2c3d4e5f60}",
  files: [
    { browser: "firefox", name: "paopass-0.2.0.3.xpi", sha256: "a".repeat(64), size: 1234, signed: true },
    { browser: "chrome", name: "paopass-0.2.0.3-chrome.zip", sha256: "b".repeat(64), size: 5678 },
  ],
};

describe("parseExtIndex (/ext/index.json, written by provision-extension)", () => {
  it("reads what provision-extension writes", () => {
    const r = parseExtIndex(good)!;
    expect(r.version).toBe("0.2.0.3");
    expect(r.firefox).toEqual({
      name: "paopass-0.2.0.3.xpi",
      href: "/ext/paopass-0.2.0.3.xpi",
      sha256: "a".repeat(64),
      size: 1234,
      signed: true,
    });
    expect(r.chrome).toEqual({
      name: "paopass-0.2.0.3-chrome.zip",
      href: "/ext/paopass-0.2.0.3-chrome.zip",
      sha256: "b".repeat(64),
      size: 5678,
    });
  });

  it("is absent when there is nothing usable (no packages yet: the vault's index.html, junk)", () => {
    for (const v of [null, "<!doctype html>", 3, {}, { ...good, files: [] }, { ...good, files: "x" }]) expect(parseExtIndex(v)).toBeNull();
  });

  it("builds links only to package names on this site", () => {
    for (const name of [
      "../../evil.xpi",
      "javascript:alert(1)",
      "https://evil.example/paopass-0.2.0.3.xpi",
      "paopass-0.2.0.4.xpi",
      "a.xpi",
    ]) {
      const files = [{ ...good.files[0], name }, good.files[1]];
      expect(parseExtIndex({ ...good, files })?.firefox, name).toBeUndefined();
    }
    expect(parseExtIndex({ ...good, files: [{ ...good.files[0], sha256: "zz" }, good.files[1]] })?.firefox).toBeUndefined();
  });

  it("drops malformed metadata instead of showing it", () => {
    expect(parseExtIndex({ ...good, commit: "<b>x</b>" })?.commit).toBe("");
    expect(parseExtIndex({ ...good, version: "1.0.0-beta" })).toBeNull();
    expect(parseExtIndex({ ...good, server: "javascript:alert(1)" })?.server).toBe("");
  });
});
