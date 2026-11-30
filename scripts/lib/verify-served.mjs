// Compares what an instance serves with a build you trust (a release, or your own reproducible
// build of the same commit and brand). Used by `pnpm run verify-served`.

/** The URL path an instance serves a build file at: index.html files are served as their folder. */
export function servedPath(name) {
  return name.replace(/(^|\/)index\.html$/, "$1");
}

/** Files of a build to compare: everything build-info.json lists, except Cloudflare's _headers. */
export function filesToCheck(buildInfo) {
  const files = buildInfo && typeof buildInfo === "object" ? buildInfo.files : null;
  if (!files || typeof files !== "object") throw new Error("build-info.json has no `files` list");
  const list = Object.entries(files).filter(([name, hash]) => name !== "_headers" && typeof hash === "string");
  if (!list.length) throw new Error("build-info.json lists no files");
  return list.map(([name, hash]) => ({ name, hash }));
}

/**
 * @param {{name: string, hash: string}[]} expected
 * @param {(name: string) => Promise<string | null>} servedHash SHA-256 hex of the served file, or null when it can't be fetched
 * @returns {Promise<{checked: number, differ: string[], missing: string[]}>}
 */
export async function compareServed(expected, servedHash) {
  const differ = [];
  const missing = [];
  for (const { name, hash } of expected) {
    const got = await servedHash(name);
    if (got === null) missing.push(name);
    // Public hashes of public files: a timing difference reveals nothing.
    // eslint-disable-next-line security/detect-possible-timing-attacks
    else if (got !== hash) differ.push(name);
  }
  return { checked: expected.length, differ, missing };
}
