/**
 * Minimal History-API router. Routes are plain paths (/items, /settings/security…) so Back,
 * refresh and deep links work. Item ids are random UUIDs, safe in the URL; search terms and item
 * titles are never put in the URL (they would end up in browser history).
 */
export const route = $state({ path: location.pathname, query: new URLSearchParams(location.search) });

function sync() {
  route.path = location.pathname;
  route.query = new URLSearchParams(location.search);
}

/** A screen with unsaved changes registers a guard; it may ask before leaving. */
let guard: (() => Promise<boolean>) | null = null;
export function setLeaveGuard(g: (() => Promise<boolean>) | null) {
  guard = g;
}

let current = location.pathname + location.search;
addEventListener("popstate", () => {
  const target = location.pathname + location.search;
  if (!guard) {
    current = target;
    sync();
    return;
  }
  // Undo the browser's move until the guard agrees.
  history.pushState(null, "", current);
  void guard().then((ok) => {
    if (!ok) return;
    guard = null;
    history.replaceState(null, "", target);
    current = target;
    sync();
  });
});

export async function navigate(to: string, opts: { replace?: boolean; force?: boolean } = {}): Promise<void> {
  const url = new URL(to, location.origin);
  if (url.origin !== location.origin) throw new Error("cross-origin navigation");
  const next = url.pathname + url.search;
  if (next === location.pathname + location.search) return;
  if (guard && !opts.force) {
    if (!(await guard())) return;
    guard = null;
  }
  if (opts.replace) history.replaceState(null, "", next);
  else history.pushState(null, "", next);
  current = next;
  sync();
}

/** Build a path with query params (undefined/empty values are dropped). */
export function href(path: string, q: Record<string, string | undefined | null> = {}): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `${path}?${s}` : path;
}

/** onclick handler for <a href> links: client-side navigation for plain left clicks. */
export function link(e: MouseEvent) {
  const a = (e.currentTarget as HTMLElement).closest("a");
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target) return;
  const url = new URL(a.href);
  if (url.origin !== location.origin) return;
  e.preventDefault();
  void navigate(url.pathname + url.search);
}

/** Match "/settings/:section" style patterns. */
export function match(pattern: string, path = route.path): Record<string, string> | null {
  const a = pattern.split("/").filter(Boolean);
  const b = path.split("/").filter(Boolean);
  if (a.length !== b.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i]!.startsWith(":")) {
      try {
        params[a[i]!.slice(1)] = decodeURIComponent(b[i]!);
      } catch {
        return null; // malformed escape in a crafted link: treat as "no match" (404 page)
      }
    } else if (a[i] !== b[i]) return null;
  }
  return params;
}
