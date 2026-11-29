/**
 * Bot check (Cloudflare Turnstile) helpers shared by the web vault and the extension. The widget
 * runs on the instance's challenge page (apps/challenge), a separate origin framed by the client;
 * it posts its result to the parent with `postMessage`. No DOM types here: callers pass the
 * MessageEvent fields and their own frame's `contentWindow`.
 */

export type ChallengeMessage = { kind: "token"; token: string } | { kind: "error"; code: string } | { kind: "expired" };

/** Turnstile tokens are opaque; they go into a request header, so printable ASCII only. */
const TOKEN = /^[\x21-\x7e]{1,2048}$/;

/**
 * A message from the challenge frame, or null. Accepted only from that frame (`source` is the
 * frame's window) on the expected origin, and only in one of the shapes the challenge page posts.
 */
export function readChallengeMessage(
  e: { origin: string; source: unknown; data: unknown },
  origin: string,
  frame: unknown,
): ChallengeMessage | null {
  if (e.origin !== origin || !frame || e.source !== frame) return null;
  const d = e.data as { type?: unknown; token?: unknown; code?: unknown } | null;
  if (!d || typeof d !== "object") return null;
  if (d.type === "paopass-challenge" && typeof d.token === "string" && TOKEN.test(d.token)) return { kind: "token", token: d.token };
  if (d.type === "paopass-challenge-error")
    return { kind: "error", code: typeof d.code === "string" ? d.code.replace(/[^\w-]/g, "").slice(0, 32) : "" };
  if (d.type === "paopass-challenge-expired") return { kind: "expired" };
  return null;
}

/** URL of the challenge page; `parent` is the caller's own origin (where the token is posted). */
export function challengeUrl(o: { origin: string; action: string; parent: string; theme: "light" | "dark"; lang: "pt" | "en" }): string {
  const u = new URL("/", o.origin);
  u.search = new URLSearchParams({ action: o.action, parent: o.parent, theme: o.theme, lang: o.lang }).toString();
  return u.href;
}
