/**
 * Whether this server is still waiting for its first account (GET /instance → `setup`: the
 * bootstrap token is configured and nobody has signed up). Then the Welcome screen opens on
 * "Create account" with the setup token field. Any failure reads as false: the screen simply
 * opens on "Sign in" as usual.
 */
export async function awaitingOwner(baseUrl: string, f: typeof fetch = (...a) => fetch(...a)): Promise<boolean> {
  try {
    const r = await f(`${baseUrl}/instance`, { credentials: "omit", cache: "no-store" });
    if (!r.ok) return false;
    const d: unknown = await r.json();
    return typeof d === "object" && d !== null && (d as { setup?: unknown }).setup === true;
  } catch {
    return false;
  }
}
