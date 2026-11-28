// WCAG 2.2 AA contrast for every preset, both modes, and for arbitrary white-label brand colors.
import { describe, expect, it } from "vitest";
import { contrast, hexToOklch, oklchToHex } from "../src/color.ts";
import { PRESETS, TOKENS, brandTheme, buildPalette, themeCss, type Mode, type Palette, type ThemeSpec } from "../src/themes.ts";

const modes: Mode[] = ["light", "dark"];

function check(spec: ThemeSpec, mode: Mode, p: Palette) {
  const hc = spec.kind === "contrast";
  const bgs = [p.bg, p.surface, p["surface-2"]];
  const need = (fg: string, ratio: number, label: string) =>
    bgs.forEach((bg) => expect(contrast(fg, bg), `${spec.id}/${mode} ${label} on ${bg}`).toBeGreaterThanOrEqual(ratio));
  need(p.text, hc ? 15 : 7, "text");
  need(p.muted, hc ? 7 : 4.5, "muted");
  need(p["accent-text"], hc ? 7 : 4.5, "accent-text");
  need(p.focus, 3, "focus ring");
  need(p["border-strong"], hc ? 4.5 : 3, "input border");
  need(p.danger, 4.5, "danger text");
  need(p.ok, 4.5, "ok text");
  need(p.warn, 4.5, "warn text");
  expect(contrast(p["on-accent"], p.accent), `${spec.id}/${mode} on-accent`).toBeGreaterThanOrEqual(hc ? 7 : 4.5);
  expect(contrast(p["on-danger"], p.danger), `${spec.id}/${mode} on-danger`).toBeGreaterThanOrEqual(4.5);
  expect(contrast(p.text, p["accent-soft"]), `${spec.id}/${mode} text on accent-soft`).toBeGreaterThanOrEqual(4.5);
  for (const k of ["danger-soft", "ok-soft", "warn-soft"] as const)
    expect(contrast(p.text, p[k]), `${spec.id}/${mode} text on ${k}`).toBeGreaterThanOrEqual(4.5);
}

describe("color math", () => {
  it("round-trips hex through OKLCH", () => {
    for (const hex of ["#000000", "#ffffff", "#a35f00", "#1f6feb", "#2ea043", "#808080"]) expect(oklchToHex(hexToOklch(hex))).toBe(hex);
  });
  it("computes WCAG contrast", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  });
});

describe("theme presets meet WCAG 2.2 AA", () => {
  for (const spec of PRESETS) for (const mode of modes) it(`${spec.id} / ${mode}`, () => check(spec, mode, buildPalette(spec, mode)));
});

describe("any brand color yields an accessible theme", () => {
  const samples = [
    "#ff0000",
    "#ffcc00",
    "#00ff00",
    "#00ffff",
    "#0000ff",
    "#ff00ff",
    "#ffffff",
    "#000000",
    "#e5e5e5",
    "#7f7f7f",
    "#b46f12",
    "#0a84ff",
  ];
  for (const hex of samples)
    for (const mode of modes) it(`${hex} / ${mode}`, () => check(brandTheme(hex), mode, buildPalette(brandTheme(hex), mode)));
});

describe("themeCss", () => {
  it("defines every token for every theme and mode", () => {
    const css = themeCss(PRESETS, "amber");
    for (const spec of PRESETS) for (const mode of modes) expect(css).toContain(`:root[data-theme="${spec.id}"][data-mode="${mode}"]`);
    for (const t of TOKENS) expect(css).toContain(`--${t}:`);
  });
});
