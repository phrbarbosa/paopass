// White-label inputs are untrusted (whoever builds the instance supplies them): they must fail closed.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { assertSafeSvg, parseBrand } from "./brand.ts";

const ok = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#123456"/></svg>';

describe("SVG allowlist", () => {
  it("accepts the shipped brand assets", () => {
    for (const f of ["default/icon.svg", "default/logo.svg", "example/icon.svg", "example/logo.svg"])
      expect(() => assertSafeSvg(readFileSync(new URL(`../../../branding/${f}`, import.meta.url), "utf8"), f)).not.toThrow();
    expect(assertSafeSvg(ok, "ok.svg")).toBe(ok);
  });

  const bad: [string, string][] = [
    ["script element", '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'],
    ["event handler", '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect/></svg>'],
    ["handler on child", '<svg xmlns="http://www.w3.org/2000/svg"><rect onclick="x()"/></svg>'],
    ["foreignObject", '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div>x</div></foreignObject></svg>'],
    ["external href", '<svg xmlns="http://www.w3.org/2000/svg"><use href="https://evil.example/x.svg#a"/></svg>'],
    ["xlink javascript", '<svg xmlns="http://www.w3.org/2000/svg"><a xlink:href="javascript:alert(1)"><rect/></a></svg>'],
    ["data URL", '<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/png;base64,AAAA"/></svg>'],
    ["external url() fill", '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="url(https://evil.example/#g)"/></svg>'],
    ["style element", '<svg xmlns="http://www.w3.org/2000/svg"><style>@import url(x)</style></svg>'],
    ["entity / doctype", '<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg xmlns="http://www.w3.org/2000/svg">&x;</svg>'],
    ["animate setting href", '<svg xmlns="http://www.w3.org/2000/svg"><animate attributeName="href" to="javascript:alert(1)"/></svg>'],
    ["iframe", '<svg xmlns="http://www.w3.org/2000/svg"><iframe src="x"/></svg>'],
    ["not an svg", "<html><body>x</body></html>"],
    ["oversized", `<svg xmlns="http://www.w3.org/2000/svg">${"<rect/>".repeat(20_000)}</svg>`],
  ];
  for (const [name, svg] of bad) it(`rejects ${name}`, () => expect(() => assertSafeSvg(svg, "x.svg")).toThrow(/\[brand\]/));
});

describe("brand.json validation", () => {
  const base = { name: "Acme", shortName: "Acme", defaultTheme: "amber", themes: "all" };
  it("accepts minimal and full configurations", () => {
    expect(parseBrand(base).brand.themes.length).toBe(6);
    const full = parseBrand({
      ...base,
      accent: "#0a7d6f",
      defaultTheme: "brand",
      themes: ["brand", "graphite"],
      supportUrl: "https://example.com/help",
    });
    expect(full.brand.themes.map((t) => t.id)).toEqual(["brand", "graphite"]);
    expect(full.brand.sourceUrl).toBe("https://github.com/phrbarbosa/paopass");
  });
  it.each([
    ["unknown field", { ...base, script: "x" }],
    ["markup in name", { ...base, name: "<img src=x onerror=alert(1)>" }],
    ["control chars", { ...base, name: "A\u0000B" }],
    ["long name", { ...base, name: "x".repeat(41) }],
    ["bad accent", { ...base, accent: "red" }],
    ["brand theme without accent", { ...base, themes: ["brand"], defaultTheme: "brand" }],
    ["default not allowed", { ...base, themes: ["graphite"] }],
    ["http support URL", { ...base, supportUrl: "http://example.com" }],
    ["javascript support URL", { ...base, supportUrl: "javascript:alert(1)" }],
    ["not an object", ["x"]],
  ])("rejects %s", (_n, raw) => expect(() => parseBrand(raw)).toThrow(/\[brand\]/));
});

describe("SVG allowlist: encoded payloads", () => {
  it("rejects numeric character references (they can hide url( or javascript:)", () => {
    const hidden = '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="&#117;rl(https://evil.example/#g)"/></svg>';
    expect(() => assertSafeSvg(hidden, "x.svg")).toThrow(/\[brand\]/);
    expect(() => assertSafeSvg('<svg xmlns="http://www.w3.org/2000/svg"><title>A &amp; B</title></svg>', "ok.svg")).not.toThrow();
  });
});
