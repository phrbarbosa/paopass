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

/** What "Use here" does with the tab's page (see `linkPlan`). */
export type LinkPlan =
  | { error: "err.linkHttp" | "err.notForSite" | "err.expired" }
  | { linked: true }
  | { confirm: LinkAsk }
  | { add: { url: string; match: "host" } };

/**
 * The "Use here" question. `page` is the exact host that would be linked (with its port, if not
 * the default); `domain` is its registrable domain, only when that differs, shown as context.
 */
export interface LinkAsk {
  page: string;
  domain?: string;
  origin: string;
  saved: string[];
  vault?: string;
}

/**
 * "Use here": add the tab's origin to a login so it matches from now on. Only https pages, and
 * never silently: the popup first shows the page's host (and the domains already saved, or that
 * none is), because the same name under another suffix is exactly what look-alike phishing uses.
 * The confirmation carries the origin it was shown for; if the tab is somewhere else by the time
 * it comes back, nothing is linked. A link always covers this host only, never the whole domain.
 */
export function linkPlan(o: {
  /** The tab's URL, from the browser. */
  pageUrl: string | undefined;
  /** The login already matches the page. */
  matches: boolean;
  /** Domains the login is saved for (`savedDomains`). */
  saved: string[];
  /** Name of the shared vault the login is in. */
  vault?: string;
  /** Origin the person confirmed, as returned in `confirm.origin`. */
  confirmOrigin?: string;
}): LinkPlan {
  const u = parse(o.pageUrl);
  if (u?.protocol === "http:") return { error: "err.linkHttp" };
  if (u?.protocol !== "https:") return { error: "err.notForSite" };
  if (o.matches) return { linked: true };
  if (o.confirmOrigin === undefined) {
    const domain = siteOf(u.href);
    return {
      confirm: {
        page: u.host,
        ...(domain && domain !== u.hostname ? { domain } : {}),
        origin: u.origin,
        saved: o.saved,
        ...(o.vault ? { vault: o.vault } : {}),
      },
    };
  }
  if (o.confirmOrigin !== u.origin) return { error: "err.expired" };
  return { add: { url: u.origin, match: "host" } };
}

/** Submitted logins considered per tab and minute (each one is compared with the vault). */
export const SUBMITS_PER_MINUTE = 3;

/**
 * Sliding-window limit on reported login submissions. Returns the timestamps to keep and
 * whether this one is allowed; a refused attempt is not recorded, so a page that keeps trying
 * stays refused only until its earlier attempts age out.
 */
export function admitSubmit(
  times: readonly number[],
  now: number,
  max = SUBMITS_PER_MINUTE,
  windowMs = 60_000,
): { ok: boolean; times: number[] } {
  const recent = times.filter((t) => now - t < windowMs && t <= now);
  if (recent.length >= max) return { ok: false, times: recent };
  return { ok: true, times: [...recent, now] };
}

/** Which frame a popup / shortcut fill goes to: one frame, never every allowed one. */
export function pickFillFrame<T extends { frameId: number; hasLogin: boolean; focused: boolean }>(frames: readonly T[]): T | undefined {
  return (
    frames.find((f) => f.focused && f.hasLogin) ??
    frames.find((f) => f.frameId === 0 && f.hasLogin) ??
    [...frames].sort((a, b) => a.frameId - b.frameId).find((f) => f.hasLogin)
  );
}

/** What the "save or update?" offer needs from each login that matches the page. */
export interface UpdateCandidate {
  id: string;
  shared: boolean;
  username: string;
  password?: string;
}

/**
 * The login a submitted form would update. Logins in the user's own vault come first: a member
 * of a shared vault can plant a login for any site there under the victim's username, and an
 * offer that quietly picks it would move the real password into that vault. When the only match
 * is shared, the caller names the vault in the prompt.
 */
export function updateTarget<T extends UpdateCandidate>(logins: T[], username: string): T | undefined {
  const ordered = [...logins].sort((a, b) => Number(a.shared) - Number(b.shared));
  return ordered.find((l) => l.username === username || (!username && logins.length === 1));
}
