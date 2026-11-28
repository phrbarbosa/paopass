/** TOTP (RFC 6238) / HOTP (RFC 4226) with otpauth:// parsing and Steam Guard support. */

export interface TotpParams {
  secret: Uint8Array;
  algorithm: "SHA-1" | "SHA-256" | "SHA-512";
  digits: number;
  period: number;
  issuer?: string;
  account?: string;
  steam?: boolean;
}

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEAM_CHARS = "23456789BCDFGHJKMNPQRTVWXY";

export function base32Decode(s: string): Uint8Array {
  const clean = s.toUpperCase().replace(/[\s=-]/g, "");
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const ch of clean) {
    const v = B32.indexOf(ch);
    if (v < 0) throw new Error("invalid base32 secret");
    acc = (acc << 5) | v;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
    }
  }
  if (out.length === 0) throw new Error("empty secret");
  return new Uint8Array(out);
}

/** Accepts `otpauth://totp/...`, `steam://SECRET`, or a bare base32 secret. */
export function parseTotp(input: string): TotpParams {
  const s = input.trim();
  if (s.toLowerCase().startsWith("steam://")) {
    return { secret: base32Decode(s.slice(8)), algorithm: "SHA-1", digits: 5, period: 30, steam: true };
  }
  if (!s.toLowerCase().startsWith("otpauth://")) {
    return { secret: base32Decode(s), algorithm: "SHA-1", digits: 6, period: 30 };
  }
  const u = new URL(s);
  if (u.host.toLowerCase() !== "totp") throw new Error("only TOTP is supported");
  const label = decodeURIComponent(u.pathname.replace(/^\//, ""));
  const [labelIssuer, account] = label.includes(":") ? label.split(/:(.*)/s) : [undefined, label];
  const q = u.searchParams;
  const secret = q.get("secret");
  if (!secret) throw new Error("missing secret");
  const alg = (q.get("algorithm") ?? "SHA1").toUpperCase().replace("-", "");
  const algorithm = alg === "SHA256" ? "SHA-256" : alg === "SHA512" ? "SHA-512" : "SHA-1";
  const issuer = q.get("issuer") ?? labelIssuer ?? undefined;
  const steam = q.get("encoder") === "steam" || issuer?.toLowerCase() === "steam";
  const digits = steam ? 5 : Number(q.get("digits") ?? 6);
  const period = Number(q.get("period") ?? 30);
  if (![5, 6, 7, 8].includes(digits) || !Number.isInteger(period) || period < 1 || period > 300) throw new Error("bad TOTP parameters");
  return { secret: base32Decode(secret), algorithm, digits, period, issuer, account: account?.trim() || undefined, steam };
}

export async function hotp(p: Omit<TotpParams, "period">, counter: number): Promise<string> {
  const msg = new Uint8Array(8);
  new DataView(msg.buffer).setBigUint64(0, BigInt(counter));
  const key = await crypto.subtle.importKey("raw", p.secret as Uint8Array<ArrayBuffer>, { name: "HMAC", hash: p.algorithm }, false, [
    "sign",
  ]);
  const h = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
  const off = h[h.length - 1]! & 0x0f;
  let code = ((h[off]! & 0x7f) << 24) | (h[off + 1]! << 16) | (h[off + 2]! << 8) | h[off + 3]!;
  if (p.steam) {
    let out = "";
    for (let i = 0; i < 5; i++) {
      out += STEAM_CHARS[code % STEAM_CHARS.length];
      code = Math.floor(code / STEAM_CHARS.length);
    }
    return out;
  }
  return String(code % 10 ** p.digits).padStart(p.digits, "0");
}

export async function totp(p: TotpParams, at = Date.now()): Promise<{ code: string; remaining: number }> {
  const step = Math.floor(at / 1000 / p.period);
  return { code: await hotp(p, step), remaining: p.period - (Math.floor(at / 1000) % p.period) };
}
