/** Byte helpers. No dependencies; safe in browsers, extensions and Workers. */

export type Bytes = Uint8Array<ArrayBuffer>;

const te = new TextEncoder();
const td = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });

export function utf8(s: string): Bytes {
  return te.encode(s) as Bytes;
}

export function fromUtf8(b: Uint8Array): string {
  return td.decode(b);
}

export function concat(...parts: Uint8Array[]): Bytes {
  let len = 0;
  for (const p of parts) len += p.length;
  const out = new Uint8Array(len);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

export function u32be(n: number): Bytes {
  if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) throw new RangeError("u32 out of range");
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, false);
  return b;
}

/** Length-prefixed UTF-8 string (u32be length ‖ bytes). Injective encoding for AAD/signatures. */
export function lp(s: string | Uint8Array): Bytes {
  const b = typeof s === "string" ? utf8(s) : s;
  return concat(u32be(b.length), b);
}

export function randomBytes(n: number): Bytes {
  const b = new Uint8Array(n);
  // getRandomValues is capped at 65,536 bytes per call.
  for (let i = 0; i < n; i += 65536) crypto.getRandomValues(b.subarray(i, Math.min(n, i + 65536)));
  return b;
}

/** Constant-time comparison for equal-length inputs; returns false on length mismatch. */
export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

const B64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const B64URL_REV = (() => {
  const r = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64URL.length; i++) r[B64URL.charCodeAt(i)] = i;
  return r;
})();

/** Unpadded base64url (RFC 4648 §5). */
export function b64u(b: Uint8Array): string {
  let out = "";
  let i = 0;
  for (; i + 2 < b.length; i += 3) {
    const n = (b[i]! << 16) | (b[i + 1]! << 8) | b[i + 2]!;
    out += B64URL[n >> 18]! + B64URL[(n >> 12) & 63]! + B64URL[(n >> 6) & 63]! + B64URL[n & 63]!;
  }
  if (i < b.length) {
    const rem = b.length - i;
    const n = (b[i]! << 16) | (rem === 2 ? b[i + 1]! << 8 : 0);
    out += B64URL[n >> 18]! + B64URL[(n >> 12) & 63]!;
    if (rem === 2) out += B64URL[(n >> 6) & 63]!;
  }
  return out;
}

export function fromB64u(s: string): Bytes {
  if (s.length % 4 === 1) throw new Error("invalid base64url length");
  const out = new Uint8Array(Math.floor((s.length * 3) / 4));
  let o = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const v = c < 128 ? B64URL_REV[c]! : -1;
    if (v < 0) throw new Error("invalid base64url character");
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 0xff;
    }
  }
  // Reject non-canonical encodings (non-zero trailing bits).
  if (bits > 0 && (acc & ((1 << bits) - 1)) !== 0) throw new Error("non-canonical base64url");
  return out.subarray(0, o) as Bytes;
}

/**
 * Standard, padded base64 (RFC 4648 §4). Used only for attachment files inside exports, so that
 * `base64 -d` and every language's default decoder read them; everything else is base64url.
 */
export function b64(b: Uint8Array): string {
  const parts: string[] = [];
  // 3 · 2^14 bytes per chunk: a multiple of 3 (no padding mid-stream) and safe for fromCharCode.
  for (let i = 0; i < b.length; i += 49152) parts.push(btoa(String.fromCharCode(...b.subarray(i, i + 49152))));
  return parts.join("");
}

const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

/** Strict decoder for `b64`: rejects whitespace, base64url characters, bad padding, non-canonical input. */
export function fromB64(s: string): Bytes {
  if (s.length % 4 !== 0 || !B64_RE.test(s)) throw new Error("invalid base64");
  const out = new Uint8Array((s.length / 4) * 3 - (s.endsWith("==") ? 2 : s.endsWith("=") ? 1 : 0));
  for (let i = 0, o = 0; i < s.length; i += 65536) {
    const bin = atob(s.slice(i, i + 65536));
    for (let j = 0; j < bin.length; j++) out[o++] = bin.charCodeAt(j);
  }
  // atob ignores non-zero trailing bits ("AB==" → 0x00): re-encode the last group to refuse them.
  const tail = out.length - (s.length / 4 - 1) * 3;
  if (s.length && b64(out.subarray(out.length - tail)) !== s.slice(-4)) throw new Error("non-canonical base64");
  return out;
}

export function hex(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += x.toString(16).padStart(2, "0");
  return s;
}
