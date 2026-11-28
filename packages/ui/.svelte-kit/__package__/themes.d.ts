export type Mode = "light" | "dark";
export type ModePreference = Mode | "system";
export declare const TOKENS: readonly [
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
];
export type Token = (typeof TOKENS)[number];
export type Palette = Record<Token, string>;
export interface ThemeSpec {
  id: string;
  label: {
    en: string;
    pt: string;
  };
  /** Accent hue in OKLCH degrees and chroma. */
  hue: number;
  chroma: number;
  /** Chroma of the tinted neutrals (0 = pure grey). */
  tint: number;
  /** "contrast" raises every target (WCAG AAA-level text, 4.5:1 borders). */
  kind?: "normal" | "contrast";
}
export declare const PRESETS: ThemeSpec[];
/** A brand theme from a single hex accent (white-label). */
export declare function brandTheme(
  accentHex: string,
  label?: {
    en: string;
    pt: string;
  },
): ThemeSpec;
export declare function buildPalette(spec: ThemeSpec, mode: Mode): Palette;
/**
 * CSS for all themes. The default theme applies to :root before theme-boot.js runs and when
 * JavaScript is off (following prefers-color-scheme).
 */
export declare function themeCss(themes: ThemeSpec[], defaultId: string): string;
/** Browser-chrome color (meta theme-color) per theme and mode, used by theme-boot.js. */
export declare function themeColors(themes: ThemeSpec[]): Record<string, Record<Mode, string>>;
