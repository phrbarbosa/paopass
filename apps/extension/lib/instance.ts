// eslint-disable-next-line no-control-regex -- stripping control characters is the point
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;

/**
 * Display name of the instance (GET /api/v1/instance -> { name }), shown only as text next to
 * the server's hostname. Control and bidirectional-override characters are removed so a name
 * cannot visually reorder or fake the hostname next to it.
 */
export function sanitizeInstanceName(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.replace(INVISIBLE, "").replace(/\s+/g, " ").trim();
  return s ? [...s].slice(0, 60).join("") : undefined;
}
