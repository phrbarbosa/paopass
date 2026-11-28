/**
 * Which saved logins may be offered/filled on a page. Conservative by design:
 *  - only http(s) pages;
 *  - default rule is "same registrable domain" (eTLD+1 via the Public Suffix List), so
 *    login.example.com matches example.com but evil-example.com and example.com.evil.io do not;
 *  - an item saved for https never matches an http page (no downgrade);
 *  - IP addresses and localhost must match exactly by host.
 */
import { parse } from "tldts";
import type { LoginItem, UrlMatch } from "./model.ts";

export interface ParsedPage {
  url: URL;
  host: string;
  domain: string | null;
}

function parsePage(u: string): ParsedPage | null {
  let url: URL;
  try {
    url = new URL(u.includes("://") ? u : `https://${u}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const p = parse(url.hostname, { allowPrivateDomains: true });
  const domain = p.isIp || url.hostname === "localhost" ? null : p.domain;
  return { url, host: url.hostname.toLowerCase(), domain: domain?.toLowerCase() ?? null };
}

export function urlMatches(saved: string, rule: UrlMatch | undefined, page: string): boolean {
  const r = rule ?? "domain";
  if (r === "never") return false;
  const s = parsePage(saved);
  const p = parsePage(page);
  if (!s || !p) return false;
  if (s.url.protocol === "https:" && p.url.protocol !== "https:") return false;
  switch (r) {
    case "exact":
      return s.url.href === p.url.href;
    case "startsWith":
      return p.url.href.startsWith(s.url.href);
    case "host":
      return s.host === p.host && (s.url.port || "") === (p.url.port || "");
    case "domain":
      if (!s.domain || !p.domain) return s.host === p.host && (s.url.port || "") === (p.url.port || "");
      return s.domain === p.domain;
  }
}

export function loginMatches(item: LoginItem, page: string): boolean {
  return (item.urls ?? []).some((u) => urlMatches(u.url, u.match, page));
}

/** Registrable domain for display/grouping ("accounts.google.com" → "google.com"). */
export function registrableDomain(u: string): string | null {
  return parsePage(u)?.domain ?? parsePage(u)?.host ?? null;
}
