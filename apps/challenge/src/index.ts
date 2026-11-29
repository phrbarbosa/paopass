/**
 * paopass-challenge: serves the Cloudflare Turnstile widget on an origin of its own.
 *
 *   GET /              the page (query: action, parent, theme, lang)
 *   GET /challenge.js  its script
 *   GET /challenge.css its styles
 *   anything else      404
 *
 * No bindings, no storage, no logging of parameters. The token it produces is verified by the
 * main PaoPass Worker (apps/server/src/lib/challenge.ts), not here.
 */
import script from "./browser/challenge.js";
import {
  STYLES,
  challengePage,
  configProblem,
  errorPage,
  hints,
  hostAllowed,
  parseParams,
  securityHeaders,
  type ChallengeEnv,
} from "./page.ts";

function respond(env: ChallengeEnv, status: number, body: string | null, type?: string): Response {
  const headers = new Headers(securityHeaders(env));
  if (type) headers.set("Content-Type", type);
  return new Response(body, { status, headers });
}

export async function handle(req: Request, env: ChallengeEnv): Promise<Response> {
  const url = new URL(req.url);
  if (!hostAllowed(env, req.url)) return respond(env, 421, "misdirected request\n", "text/plain; charset=utf-8");
  if (req.method !== "GET" && req.method !== "HEAD") {
    const r = respond(env, 405, "method not allowed\n", "text/plain; charset=utf-8");
    r.headers.set("Allow", "GET, HEAD");
    return r;
  }
  const html = "text/html; charset=utf-8";
  switch (url.pathname) {
    case "/": {
      if (configProblem(env)) return respond(env, 503, errorPage("unavailable", hints(url.searchParams)), html);
      const p = parseParams(env, url.searchParams);
      if (!p) return respond(env, 400, errorPage("invalid", hints(url.searchParams)), html);
      return respond(env, 200, challengePage(env, p), html);
    }
    case "/challenge.js":
      return respond(env, 200, script, "text/javascript; charset=utf-8");
    case "/challenge.css":
      return respond(env, 200, STYLES, "text/css; charset=utf-8");
    default:
      return respond(env, 404, "not found\n", "text/plain; charset=utf-8");
  }
}

export default {
  fetch: (req, env) => handle(req, env),
} satisfies ExportedHandler<ChallengeEnv>;
