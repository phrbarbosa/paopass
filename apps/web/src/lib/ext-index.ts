/**
 * /ext/index.json: the extension packages this instance hands out (`pnpm run
 * provision-extension`). It comes from the same server as the vault, so it is read strictly:
 * links only ever point at a package name on this site, and anything malformed is dropped.
 * The hashes it lists are what to compare with your own build; on their own they prove nothing,
 * since whoever controls the server also writes this file.
 */
export interface ExtPackage {
  name: string;
  /** Same-origin path, e.g. /ext/paopass-0.2.0.3.xpi */
  href: string;
  sha256: string;
  size: number;
}
export interface ExtIndex {
  version: string;
  /** Full commit hash, or "" when missing or malformed. */
  commit: string;
  dirty: boolean;
  builtAt: string;
  /** Origin baked into these builds, or "". */
  server: string;
  geckoId: string;
  firefox?: ExtPackage & { signed: boolean };
  chrome?: ExtPackage;
}

const isVersion = (s: string) => {
  const parts = s.split(".");
  return parts.length <= 4 && parts.every((n) => /^\d{1,9}$/.test(n));
};
const SHA256 = /^[0-9a-f]{64}$/;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function pkg(f: unknown, name: string): ExtPackage | undefined {
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- anchored, fixed-length character class: linear time
  if (!isObj(f) || f.name !== name || typeof f.sha256 !== "string" || !SHA256.test(f.sha256)) return undefined;
  const size = typeof f.size === "number" && Number.isSafeInteger(f.size) && f.size >= 0 ? f.size : 0;
  return { name, href: `/ext/${name}`, sha256: f.sha256, size };
}

export function parseExtIndex(v: unknown): ExtIndex | null {
  if (!isObj(v) || typeof v.version !== "string" || !isVersion(v.version) || !Array.isArray(v.files)) return null;
  const version = v.version;
  const files: unknown[] = v.files;
  const of = (browser: string) => files.find((f: unknown) => isObj(f) && f.browser === browser);
  const ff = of("firefox");
  const firefoxPkg = pkg(ff, `paopass-${version}.xpi`);
  const chrome = pkg(of("chrome"), `paopass-${version}-chrome.zip`);
  if (!firefoxPkg && !chrome) return null;
  let server = "";
  if (typeof v.server === "string")
    try {
      const u = new URL(v.server);
      if (u.protocol === "https:" && u.origin === v.server) server = u.origin;
    } catch {
      /* not shown */
    }
  return {
    version,
    commit: typeof v.commit === "string" && /^[0-9a-f]{40}$/.test(v.commit) ? v.commit : "",
    dirty: v.dirty === true,
    builtAt: typeof v.builtAt === "string" && !Number.isNaN(Date.parse(v.builtAt)) ? v.builtAt : "",
    server,
    geckoId: typeof v.geckoId === "string" && /^[\w.@{}+-]{1,80}$/.test(v.geckoId) ? v.geckoId : "",
    ...(firefoxPkg ? { firefox: { ...firefoxPkg, signed: isObj(ff) && ff.signed === true } } : {}),
    ...(chrome ? { chrome } : {}),
  };
}

/** Fetch this instance's /ext/index.json; null when it has none (the SPA answers with HTML). */
export async function loadExtIndex(): Promise<ExtIndex | null> {
  try {
    const r = await fetch("/ext/index.json", { cache: "no-cache", credentials: "omit" });
    if (!r.ok || !(r.headers.get("content-type") ?? "").includes("application/json")) return null;
    return parseExtIndex(await r.json());
  } catch {
    return null;
  }
}
