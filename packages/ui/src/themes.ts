/**
 * Theme presets and the palette generator shared by the web vault and the extension.
 *
 * A theme is an accent hue (+ chroma) and a tint for the neutrals. `buildPalette` derives every
 * semantic token for light and dark mode and enforces WCAG 2.2 AA (text 4.5:1, large/UI 3:1,
 * body text 7:1) — test/themes.test.ts checks every preset and arbitrary brand colors.
 *
 * The token names are a contract with every stylesheet: see TOKENS below.
 */
import { ensureContrast, hexToOklch, oklchToHex, type Oklch } from "./color.ts";

export type Mode = "light" | "dark";
export type ModePreference = Mode | "system";

export const TOKENS = [
  "bg",
  "surface",
  "surface-2",
  "border",
  "border-strong",
  "text",
  "muted",
  "accent",
  "accent-hover",
  "on-accent",
  "accent-soft",
  "accent-text",
  "focus",
  "danger",
  "on-danger",
  "danger-soft",
  "ok",
  "ok-soft",
  "warn",
  "warn-soft",
  "overlay",
] as const;
export type Token = (typeof TOKENS)[number];
export type Palette = Record<Token, string>;

export interface ThemeSpec {
  id: string;
  label: { en: string; pt: string };
  /** Accent hue in OKLCH degrees and chroma. */
  hue: number;
  chroma: number;
  /** Chroma of the tinted neutrals (0 = pure grey). */
  tint: number;
  /** "contrast" raises every target (WCAG AAA-level text, 4.5:1 borders). */
  kind?: "normal" | "contrast";
}

export const PRESETS: ThemeSpec[] = [
  { id: "amber", label: { en: "Amber", pt: "Âmbar" }, hue: 62, chroma: 0.15, tint: 0.008 },
  { id: "ocean", label: { en: "Ocean", pt: "Oceano" }, hue: 240, chroma: 0.14, tint: 0.008 },
  { id: "forest", label: { en: "Forest", pt: "Floresta" }, hue: 152, chroma: 0.13, tint: 0.007 },
  { id: "graphite", label: { en: "Graphite", pt: "Grafite" }, hue: 255, chroma: 0.03, tint: 0.004 },
  { id: "violet", label: { en: "Violet", pt: "Violeta" }, hue: 295, chroma: 0.16, tint: 0.008 },
  { id: "contrast", label: { en: "High contrast", pt: "Alto contraste" }, hue: 262, chroma: 0.2, tint: 0, kind: "contrast" },
];

/** A brand theme from a single hex accent (white-label). */
export function brandTheme(accentHex: string, label = { en: "Brand", pt: "Marca" }): ThemeSpec {
  const o = hexToOklch(accentHex);
  return { id: "brand", label, hue: o.h, chroma: Math.min(Math.max(o.c, 0.02), 0.2), tint: o.c < 0.03 ? 0.003 : 0.008 };
}

const n = (l: number, spec: ThemeSpec, c = spec.tint): Oklch => ({ l, c, h: spec.hue });

export function buildPalette(spec: ThemeSpec, mode: Mode): Palette {
  const hc = spec.kind === "contrast";
  const T = { body: hc ? 15 : 7, text: hc ? 7 : 4.5, ui: hc ? 4.5 : 3 };
  const a: Oklch = { l: 0, c: spec.chroma, h: spec.hue };
  const status = (h: number, c: number): Oklch => ({ l: 0, c, h });
  if (mode === "light") {
    const bg = hc ? "#ffffff" : oklchToHex(n(0.975, spec));
    const surface = "#ffffff";
    const surface2 = hc ? "#f2f2f2" : oklchToHex(n(0.952, spec));
    const bgs = [bg, surface, surface2];
    const onAccent = "#ffffff";
    const accent = ensureContrast({ ...a, l: 0.56 }, [onAccent, ...bgs], T.text, true);
    const accentText = ensureContrast({ ...a, l: 0.52 }, bgs, T.text, true);
    const danger = ensureContrast({ ...status(27, 0.19), l: 0.55 }, ["#ffffff", ...bgs], T.text, true);
    return {
      bg,
      surface,
      "surface-2": surface2,
      border: hc ? "#5c5c5c" : oklchToHex(n(0.89, spec)),
      "border-strong": ensureContrast(n(0.62, spec), bgs, T.ui, true),
      text: ensureContrast(n(0.22, spec), bgs, T.body, true),
      muted: ensureContrast(n(0.49, spec), bgs, T.text, true),
      accent,
      "accent-hover": oklchToHex({ ...hexToOklch(accent), l: hexToOklch(accent).l - 0.06 }),
      "on-accent": onAccent,
      "accent-soft": hc ? "#dbe4ff" : oklchToHex({ ...a, l: 0.935, c: Math.min(spec.chroma * 0.32, 0.045) }),
      "accent-text": accentText,
      focus: accentText,
      danger,
      "on-danger": "#ffffff",
      "danger-soft": oklchToHex({ ...status(27, 0.05), l: 0.95 }),
      ok: ensureContrast({ ...status(150, 0.14), l: 0.52 }, bgs, T.text, true),
      "ok-soft": oklchToHex({ ...status(150, 0.05), l: 0.95 }),
      warn: ensureContrast({ ...status(68, 0.14), l: 0.55 }, bgs, T.text, true),
      "warn-soft": oklchToHex({ ...status(85, 0.07), l: 0.95 }),
      overlay: "rgba(15, 12, 8, 0.45)",
    };
  }
  const bg = hc ? "#000000" : oklchToHex(n(0.17, spec));
  const surface = hc ? "#0a0a0a" : oklchToHex(n(0.205, spec));
  const surface2 = hc ? "#1a1a1a" : oklchToHex(n(0.245, spec));
  const bgs = [bg, surface, surface2];
  const onAccent = hc ? "#000000" : oklchToHex(n(0.17, spec));
  const accent = ensureContrast({ ...a, l: 0.76 }, [onAccent], T.text, false);
  const accentText = ensureContrast({ ...a, l: 0.78 }, bgs, T.text, false);
  const danger = ensureContrast({ ...status(25, 0.16), l: 0.7 }, bgs, T.text, false);
  return {
    bg,
    surface,
    "surface-2": surface2,
    border: hc ? "#a0a0a0" : oklchToHex(n(0.32, spec)),
    "border-strong": ensureContrast(n(0.5, spec), bgs, T.ui, false),
    text: ensureContrast(n(0.94, spec), bgs, T.body, false),
    muted: ensureContrast(n(0.74, spec), bgs, T.text, false),
    accent,
    "accent-hover": oklchToHex({ ...hexToOklch(accent), l: Math.min(1, hexToOklch(accent).l + 0.05) }),
    "on-accent": onAccent,
    "accent-soft": hc ? "#1c2a55" : oklchToHex({ ...a, l: 0.3, c: Math.min(spec.chroma * 0.4, 0.06) }),
    "accent-text": accentText,
    focus: accentText,
    danger,
    "on-danger": ensureContrast(n(0.15, spec), [danger], T.text, true),
    "danger-soft": oklchToHex({ ...status(25, 0.06), l: 0.27 }),
    ok: ensureContrast({ ...status(150, 0.13), l: 0.76 }, bgs, T.text, false),
    "ok-soft": oklchToHex({ ...status(150, 0.05), l: 0.27 }),
    warn: ensureContrast({ ...status(80, 0.13), l: 0.8 }, bgs, T.text, false),
    "warn-soft": oklchToHex({ ...status(80, 0.05), l: 0.28 }),
    overlay: "rgba(0, 0, 0, 0.6)",
  };
}

const block = (sel: string, p: Palette, mode: Mode) =>
  `${sel} {\n  color-scheme: ${mode};\n${TOKENS.map((t) => `  --${t}: ${p[t]};`).join("\n")}\n}`;

/**
 * CSS for all themes. The default theme applies to :root before theme-boot.js runs and when
 * JavaScript is off (following prefers-color-scheme).
 */
export function themeCss(themes: ThemeSpec[], defaultId: string): string {
  const def = themes.find((t) => t.id === defaultId) ?? themes[0]!;
  const out = [
    `/* Generated by @paopass/ui themes.ts — do not edit. */`,
    block(":root", buildPalette(def, "light"), "light"),
    `@media (prefers-color-scheme: dark) {\n${block(":root:not([data-mode])", buildPalette(def, "dark"), "dark")}\n}`,
  ];
  for (const t of themes)
    for (const mode of ["light", "dark"] as const)
      out.push(block(`:root[data-theme="${t.id}"][data-mode="${mode}"]`, buildPalette(t, mode), mode));
  return out.join("\n\n") + "\n";
}

/** Browser-chrome color (meta theme-color) per theme and mode, used by theme-boot.js. */
export function themeColors(themes: ThemeSpec[]): Record<string, Record<Mode, string>> {
  return Object.fromEntries(themes.map((t) => [t.id, { light: buildPalette(t, "light").surface, dark: buildPalette(t, "dark").surface }]));
}
