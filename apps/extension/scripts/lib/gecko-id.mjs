// Firefox add-on ID (browser_specific_settings.gecko.id). addons.mozilla.org requires it to be
// unique across ALL developers, so the default paopass@paopass.dev (reserved for an official
// listing) can only be signed by one account in the world. Every operator who signs their own
// unlisted build gets an ID of their own, generated once and kept in apps/extension/.gecko-id.
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const DEFAULT_GECKO_ID = "paopass@paopass.dev";

/** The two forms AMO accepts: a {GUID}, or an e-mail-like name@domain. */
export const isGeckoId = (id) =>
  /^\{[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\}$/i.test(id) || /^[a-z0-9._+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(id);

function check(id, where) {
  if (!isGeckoId(id)) throw new Error(`${where}: "${id}" is not a Firefox add-on ID ({GUID} or name@domain)`);
  if (id === DEFAULT_GECKO_ID) throw new Error(`${where}: ${DEFAULT_GECKO_ID} is reserved for the official listing; use an ID of your own`);
  return id;
}

/**
 * PAOPASS_GECKO_ID if set, else the ID stored in `file`, else a new {GUID} written there once.
 * @param {{ file: string, env?: Record<string, string | undefined> }} o
 * @returns {{ id: string, created: boolean, source: string }}
 */
export function operatorGeckoId({ file, env = process.env }) {
  if (env.PAOPASS_GECKO_ID)
    return { id: check(env.PAOPASS_GECKO_ID.trim(), "PAOPASS_GECKO_ID"), created: false, source: "PAOPASS_GECKO_ID" };
  // Read, or create exclusively: no exists-then-open window (another run may create it meanwhile).
  for (;;) {
    try {
      return { id: check(readFileSync(file, "utf8").trim(), file), created: false, source: file };
    } catch (e) {
      if (e?.code !== "ENOENT") throw e;
    }
    const id = `{${randomUUID()}}`;
    mkdirSync(dirname(file), { recursive: true });
    try {
      writeFileSync(file, `${id}\n`, { mode: 0o644, flag: "wx" });
      return { id, created: true, source: file };
    } catch (e) {
      if (e?.code !== "EEXIST") throw e;
    }
  }
}
