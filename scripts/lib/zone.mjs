// The DNS zone of an instance hostname: its registrable domain per the Public Suffix List
// (pass.example.com.br → example.com.br, not com.br), or an explicit --zone.
import { createRequire } from "node:module";

// tldts is a dependency of packages/core (same lockfile-pinned copy the vault uses).
const { getDomain } = createRequire(new URL("../../packages/core/package.json", import.meta.url))("tldts");

/**
 * @param {string} host
 * @param {string} [override] value of --zone
 */
export function zoneOf(host, override) {
  if (override) {
    const zone = override.toLowerCase().replace(/\.$/, "");
    if (host !== zone && !host.endsWith(`.${zone}`)) throw new Error(`${host} is not inside the zone ${zone}`);
    return zone;
  }
  const zone = getDomain(host, { allowPrivateDomains: false });
  if (!zone) throw new Error(`can't tell the DNS zone of ${host}: pass --zone <zone>`);
  return zone;
}
