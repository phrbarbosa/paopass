/** Password and passphrase generation with a CSPRNG and unbiased (rejection) sampling. */
import { EFF_LARGE } from "./wordlist-en.ts";

const LOWER = "abcdefghijklmnopqrstuvwxyz";
const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const DIGITS = "0123456789";
const SYMBOLS = "!@#$%^&*-_=+?.:;,~";
const AMBIGUOUS = /[Il1O0o|`'"]/g;

/** Uniform integer in [0, n). */
export function randomInt(n: number): number {
  if (!Number.isInteger(n) || n <= 0 || n > 2 ** 32) throw new RangeError("n out of range");
  const limit = Math.floor(2 ** 32 / n) * n;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0]! < limit) return buf[0]! % n;
  }
}

export interface PasswordOptions {
  length: number;
  lower?: boolean;
  upper?: boolean;
  digits?: boolean;
  symbols?: boolean;
  avoidAmbiguous?: boolean;
}

export function generatePassword(o: PasswordOptions): string {
  const sets = [
    o.lower !== false ? LOWER : "",
    o.upper !== false ? UPPER : "",
    o.digits !== false ? DIGITS : "",
    o.symbols ? SYMBOLS : "",
  ]
    .map((s) => (o.avoidAmbiguous ? s.replace(AMBIGUOUS, "") : s))
    .filter(Boolean);
  if (sets.length === 0) throw new Error("select at least one character set");
  if (o.length < sets.length || o.length > 256) throw new RangeError("invalid length");
  const all = sets.join("");
  // Retry until every selected set is represented (keeps the distribution uniform over valid outputs).
  for (;;) {
    let s = "";
    for (let i = 0; i < o.length; i++) s += all[randomInt(all.length)];
    if (sets.every((set) => [...s].some((ch) => set.includes(ch)))) return s;
  }
}

export interface PassphraseOptions {
  words: number;
  separator?: string;
  capitalize?: boolean;
  includeNumber?: boolean;
}

export function generatePassphrase(o: PassphraseOptions): string {
  if (o.words < 3 || o.words > 20) throw new RangeError("3–20 words");
  const words = Array.from({ length: o.words }, () => EFF_LARGE[randomInt(EFF_LARGE.length)]!);
  const out = o.capitalize ? words.map((w) => w[0]!.toUpperCase() + w.slice(1)) : words;
  if (o.includeNumber) {
    const i = randomInt(out.length);
    out[i] = out[i]! + String(randomInt(10));
  }
  return out.join(o.separator ?? "-");
}

/** Entropy in bits of a generated secret (for the strength meter). */
export function passwordEntropy(o: PasswordOptions): number {
  const n = [o.lower !== false && 26, o.upper !== false && 26, o.digits !== false && 10, o.symbols && SYMBOLS.length]
    .filter((x): x is number => typeof x === "number")
    .reduce((a, b) => a + b, 0);
  return o.length * Math.log2(n);
}

export function passphraseEntropy(o: PassphraseOptions): number {
  return o.words * Math.log2(EFF_LARGE.length) + (o.includeNumber ? Math.log2(10 * o.words) : 0);
}
