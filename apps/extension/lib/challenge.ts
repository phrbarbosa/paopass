/**
 * Which bot-check page (Cloudflare Turnstile, apps/challenge) the popup may frame for a server.
 *
 * The manifest CSP can only say `frame-src https:` (the challenge origin is known at runtime), so
 * the origin a server names in `challenge_required` is checked here: same scheme as the server,
 * and the same registrable domain (Public Suffix List incl. private suffixes), e.g.
 * verify.example.com for pass.example.com. A server can't make the popup frame some other site.
 */
import { registrableDomain } from "@paopass/core";

export function challengeAllowed(challengeOrigin: string, serverUrl: string): boolean {
  let c: URL;
  let s: URL;
  try {
    c = new URL(challengeOrigin);
    s = new URL(serverUrl);
  } catch {
    return false;
  }
  if (c.origin !== challengeOrigin || c.origin === s.origin || c.protocol !== s.protocol) return false;
  if (c.protocol !== "https:" && !(c.protocol === "http:" && c.hostname === "localhost")) return false;
  const a = registrableDomain(c.origin);
  return !!a && a === registrableDomain(s.origin);
}
