/**
 * When may a frame receive a secret? Pure functions (unit-tested), used by the background
 * before it sends any fill payload to a content script.
 *
 *  - The frame's own URL must match the item (checked by the caller with `loginMatches`).
 *  - The frame must be the top frame, or be same-site (eTLD+1) with the top-level page: a
 *    hostile page that embeds the real login page in an iframe must not get a silent fill.
 *  - Plain-http pages (other than localhost) can be read or altered by the network.
 * The last two only require an explicit confirmation; a non-matching frame is never filled.
 */
import { registrableDomain } from "@paopass/core/items/match";

export type ConfirmReason = "crossSite" | "insecure";
export type FillDecision = { allow: true } | { allow: false; confirm: ConfirmReason } | { allow: false; deny: "noMatch" | "badUrl" };

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function isLocalHost(hostname: string): boolean {
  return LOCAL_HOSTS.has(hostname) || hostname.endsWith(".localhost");
}

function parse(u: string | undefined): URL | null {
  if (!u) return null;
  try {
    const url = new URL(u);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

export function isInsecure(u: URL): boolean {
  return u.protocol === "http:" && !isLocalHost(u.hostname);
}

/** Registrable domain (eTLD+1), or the exact host for IPs/localhost. */
export function siteOf(u: string): string | null {
  return registrableDomain(u)?.toLowerCase() ?? null;
}

export function sameSite(a: string, b: string): boolean {
  const sa = siteOf(a);
  return !!sa && sa === siteOf(b);
}

export interface FrameContext {
  /** URL of the frame that would be filled. */
  frameUrl: string;
  /** URL of the tab's top-level document (undefined if unknown). */
  topUrl: string | undefined;
  isTop: boolean;
  /** Whether the item is saved for `frameUrl` (logins); `true` for cards and identities. */
  matches: boolean;
}

export function fillDecision(c: FrameContext): FillDecision {
  const frame = parse(c.frameUrl);
  if (!frame) return { allow: false, deny: "badUrl" };
  if (!c.matches) return { allow: false, deny: "noMatch" };
  const top = c.isTop ? frame : parse(c.topUrl);
  if (!c.isTop && (!top || !sameSite(frame.href, top.href))) return { allow: false, confirm: "crossSite" };
  if (isInsecure(frame) || (top && isInsecure(top))) return { allow: false, confirm: "insecure" };
  return { allow: true };
}

/** Cards and identities are typically filled inside a payment provider's cross-site iframe. */
export function fillDecisionNoSite(c: Omit<FrameContext, "matches">): FillDecision {
  const frame = parse(c.frameUrl);
  if (!frame) return { allow: false, deny: "badUrl" };
  const top = c.isTop ? frame : parse(c.topUrl);
  if (isInsecure(frame) || (top && isInsecure(top))) return { allow: false, confirm: "insecure" };
  return { allow: true };
}

/** Allowed after confirmation? (Only `confirm` decisions can be overridden by the user.) */
export function allowedWith(d: FillDecision, confirmed: boolean): boolean {
  return d.allow || (confirmed && "confirm" in d);
}
