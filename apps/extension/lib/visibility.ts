/**
 * IntersectionObserver v2 (`trackVisibility`, Chromium): tells a frame whether it is really
 * visible — not occluded, and not affected by opacity, filters or transforms that any ancestor
 * applies, including the cross-origin page that embeds it. Without it (Firefox), a frame
 * cannot see what its embedder does to it, so the in-page menu is offered only in the top
 * frame, and card / identity fills there need a second confirmation click.
 */
export function tracksVisibility(): boolean {
  return typeof IntersectionObserverEntry !== "undefined" && "isVisible" in IntersectionObserverEntry.prototype;
}
