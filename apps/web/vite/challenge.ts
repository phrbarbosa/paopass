/**
 * Bot protection (Cloudflare Turnstile) at build time.
 *
 * The vault frames the challenge page of its instance (apps/challenge), so its CSP must allow
 * exactly that origin in `frame-src` (`default-src 'none'` blocks every frame otherwise). The
 * origin comes from PAOPASS_CHALLENGE_ORIGIN; without it the CSP is left exactly as it is in
 * public/_headers. The same value is exposed to the app as `virtual:challenge`, so the vault only
 * ever frames the origin it was built for, whatever the server says.
 *
 * COEP stays `require-corp`: the challenge page sends COEP itself, and Turnstile's script and
 * frame send `Cross-Origin-Resource-Policy: cross-origin` (verified in apps/web/e2e-turnstile).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";

/** The validated origin, "" when unset; throws (fails the build) on anything but an origin. */
export function challengeOrigin(raw: string | undefined): string {
  const s = (raw ?? "").trim();
  if (!s) return "";
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new Error(`[challenge] PAOPASS_CHALLENGE_ORIGIN is not a URL: ${s}`);
  }
  const loopback = u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
  // Plain DNS names only: the value goes into the CSP, where "*" would be a wildcard.
  if (u.origin !== s || !/^[a-z0-9.-]+$/.test(u.hostname) || !(u.protocol === "https:" || loopback))
    throw new Error(
      `[challenge] PAOPASS_CHALLENGE_ORIGIN must be an https:// origin without a path, e.g. https://verify.example.com (got ${s})`,
    );
  return u.origin;
}

/** Adds `frame-src <origin>` to the vault's CSP in a _headers file (unchanged without an origin). */
export function withFrameSrc(headers: string, origin: string): string {
  if (!origin) return headers;
  let n = 0;
  const out = headers.replace(/^(\s*Content-Security-Policy:\s*)(.*)$/gm, (_m, head: string, csp: string) => {
    n++;
    if (/(^|;)\s*frame-src\b/.test(csp)) throw new Error("[challenge] _headers already has a frame-src directive");
    return `${head}${csp.replace(/;\s*frame-ancestors\b/, `; frame-src ${origin}; frame-ancestors`)}`;
  });
  if (n !== 1 || !out.includes(`frame-src ${origin};`))
    throw new Error("[challenge] expected exactly one CSP with frame-ancestors in _headers");
  return out;
}

export function challengePlugin(): Plugin {
  const origin = challengeOrigin(process.env.PAOPASS_CHALLENGE_ORIGIN);
  let outDir = "";
  return {
    name: "paopass-challenge",
    resolveId: (id) => (id === "virtual:challenge" ? "\0virtual:challenge" : null),
    load: (id) => (id === "\0virtual:challenge" ? `export default ${JSON.stringify(origin)};` : null),
    configResolved(c) {
      outDir = c.build.outDir;
    },
    // public/ (with _headers) is on disk by now; build-info hashes it later, in closeBundle.
    writeBundle() {
      const file = join(outDir, "_headers");
      if (!origin) return;
      let headers: string;
      try {
        headers = readFileSync(file, "utf8");
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
        throw e;
      }
      writeFileSync(file, withFrameSrc(headers, origin));
    },
  };
}
