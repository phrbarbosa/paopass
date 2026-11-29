/**
 * The challenge page: parameter validation, response headers and HTML. Pure functions, so the
 * rules can be unit-tested without a browser.
 */

export interface ChallengeEnv {
  /** Public origin of this page, e.g. https://verify.example.com. */
  CHALLENGE_ORIGIN: string;
  /** Origin of the web vault, the only web page allowed to frame this page. */
  PARENT_ORIGIN: string;
  /** Turnstile site key. */
  SITE_KEY: string;
}

export const ACTIONS = ["login", "register", "recover", "send"] as const;
export type Action = (typeof ACTIONS)[number];
export type Theme = "light" | "dark";
export type Lang = "pt" | "en";

export interface ChallengeParams {
  action: Action;
  /** Exact origin that receives the token (postMessage targetOrigin). */
  parent: string;
  theme: Theme;
  lang: Lang;
}

export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";
export const TURNSTILE_SCRIPT = `${TURNSTILE_ORIGIN}/turnstile/v0/api.js?render=explicit`;
/** An extension page: Chrome ids are 32 letters a-p, Firefox's are UUIDs. Lowercase only. */
const EXTENSION_PARENT = /^(chrome-extension|moz-extension):\/\/[a-z0-9-]+$/;
const SITE_KEY = /^[0-9A-Za-z_-]{10,100}$/;
const HSTS = "max-age=63072000; includeSubDomains; preload";

function parseOrigin(s: string): URL | null {
  try {
    const u = new URL(s);
    return u.origin === s ? u : null;
  } catch {
    return null;
  }
}

export const isLocalOrigin = (s: string) => {
  const u = parseOrigin(s);
  return !!u && u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
};
const isHttpsOrigin = (s: string) => parseOrigin(s)?.protocol === "https:";

/** Why this Worker must not serve the page, or null. */
export function configProblem(env: ChallengeEnv): string | null {
  const own = env.CHALLENGE_ORIGIN ?? "";
  const parent = env.PARENT_ORIGIN ?? "";
  if (!isHttpsOrigin(own) && !isLocalOrigin(own)) return "CHALLENGE_ORIGIN must be an https:// origin";
  if (!isHttpsOrigin(parent) && !isLocalOrigin(parent)) return "PARENT_ORIGIN must be an https:// origin";
  if (!SITE_KEY.test(env.SITE_KEY ?? "")) return "SITE_KEY is missing or malformed";
  return null;
}

/** Only this page's own hostname (a localhost origin, for development, accepts any). */
export function hostAllowed(env: ChallengeEnv, url: string): boolean {
  if (isLocalOrigin(env.CHALLENGE_ORIGIN)) return true;
  const want = parseOrigin(env.CHALLENGE_ORIGIN);
  return !!want && new URL(url).host.toLowerCase() === want.host.toLowerCase();
}

/**
 * Validates the query string. The parent is either the configured vault origin or an extension
 * page; anything else gets an error page and the script never runs, so no token is posted.
 */
export function parseParams(env: ChallengeEnv, search: URLSearchParams): ChallengeParams | null {
  const one = (k: string) => {
    const all = search.getAll(k);
    return all.length === 1 ? all[0]! : all.length === 0 ? undefined : null;
  };
  const action = one("action");
  const parent = one("parent");
  const theme = one("theme") ?? "light";
  const lang = one("lang") ?? "en";
  if (!action || !(ACTIONS as readonly string[]).includes(action)) return null;
  if (!parent || !(parent === env.PARENT_ORIGIN || EXTENSION_PARENT.test(parent))) return null;
  if (theme !== "light" && theme !== "dark") return null;
  if (lang !== "pt" && lang !== "en") return null;
  return { action: action as Action, parent, theme, lang };
}

/** frame-ancestors: the vault and extension pages (any extension: the id is not known in advance). */
export function contentSecurityPolicy(env: ChallengeEnv): string {
  return [
    "default-src 'none'",
    `script-src 'self' ${TURNSTILE_ORIGIN}`,
    `frame-src ${TURNSTILE_ORIGIN}`,
    "style-src 'self'",
    "img-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors ${env.PARENT_ORIGIN} chrome-extension: moz-extension:`,
  ].join("; ");
}

/**
 * Headers of every response. No X-Frame-Options: frame-ancestors decides who may frame it.
 * COEP require-corp lets the vault keep its own `Cross-Origin-Embedder-Policy: require-corp`
 * (a COEP document can only embed frames that declare COEP too). Turnstile's script and frame
 * send `Cross-Origin-Resource-Policy: cross-origin` and COEP themselves, so the widget still
 * loads (verified in Chromium and Firefox, apps/web/e2e-turnstile).
 */
export function securityHeaders(env: ChallengeEnv): Record<string, string> {
  return {
    "Content-Security-Policy": contentSecurityPolicy(env),
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
    "Cross-Origin-Resource-Policy": "cross-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
    ...(isHttpsOrigin(env.CHALLENGE_ORIGIN) ? { "Strict-Transport-Security": HSTS } : {}),
  };
}

const TEXT = {
  en: {
    title: "Security check",
    checking: "Checking your browser…",
    done: "Done.",
    failed: "The check didn't work. Close this window and try again.",
    expired: "The check expired. Checking again…",
    invalid: "This page only works when the password manager opens it.",
    unavailable: "The security check isn't set up correctly on this server.",
  },
  pt: {
    title: "Verificação de segurança",
    checking: "Verificando seu navegador…",
    done: "Pronto.",
    failed: "A verificação não funcionou. Feche esta janela e tente de novo.",
    expired: "A verificação expirou. Verificando de novo…",
    invalid: "Esta página só funciona quando o gerenciador de senhas a abre.",
    unavailable: "A verificação de segurança não está configurada corretamente neste servidor.",
  },
} as const;

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function shell(lang: Lang, theme: Theme, body: string): string {
  return `<!doctype html>
<html lang="${lang === "pt" ? "pt-BR" : "en"}" class="${theme}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex">
<title>${escape(TEXT[lang].title)}</title>
<link rel="stylesheet" href="/challenge.css">
</head>
<body>
${body}
</body>
</html>
`;
}

/** Language and theme for an error page, from whatever valid hints the query has. */
export function hints(search: URLSearchParams): { lang: Lang; theme: Theme } {
  return { lang: search.get("lang") === "pt" ? "pt" : "en", theme: search.get("theme") === "dark" ? "dark" : "light" };
}

export function errorPage(kind: "invalid" | "unavailable", h: { lang: Lang; theme: Theme }): string {
  return shell(h.lang, h.theme, `<main><p class="error" role="alert">${escape(TEXT[h.lang][kind])}</p></main>`);
}

export function challengePage(env: ChallengeEnv, p: ChallengeParams): string {
  const t = TEXT[p.lang];
  const data = {
    sitekey: env.SITE_KEY,
    action: p.action,
    parent: p.parent,
    theme: p.theme,
    // Turnstile's language codes.
    lang: p.lang === "pt" ? "pt-br" : "en",
    done: t.done,
    failed: t.failed,
    expired: t.expired,
    invalid: t.invalid,
  };
  const attrs = Object.entries(data)
    .map(([k, v]) => `data-${k}="${escape(v)}"`)
    .join(" ");
  return shell(
    p.lang,
    p.theme,
    `<main>
<div id="widget" ${attrs}></div>
<p id="status" role="status" aria-live="polite">${escape(t.checking)}</p>
</main>
<script src="${TURNSTILE_SCRIPT}"></script>
<script src="/challenge.js"></script>`,
  );
}

export const STYLES = `:root{color-scheme:light;--bg:#ffffff;--text:#1d2125;--muted:#5b636b;--error:#b3261e}
.dark{color-scheme:dark;--bg:#16191c;--text:#e8eaed;--muted:#a9b0b7;--error:#f2b8b5}
html,body{margin:0;background:var(--bg);color:var(--text);font:14px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{display:flex;flex-direction:column;align-items:center;gap:8px;padding:8px}
#widget{min-height:65px}
#status{margin:0;color:var(--muted);text-align:center}
.error{margin:0;color:var(--error);text-align:center}
`;
