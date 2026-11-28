/**
 * Color math for the theme engine: sRGB hex <-> OKLCH (Björn Ottosson's OKLab) and WCAG 2.x
 * contrast. Palettes are generated in OKLCH (perceptually uniform lightness) and then nudged
 * until every text/UI pair meets its WCAG 2.2 AA contrast target, so contrast holds by
 * construction for every preset and for any brand color a white-label owner picks.
 */
export interface Oklch {
    l: number;
    c: number;
    h: number;
}
export declare function parseHex(hex: string): [number, number, number];
export declare function toHex([r, g, b]: [number, number, number]): string;
export declare function hexToOklch(hex: string): Oklch;
/** OKLCH -> hex, reducing chroma (keeping lightness and hue) until the color fits in sRGB. */
export declare function oklchToHex(o: Oklch): string;
/** WCAG 2.x relative luminance. */
export declare function luminance(hex: string): number;
/** WCAG 2.x contrast ratio, 1..21. */
export declare function contrast(a: string, b: string): number;
/**
 * Move `fg` lightness (darker if `darken`, else lighter) until it reaches `ratio` against every
 * color in `against`. Returns the adjusted hex (or the extreme if unreachable).
 */
export declare function ensureContrast(fg: Oklch, against: string[], ratio: number, darken: boolean): string;
