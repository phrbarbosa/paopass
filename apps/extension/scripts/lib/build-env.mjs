// Build settings of an instance's own extension (pnpm run provision-extension), read from the
// environment by wxt.config.ts. Both are optional: without them the build is the generic one
// that asks for the server and never updates itself.

const isLocal = (u) => u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");

function parse(name, raw) {
  try {
    return new URL(raw);
  } catch {
    throw new Error(`${name} "${raw}" is not a URL`);
  }
}

/**
 * PAOPASS_SERVER: the instance the popup connects to without asking (it still shows it, and
 * "Change server" still works). An https origin; plain http only for localhost (test builds).
 * @param {string | undefined} raw
 * @returns {string | undefined} the origin
 */
export function bakedServer(raw) {
  const v = raw?.trim();
  if (!v) return undefined;
  const u = parse("PAOPASS_SERVER", v);
  if (u.protocol !== "https:" && !isLocal(u)) throw new Error(`PAOPASS_SERVER "${v}" must use https:// (plain http only for localhost)`);
  if (u.username || u.password || u.pathname !== "/" || u.search || u.hash || v.replace(/\/$/, "").toLowerCase() !== u.origin)
    throw new Error(`PAOPASS_SERVER "${v}" must be just the server's origin, like https://pass.example.com`);
  return u.origin;
}

/**
 * PAOPASS_GECKO_UPDATE_URL: browser_specific_settings.gecko.update_url of the Firefox build, the
 * update manifest the instance serves (https://<instance>/ext/firefox/updates.json). Firefox
 * only installs an update Mozilla signed for the same add-on ID, so the server that answers
 * this URL can hold an update back but not change the extension's code.
 * @param {string | undefined} raw
 * @returns {string | undefined}
 */
export function geckoUpdateUrl(raw) {
  const v = raw?.trim();
  if (!v) return undefined;
  const u = parse("PAOPASS_GECKO_UPDATE_URL", v);
  if (u.protocol !== "https:" || u.username || u.password)
    throw new Error(`PAOPASS_GECKO_UPDATE_URL "${v}" must be an https:// URL without credentials`);
  return u.href;
}
