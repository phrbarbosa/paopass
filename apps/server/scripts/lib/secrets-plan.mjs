// Decides whether setup may generate the instance secrets. OPAQUE_SERVER_SETUP must never be
// replaced on a live instance (every login would fail), so anything short of proof that this is
// a first deploy is either "keep", "confirm" (the operator types the hostname) or "fatal".

export const NEVER_ROTATE = "OPAQUE_SERVER_SETUP";

// eslint-disable-next-line no-control-regex -- strip ANSI colour codes from wrangler's output
const stripAnsi = (s) => String(s ?? "").replace(/\x1b\[[0-9;]*m/g, "");

/**
 * Names from `wrangler secret list --format json` ([{"name": "...", "type": "secret_text"}]),
 * or null when the output isn't exactly that.
 * @param {string} stdout
 * @returns {string[] | null}
 */
export function parseSecretNames(stdout) {
  let data;
  try {
    data = JSON.parse(stripAnsi(stdout));
  } catch {
    return null;
  }
  if (!Array.isArray(data)) return null;
  if (!data.every((s) => s && typeof s === "object" && typeof s.name === "string" && s.name)) return null;
  return data.map((s) => s.name);
}

/**
 * Did wrangler report that this Worker doesn't exist (API codes 10007/10090, wrangler 4.x
 * prints `Worker "<name>" not found.`)?
 * @param {string} output wrangler's stdout + stderr
 * @param {string} workerName
 */
export function workerNotFound(output, workerName) {
  const text = stripAnsi(output);
  const head = `Worker "${workerName}"`;
  for (let i = text.indexOf(head); i >= 0; i = text.indexOf(head, i + 1))
    if (/^(?: \(env: [^)\n]*\))? not found\./.test(text.slice(i + head.length, i + head.length + 200))) return true;
  return false;
}

/**
 * @param {{ status: number | null, stdout: string, stderr: string }} listing result of
 *   `wrangler secret list --format json`
 * @param {{ workerName: string, hadProdConfig: boolean }} ctx hadProdConfig: wrangler.production.jsonc
 *   existed before this run of setup
 * @returns {{ action: "keep" | "generate" | "confirm" | "fatal", reason: string }}
 */
export function secretsPlan(listing, { workerName, hadProdConfig }) {
  if (listing.status === 0) {
    const names = parseSecretNames(listing.stdout);
    if (!names)
      return { action: "fatal", reason: "could not parse `wrangler secret list --format json`; refusing to guess whether secrets exist" };
    if (names.includes(NEVER_ROTATE)) return { action: "keep", reason: `${NEVER_ROTATE} exists; keeping every secret` };
    return {
      action: "confirm",
      reason: `the Worker "${workerName}" exists but has no ${NEVER_ROTATE}`,
    };
  }
  if (workerNotFound(`${listing.stdout}\n${listing.stderr}`, workerName)) {
    if (!hadProdConfig) return { action: "generate", reason: `the Worker "${workerName}" doesn't exist yet (first deploy)` };
    return {
      action: "confirm",
      reason: `the Worker "${workerName}" wasn't found, but setup already ran here (wrangler.production.jsonc existed)`,
    };
  }
  return {
    action: "fatal",
    reason: "`wrangler secret list` failed; refusing to guess whether secrets exist (re-run setup when it works)",
  };
}
