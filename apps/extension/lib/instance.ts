// eslint-disable-next-line no-control-regex -- stripping control characters is the point
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;

/**
 * Untrusted text made safe to show inside trusted UI: C0/C1 controls, zero-width and
 * bidirectional embedding/override/isolate characters are removed (so it cannot visually
 * reorder or fake the text around it), whitespace is collapsed, and it is cut to `max` code
 * points, with an ellipsis when something was cut.
 */
export function displayText(v: string, max: number): string {
  const chars = [...v.replace(INVISIBLE, "").replace(/\s+/g, " ").trim()];
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : chars.join("");
}

/**
 * Display name of the instance (GET /api/v1/instance -> { name }), shown only as text next to
 * the server's hostname.
 */
export function sanitizeInstanceName(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = [...v.replace(INVISIBLE, "").replace(/\s+/g, " ").trim()];
  return s.length ? s.slice(0, 60).join("") : undefined;
}

/** A username that a web page reported (save prompt): shown as data, at most 64 characters. */
export function displayUsername(v: string): string {
  return displayText(v, 64);
}
