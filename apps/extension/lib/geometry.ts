/** Pure geometry and style helpers behind the visibility checks (unit-tested, no DOM). */

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Smallest rendered field (after clipping) that may receive a value, in CSS px. */
export const MIN_SIZE = 10;
/** Smallest effective opacity (own × ancestors, including `filter: opacity()`). */
export const MIN_OPACITY = 0.5;
/** Smallest readable font size of a field's text, in CSS px. */
export const MIN_FONT_PX = 6;
/** Smallest alpha of a field's text colour. */
export const MIN_TEXT_ALPHA = 0.5;
/** Card / identity fills reach only fields this close (gap between boxes) to the chosen field. */
export const NEAR_PX = 600;

export function rect(left: number, top: number, width: number, height: number): Rect {
  return { left, top, right: left + width, bottom: top + height };
}

export const width = (r: Rect) => r.right - r.left;
export const height = (r: Rect) => r.bottom - r.top;

export function intersect(a: Rect, b: Rect): Rect | null {
  const r = {
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  };
  return r.right > r.left && r.bottom > r.top ? r : null;
}

/** The part of `r` left after clipping by every rect in `clips` (overflow ancestors, viewport). */
export function clipRect(r: Rect, clips: readonly Rect[]): Rect | null {
  let cur: Rect | null = r;
  for (const c of clips) {
    if (!cur) return null;
    cur = intersect(cur, c);
  }
  return cur;
}

/** Big enough to be seen and clicked. */
export function usable(r: Rect | null): r is Rect {
  return !!r && width(r) >= MIN_SIZE && height(r) >= MIN_SIZE;
}

/**
 * Most of the field must stay visible after clipping: a field clipped down to a sliver by an
 * `overflow: hidden` parent is a classic way to hide an input while keeping it "displayed".
 */
export function mostlyVisible(full: Rect, visible: Rect | null, minFraction = 0.5): boolean {
  if (!usable(visible)) return false;
  const area = width(full) * height(full);
  return area > 0 && (width(visible) * height(visible)) / area >= minFraction;
}

/** `opacity(x)` factors in a CSS `filter` value (e.g. "opacity(0.05) blur(1px)"). */
export function filterOpacity(filter: string): number {
  let o = 1;
  for (const m of filter.matchAll(/opacity\(\s*([\d.]+)(%?)\s*\)/g)) {
    const v = Number(m[1]) / (m[2] ? 100 : 1);
    if (Number.isFinite(v)) o *= Math.min(1, Math.max(0, v));
  }
  return o;
}

/** Effective opacity of an element: product of its own and every ancestor's opacity. */
export function effectiveOpacity(chain: readonly { opacity: string; filter: string }[]): number {
  return chain.reduce((acc, s) => {
    const o = Number(s.opacity);
    return acc * (Number.isFinite(o) ? Math.min(1, Math.max(0, o)) : 1) * filterOpacity(s.filter || "");
  }, 1);
}

/** `clip-path` values that hide everything or are not a no-op. */
export function clipPathHides(v: string): boolean {
  const s = v.trim();
  if (!s || s === "none") return false;
  if (/^inset\(\s*(50%|100%)/.test(s)) return true;
  if (/^(circle|ellipse)\(\s*0(px|%)?(\s|\))/.test(s)) return true;
  if (/^polygon\(\s*0(px|%)?\s+0(px|%)?\s*\)/.test(s)) return true;
  return false;
}

/** Points to hit-test inside a rect: the centre and four points around it. */
export function samplePoints(r: Rect): [number, number][] {
  const x = (f: number) => r.left + width(r) * f;
  const y = (f: number) => r.top + height(r) * f;
  return [
    [x(0.5), y(0.5)],
    [x(0.25), y(0.3)],
    [x(0.75), y(0.3)],
    [x(0.25), y(0.7)],
    [x(0.75), y(0.7)],
  ];
}

/** Uncovered when the centre and most sample points hit the element itself. */
export function uncovered(hits: readonly boolean[]): boolean {
  return hits.length > 0 && !!hits[0] && hits.filter(Boolean).length >= Math.ceil(hits.length / 2);
}

/** Entirely outside the document (e.g. `left: -9999px`): never reachable by scrolling. */
export function outsideDocument(r: Rect, scroll: { x: number; y: number }, doc: { width: number; height: number }): boolean {
  const abs = { left: r.left + scroll.x, top: r.top + scroll.y, right: r.right + scroll.x, bottom: r.bottom + scroll.y };
  return abs.right <= 0 || abs.bottom <= 0 || abs.left >= doc.width || abs.top >= doc.height;
}

/** Shortest distance between two boxes (0 when they touch or overlap). */
export function gap(a: Rect, b: Rect): number {
  const dx = Math.max(0, a.left - b.right, b.left - a.right);
  const dy = Math.max(0, a.top - b.bottom, b.top - a.bottom);
  return Math.hypot(dx, dy);
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1;
}

function fraction(v: string): number {
  const s = v.trim();
  const n = parseFloat(s);
  return s.endsWith("%") ? n / 100 : n;
}

/**
 * Alpha of a computed colour: `transparent`, `rgb(r, g, b)`, `rgba(r, g, b, a)` and the
 * space-separated forms with `/ a` (`rgb(0 0 0 / 0.2)`, `oklch(… / 20%)`, `color(srgb … / .2)`).
 * Unknown syntax counts as opaque: this check can only refuse a field, never admit one.
 */
export function colorAlpha(c: string): number {
  const s = c.trim().toLowerCase();
  if (s === "transparent") return 0;
  const m = /^[a-z-]+\((.*)\)$/.exec(s);
  if (!m) return 1;
  const body = m[1]!;
  const slash = body.split("/");
  if (slash.length === 2) return clamp01(fraction(slash[1]!));
  const parts = body.split(",");
  if (parts.length === 4) return clamp01(fraction(parts[3]!));
  return 1;
}

/** `[r, g, b]` (0-255) of an sRGB `rgb()`/`rgba()` colour; undefined for any other syntax. */
export function rgbOf(c: string): [number, number, number] | undefined {
  const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(c.trim().toLowerCase());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : undefined;
}

/** `filter` functions that make content unreadable: heavy blur, brightness or contrast near 0. */
export function filterHides(filter: string): boolean {
  for (const m of filter.matchAll(/(blur|brightness|contrast)\(\s*([\d.]+)(px|%)?\s*\)/g)) {
    const v = Number(m[2]) / (m[3] === "%" ? 100 : 1);
    if (!Number.isFinite(v)) continue;
    if (m[1] === "blur" ? v >= 3 : v < 0.25) return true;
  }
  return false;
}

/** The computed style properties that decide whether a field's text can be read. */
export interface TextStyle {
  color: string;
  /** `-webkit-text-fill-color`: overrides `color` for the text itself. */
  textFillColor: string;
  fontSize: string;
  textIndent: string;
}

/**
 * Text written into the field would be unreadable: transparent or faint colour, a tiny font, or
 * indented out of the box. A full-size field drawn with invisible text hides which data a form
 * receives just as well as an invisible field.
 */
export function textHidden(s: TextStyle, fieldWidth: number): boolean {
  if (colorAlpha(s.color) < MIN_TEXT_ALPHA) return true;
  if (s.textFillColor && colorAlpha(s.textFillColor) < MIN_TEXT_ALPHA) return true;
  const fs = parseFloat(s.fontSize);
  if (Number.isFinite(fs) && fs < MIN_FONT_PX) return true;
  const indent = parseFloat(s.textIndent);
  return Number.isFinite(indent) && Math.abs(indent) >= fieldWidth;
}

/**
 * Text colour (almost) equal to the background behind it, walking from the field outwards to
 * the first mostly opaque background. A background image on the way makes the answer unknown,
 * so the check passes.
 */
export function sameColorAsBackground(text: string, chain: readonly { backgroundColor: string; backgroundImage: string }[]): boolean {
  const fg = rgbOf(text);
  if (!fg) return false;
  for (const s of chain) {
    if (s.backgroundImage && s.backgroundImage !== "none") return false;
    if (colorAlpha(s.backgroundColor) < 0.5) continue;
    const bg = rgbOf(s.backgroundColor);
    return !!bg && Math.max(...fg.map((v, i) => Math.abs(v - bg[i]!))) < 12;
  }
  return false;
}

/** Computed style of our in-page UI host and its ancestors (anti-clickjacking). */
export interface EffectStyle {
  opacity: string;
  filter: string;
  transform: string;
  scale: string;
  rotate: string;
  translate: string;
  zoom: string;
  mixBlendMode: string;
  maskImage: string;
  clipPath: string;
  visibility: string;
  display: string;
  contentVisibility: string;
}

/** CSS property names of `EffectStyle`, for `getPropertyValue`. */
export const EFFECT_PROPS: Record<keyof EffectStyle, string> = {
  opacity: "opacity",
  filter: "filter",
  transform: "transform",
  scale: "scale",
  rotate: "rotate",
  translate: "translate",
  zoom: "zoom",
  mixBlendMode: "mix-blend-mode",
  maskImage: "mask-image",
  clipPath: "clip-path",
  visibility: "visibility",
  display: "display",
  contentVisibility: "content-visibility",
};

const IDENTITY_2D = /^matrix\(\s*1,\s*0,\s*0,\s*1,\s*0,\s*0\s*\)$/;
const IDENTITY_3D = /^matrix3d\(\s*1,\s*0,\s*0,\s*0,\s*0,\s*1,\s*0,\s*0,\s*0,\s*0,\s*1,\s*0,\s*0,\s*0,\s*0,\s*1\s*\)$/;
const isNone = (v: string) => !v.trim() || v.trim() === "none";

/**
 * True when an element draws its content unchanged: fully opaque, no filter, no transform,
 * no zoom, no blending, no mask or clip. Anything else lets the page dim, blur, darken, shrink
 * or recolour the PaoPass menu while luring the user into clicking it.
 */
export function effectsIdentity(s: EffectStyle): boolean {
  if (s.visibility !== "visible" || s.display === "none") return false;
  if (s.contentVisibility.trim() && s.contentVisibility.trim() !== "visible") return false;
  if (Number(s.opacity) !== 1) return false;
  if (!isNone(s.filter)) return false;
  const tf = s.transform.trim();
  if (!isNone(tf) && !IDENTITY_2D.test(tf) && !IDENTITY_3D.test(tf)) return false;
  if (!isNone(s.scale) || !isNone(s.rotate) || !isNone(s.translate)) return false;
  if (s.zoom.trim() && !["1", "normal", "100%"].includes(s.zoom.trim())) return false;
  if (s.mixBlendMode.trim() && s.mixBlendMode.trim() !== "normal") return false;
  if (!isNone(s.maskImage)) return false;
  return isNone(s.clipPath);
}
