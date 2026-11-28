import { describe, expect, it } from "vitest";
import css from "../lib/tokens.css?raw";
import { THEMES } from "../lib/settings.ts";

const TOKENS = [
  "--bg",
  "--surface",
  "--surface-2",
  "--border",
  "--text",
  "--muted",
  "--accent",
  "--accent-hover",
  "--on-accent",
  "--danger",
  "--ok",
  "--warn",
  "--focus",
] as const;

function block(theme: string, mode: string): Record<string, string> {
  const start = css.indexOf(`:root[data-theme="${theme}"][data-mode="${mode}"] {`);
  const body = start < 0 ? "" : css.slice(css.indexOf("{", start) + 1, css.indexOf("}", start));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
}

function luminance(hex: string): number {
  const v = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4]
    .map((i) => parseInt(v.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}

describe("design tokens", () => {
  it("shared tokens are defined once for every theme", () => {
    for (const t of ["--radius", "--radius-sm", "--shadow", "--font", "--mono"]) expect(css).toContain(`${t}:`);
  });

  for (const theme of THEMES)
    for (const mode of ["light", "dark"])
      describe(`${theme}/${mode}`, () => {
        const v = block(theme, mode);
        it("defines every color token as #rrggbb", () => {
          for (const t of TOKENS) expect(v[t], t).toMatch(/^#[0-9a-f]{6}$/i);
        });
        it("meets WCAG 2.2 AA", () => {
          for (const bg of ["--bg", "--surface", "--surface-2"] as const)
            for (const fg of ["--text", "--muted", "--accent", "--danger", "--ok", "--warn"] as const)
              expect(contrast(v[fg]!, v[bg]!), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
          for (const bg of ["--accent", "--accent-hover"] as const)
            expect(contrast(v["--on-accent"]!, v[bg]!), `--on-accent on ${bg}`).toBeGreaterThanOrEqual(4.5);
          for (const bg of ["--bg", "--surface"] as const)
            for (const fg of ["--border", "--focus", "--accent-hover"] as const)
              expect(contrast(v[fg]!, v[bg]!), `${fg} on ${bg}`).toBeGreaterThanOrEqual(3);
        });
      });

  it("the amber light accent is #a35f00 or darker with white text", () => {
    const v = block("amber", "light");
    expect(luminance(v["--accent"]!)).toBeLessThanOrEqual(luminance("#a35f00"));
    expect(v["--on-accent"]).toBe("#ffffff");
  });
});
