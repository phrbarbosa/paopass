/** Password health: reuse detection and Have I Been Pwned k-anonymity checks (client-side). */
import type { ItemPayload } from "./model.ts";

export interface HealthItem {
  id: string;
  payload: ItemPayload;
}

function passwordOf(p: ItemPayload): string | undefined {
  return p.type === "login" || p.type === "wifi" ? p.password || undefined : undefined;
}

/** Groups of item ids that share the same password (only groups with 2+ items). */
export function findReused(items: HealthItem[]): string[][] {
  const by = new Map<string, string[]>();
  for (const i of items) {
    const pw = passwordOf(i.payload);
    if (!pw) continue;
    by.set(pw, [...(by.get(pw) ?? []), i.id]);
  }
  return [...by.values()].filter((g) => g.length > 1);
}

async function sha1Hex(s: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(s)));
  return [...d]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

/**
 * How many times a password appears in known breaches. Only the first 5 hex chars of its
 * SHA-1 leave the device (k-anonymity), with response padding enabled.
 */
export async function pwnedCount(password: string, f: typeof fetch = fetch): Promise<number> {
  const h = await sha1Hex(password);
  const res = await f(`https://api.pwnedpasswords.com/range/${h.slice(0, 5)}`, { headers: { "Add-Padding": "true" } });
  if (!res.ok) throw new Error(`HIBP ${res.status}`);
  const suffix = h.slice(5);
  for (const line of (await res.text()).split("\n")) {
    const [s, n] = line.trim().split(":");
    if (s === suffix) return Number(n) || 0;
  }
  return 0;
}

/** Cheap strength estimate used for list badges; the UI may refine with zxcvbn. */
export function quickStrength(pw: string): 0 | 1 | 2 | 3 | 4 {
  if (pw.length < 8) return 0;
  let classes = 0;
  if (/[a-z]/.test(pw)) classes++;
  if (/[A-Z]/.test(pw)) classes++;
  if (/\d/.test(pw)) classes++;
  if (/[^A-Za-z0-9]/.test(pw)) classes++;
  const unique = new Set(pw).size;
  const bits = pw.length * Math.log2([0, 26, 52, 62, 90][classes]!) * Math.min(1, unique / Math.max(6, pw.length * 0.6));
  if (/^(password|senha|123456|qwerty|abc123|letmein|admin)/i.test(pw)) return 0;
  return bits < 36 ? 1 : bits < 60 ? 2 : bits < 80 ? 3 : 4;
}
