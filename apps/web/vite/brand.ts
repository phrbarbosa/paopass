/**
 * White-label branding plugin (build time).
 *
 * Reads branding/<dir>/brand.json + icon.svg + logo.svg, validates them (fail closed), and
 * produces everything brand-dependent:
 *   - virtual:brand          name, tagline, allowed themes, source URL (for the UI)
 *   - virtual:themes.css     generated, WCAG-checked theme palettes (incl. the "brand" theme)
 *   - /theme-boot.js         tiny synchronous script that applies the saved theme before paint
 *   - /manifest.webmanifest  PWA manifest with the brand name and icons
 *   - /brand/*               sanitized SVGs and rasterized PNG icons
 *   - index.html             %BRAND_*% placeholders
 *
 * Nothing is fetched or uploaded at runtime; the CSP stays `default-src 'none'`-strict.
 */
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import type { Plugin } from "vite";
import { PRESETS, brandTheme, themeColors, themeCss, type ThemeSpec } from "../../../packages/ui/src/themes.ts";

const repo = resolve(import.meta.dirname, "../../..");
const UPSTREAM_SOURCE = "https://github.com/phrbarbosa/paopass";

export interface Brand {
  name: string;
  shortName: string;
  tagline: { en: string; pt: string };
  accent?: string;
  defaultTheme: string;
  themes: { id: string; label: { en: string; pt: string } }[];
  iconBackground: string;
  supportUrl: string;
  emailFromName: string;
  sourceUrl: string;
}

// ---------------------------------------------------------------- validation
const HEX = /^#[0-9a-f]{6}$/i;
// Control characters or markup brackets anywhere in a value (checked character by character).
const hasUnsafeChar = (v: string) => [...v].some((ch) => ch === "<" || ch === ">" || /\p{Cc}/u.test(ch));

function fail(msg: string): never {
  throw new Error(`[brand] ${msg}`);
}

function str(v: unknown, field: string, max: number, min = 0): string {
  if (typeof v !== "string") fail(`${field} must be a string`);
  if (v.length < min || v.length > max) fail(`${field} must be ${min}..${max} characters`);
  if (hasUnsafeChar(v)) fail(`${field} contains control characters or < >`);
  return v;
}

function httpsUrl(v: unknown, field: string): string {
  const s = str(v ?? "", field, 300);
  if (!s) return "";
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    fail(`${field} is not a URL`);
  }
  if (u.protocol !== "https:") fail(`${field} must be https://`);
  return u.href;
}

const ALLOWED_KEYS = new Set([
  "$schema",
  "name",
  "shortName",
  "tagline",
  "accent",
  "defaultTheme",
  "themes",
  "iconBackground",
  "supportUrl",
  "emailFromName",
  "sourceUrl",
]);

export function parseBrand(raw: unknown): { brand: Brand; specs: ThemeSpec[] } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail("brand.json must be an object");
  const o = raw as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!ALLOWED_KEYS.has(k)) fail(`unknown field "${k}"`);
  const name = str(o.name, "name", 40, 1);
  const shortName = str(o.shortName, "shortName", 15, 1);
  const tl = (o.tagline ?? {}) as Record<string, unknown>;
  const tagline = { en: str(tl.en ?? "", "tagline.en", 80), pt: str(tl.pt ?? "", "tagline.pt", 80) };
  let accent: string | undefined;
  if (o.accent !== undefined) {
    accent = str(o.accent, "accent", 7);
    if (!HEX.test(accent)) fail("accent must be #rrggbb");
  }
  const all: ThemeSpec[] = [...(accent ? [brandTheme(accent, { en: name, pt: name })] : []), ...PRESETS];
  let specs: ThemeSpec[];
  if (o.themes === "all") specs = all;
  else if (Array.isArray(o.themes) && o.themes.length) {
    specs = o.themes.map(
      (id) => all.find((t) => t.id === id) ?? fail(`unknown theme "${String(id)}"${id === "brand" ? " (set accent)" : ""}`),
    );
  } else fail('themes must be "all" or a non-empty list');
  const defaultTheme = str(o.defaultTheme, "defaultTheme", 20, 1);
  if (!specs.some((t) => t.id === defaultTheme)) fail(`defaultTheme "${defaultTheme}" is not in themes`);
  const iconBackground = o.iconBackground === undefined ? "#1f1a14" : str(o.iconBackground, "iconBackground", 7);
  if (!HEX.test(iconBackground)) fail("iconBackground must be #rrggbb");
  return {
    brand: {
      name,
      shortName,
      tagline,
      accent,
      defaultTheme,
      themes: specs.map((t) => ({ id: t.id, label: t.label })),
      iconBackground,
      supportUrl: httpsUrl(o.supportUrl, "supportUrl"),
      emailFromName: str(o.emailFromName ?? name, "emailFromName", 40),
      sourceUrl: httpsUrl(o.sourceUrl ?? UPSTREAM_SOURCE, "sourceUrl") || UPSTREAM_SOURCE,
    },
    specs,
  };
}

// ---------------------------------------------------------------- SVG allowlist
const SVG_ELEMENTS = new Set([
  "svg",
  "g",
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "defs",
  "lineargradient",
  "radialgradient",
  "stop",
  "clippath",
  "mask",
  "title",
  "desc",
  "use",
  "symbol",
]);
const SVG_ATTR =
  /^(xmlns(:xlink)?|viewbox|width|height|x|y|x1|x2|y1|y2|cx|cy|r|rx|ry|d|points|fill|fill-opacity|fill-rule|clip-rule|stroke|stroke-width|stroke-linecap|stroke-linejoin|stroke-opacity|stroke-dasharray|stroke-miterlimit|opacity|transform|offset|stop-color|stop-opacity|gradientunits|gradienttransform|clip-path|mask|id|class|href|xlink:href|preserveaspectratio|version|role|aria-hidden|aria-label|focusable|fx|fy|spreadmethod|vector-effect|shape-rendering)$/i;

/** Validate an SVG against a strict allowlist. Throws on anything else (fail closed). */
export function assertSafeSvg(svg: string, file: string): string {
  if (svg.length > 64 * 1024) fail(`${file}: larger than 64 KiB`);
  const body = svg.replace(/^\uFEFF?\s*<\?xml[^?]*\?>\s*/, "");
  if (/<!|<\?|&(?!(amp|lt|gt|quot|apos);)/i.test(body))
    fail(`${file}: DOCTYPE, character references, comments or processing instructions are not allowed`);
  if (/javascript:|data:|url\(\s*['"]?(?!#)/i.test(body)) fail(`${file}: external or script URLs are not allowed`);
  const tags = [...body.matchAll(/<\/?\s*([a-zA-Z][\w:.-]*)([^>]*)>/g)];
  if (!tags.length || tags[0]![1]!.toLowerCase() !== "svg") fail(`${file}: must start with <svg>`);
  // The text between the tags (not a sanitizer: any < or > left there means markup we didn't parse).
  let between = "";
  let at = 0;
  for (const t of tags) {
    between += body.slice(at, t.index);
    at = t.index! + t[0].length;
  }
  if (/[<>]/.test(between + body.slice(at))) fail(`${file}: malformed markup`);
  for (const [, name, attrs] of tags) {
    if (!SVG_ELEMENTS.has(name!.toLowerCase())) fail(`${file}: element <${name}> is not allowed`);
    for (const m of attrs!.matchAll(/([^\s=/]+)\s*(?:=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g)) {
      const attr = m[1]!;
      const value = (m[2] ?? "").replace(/^['"]|['"]$/g, "");
      if (!SVG_ATTR.test(attr)) fail(`${file}: attribute "${attr}" is not allowed`);
      if (/^(xlink:)?href$/i.test(attr) && !value.startsWith("#")) fail(`${file}: only local #references are allowed in ${attr}`);
    }
  }
  return svg;
}

// ---------------------------------------------------------------- assets
let wasmReady: Promise<void> | undefined;
async function png(svg: string, size: number): Promise<Uint8Array> {
  wasmReady ??= initWasm(readFileSync(createRequire(import.meta.url).resolve("@resvg/resvg-wasm/index_bg.wasm")));
  await wasmReady;
  return new Resvg(svg, { fitTo: { mode: "width", value: size } }).render().asPng();
}

/** Icon centered in the 80% maskable safe zone over the brand background. */
function maskable(iconSvg: string, bg: string): string {
  const inner = Buffer.from(iconSvg).toString("base64");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="${bg}"/><image href="data:image/svg+xml;base64,${inner}" x="18" y="18" width="64" height="64"/></svg>`;
}

function themeBoot(brand: Brand, specs: ThemeSpec[]): string {
  const cfg = { def: brand.defaultTheme, ids: specs.map((s) => s.id), colors: themeColors(specs) };
  // Runs synchronously in <head> (external file: the CSP forbids inline scripts).
  return `/* Generated by apps/web/vite/brand.ts */
(function () {
  var c = ${JSON.stringify(cfg)};
  var d = document.documentElement, t = c.def, m = "system";
  try { t = localStorage.getItem("paopass:theme") || t; m = localStorage.getItem("paopass:mode") || m; } catch (e) {}
  if (c.ids.indexOf(t) < 0) t = c.def;
  var mq = window.matchMedia("(prefers-color-scheme: dark)");
  function apply() {
    var mode = m === "light" || m === "dark" ? m : mq.matches ? "dark" : "light";
    d.setAttribute("data-theme", t);
    d.setAttribute("data-mode", mode);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", c.colors[t][mode]);
  }
  apply();
  mq.addEventListener("change", function () { if (m === "system") apply(); });
  window.__paopassTheme = { set: function (nt, nm) { t = c.ids.indexOf(nt) < 0 ? c.def : nt; m = nm; apply(); } };
})();
`;
}

export function brandPlugin(): Plugin {
  const dir = process.env.PAOPASS_BRAND_DIR
    ? resolve(process.env.PAOPASS_BRAND_DIR)
    : existsSync(join(repo, "branding/custom/brand.json"))
      ? join(repo, "branding/custom")
      : join(repo, "branding/default");
  let brand: Brand;
  let specs: ThemeSpec[];
  let files: Map<string, string | Uint8Array>;

  async function load() {
    ({ brand, specs } = parseBrand(JSON.parse(readFileSync(join(dir, "brand.json"), "utf8"))));
    const icon = assertSafeSvg(readFileSync(join(dir, "icon.svg"), "utf8"), "icon.svg");
    const logo = assertSafeSvg(readFileSync(join(dir, existsSync(join(dir, "logo.svg")) ? "logo.svg" : "icon.svg"), "utf8"), "logo.svg");
    const mask = maskable(icon, brand.iconBackground);
    const manifest = {
      name: brand.name,
      short_name: brand.shortName,
      description: brand.tagline.en || brand.name,
      id: "/",
      start_url: "/items",
      scope: "/",
      display: "standalone",
      background_color: themeColors(specs)[brand.defaultTheme]!.light,
      theme_color: themeColors(specs)[brand.defaultTheme]!.light,
      icons: [
        { src: "/brand/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
        { src: "/brand/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
        { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
        { src: "/brand/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
      shortcuts: [
        { name: "Generator", url: "/generator" },
        { name: "Send", url: "/sends" },
      ],
    };
    files = new Map<string, string | Uint8Array>([
      ["brand/icon.svg", icon],
      ["brand/logo.svg", logo],
      ["favicon.svg", icon],
      ["brand/icon-192.png", await png(icon, 192)],
      ["brand/icon-512.png", await png(icon, 512)],
      ["brand/maskable-512.png", await png(mask, 512)],
      ["brand/apple-touch-icon.png", await png(mask, 180)],
      ["manifest.webmanifest", JSON.stringify(manifest, null, 2)],
      ["theme-boot.js", themeBoot(brand, specs)],
    ]);
  }

  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return {
    name: "paopass-brand",
    async buildStart() {
      await load();
      this.addWatchFile(join(dir, "brand.json"));
    },
    resolveId(id) {
      if (id === "virtual:brand" || id === "virtual:themes.css") return "\0" + id;
      return null;
    },
    load(id) {
      if (id === "\0virtual:brand") return `export default ${JSON.stringify(brand)};`;
      if (id === "\0virtual:themes.css") return themeCss(specs, brand.defaultTheme);
      return null;
    },
    transformIndexHtml(html) {
      return html
        .replaceAll("%BRAND_NAME%", esc(brand.name))
        .replaceAll("%BRAND_DESCRIPTION%", esc(brand.tagline.en || brand.name))
        .replaceAll("%BRAND_THEME_COLOR%", themeColors(specs)[brand.defaultTheme]!.light);
    },
    generateBundle() {
      for (const [fileName, source] of files) this.emitFile({ type: "asset", fileName, source });
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const f = files?.get((req.url ?? "").split("?")[0]!.replace(/^\//, ""));
        if (!f) return next();
        const ext = req.url!.split("?")[0]!.split(".").pop();
        res.setHeader(
          "Content-Type",
          { svg: "image/svg+xml", png: "image/png", js: "text/javascript", webmanifest: "application/manifest+json" }[ext!] ??
            "application/octet-stream",
        );
        res.end(f);
      });
    },
  };
}
