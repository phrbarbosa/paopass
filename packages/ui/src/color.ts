/**
 * Color math for the theme engine: sRGB hex <-> OKLCH (Björn Ottosson's OKLab) and WCAG 2.x
 * contrast. Palettes are generated in OKLCH (perceptually uniform lightness) and then nudged
 * until every text/UI pair meets its WCAG 2.2 AA contrast target, so contrast holds by
 * construction for every preset and for any brand color a white-label owner picks.
 */

export interface Oklch {
  l: number; // 0..1
  c: number; // chroma, ~0..0.37
  h: number; // hue degrees
}

const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));

export function parseHex(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`invalid hex color: ${hex}`);
  let h = m[1]!;
  if (h.length === 3)
    h = h
      .split("")
      .map((c) => c + c)
      .join("");
  return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
}

export function toHex([r, g, b]: [number, number, number]): string {
  const x = (v: number) =>
    Math.round(clamp(v) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${x(r)}${x(g)}${x(b)}`;
}

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const fromLinear = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

export function hexToOklch(hex: string): Oklch {
  const [r, g, b] = parseHex(hex).map(toLinear) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const c = Math.hypot(A, B);
  const h = ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360;
  return { l: L, c, h };
}

function oklchToLinear({ l: L, c, h }: Oklch): [number, number, number] {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const inGamut = (rgb: number[]) => rgb.every((v) => v >= -1e-4 && v <= 1 + 1e-4);

/** OKLCH -> hex, reducing chroma (keeping lightness and hue) until the color fits in sRGB. */
export function oklchToHex(o: Oklch): string {
  let c = o.c;
  let lin = oklchToLinear({ ...o, l: clamp(o.l) });
  while (!inGamut(lin) && c > 0) {
    c = Math.max(0, c - 0.005);
    lin = oklchToLinear({ ...o, l: clamp(o.l), c });
  }
  return toHex(lin.map((v) => fromLinear(clamp(v))) as [number, number, number]);
}

/** WCAG 2.x relative luminance. */
export function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map(toLinear) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.x contrast ratio, 1..21. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

/**
 * Move `fg` lightness (darker if `darken`, else lighter) until it reaches `ratio` against every
 * color in `against`. Returns the adjusted hex (or the extreme if unreachable).
 */
export function ensureContrast(fg: Oklch, against: string[], ratio: number, darken: boolean): string {
  let o = { ...fg };
  for (let i = 0; i < 120; i++) {
    const hex = oklchToHex(o);
    if (against.every((bg) => contrast(hex, bg) >= ratio)) return hex;
    o = { ...o, l: clamp(o.l + (darken ? -0.01 : 0.01)) };
  }
  return oklchToHex(o);
}
