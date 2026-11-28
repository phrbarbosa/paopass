/** Pure geometry and style helpers behind the visibility checks (unit-tested, no DOM). */

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export const MIN_SIZE = 4;
export const MIN_OPACITY = 0.1;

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
