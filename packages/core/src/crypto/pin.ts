/**
 * PIN unlock (crypto-spec §5.4). A 6-digit PIN has only 10⁶ values, so it never protects a key on
 * its own: the device's Account Key is wrapped under HKDF(Argon2id(PIN) ‖ share), and `share` is
 * held by the server, which releases it only for the right verifier and erases it after
 * PIN_ATTEMPTS wrong ones. A copied disk can't be brute-forced offline; the server can't unwrap.
 */
import { concat } from "./bytes.ts";
import { hkdf } from "./kdf.ts";

export const PIN_LENGTH = 6;
/** Wrong PINs before the server erases its share (apps/server/src/routes/pin.ts PIN_ATTEMPTS). */
export const PIN_ATTEMPTS = 5;

/** Guessed first by anyone holding the device: refused when setting a PIN. */
const OBVIOUS = new Set(["123456", "654321", "123123", "121212", "112233", "123321", "102030", "696969", "202020", "101010"]);

/** Why a PIN can't be used (`format`: not exactly 6 digits; `obvious`: a repeated digit, a run or a common one), or null. */
export function pinProblem(pin: string): "format" | "obvious" | null {
  if (!new RegExp(`^\\d{${PIN_LENGTH}}$`).test(pin)) return "format";
  if (/^(\d)\1+$/.test(pin) || OBVIOUS.has(pin)) return "obvious";
  const d = [...pin].map(Number);
  const step = d[1]! - d[0]!;
  if (Math.abs(step) === 1 && d.every((x, i) => i === 0 || x - d[i - 1]! === step)) return "obvious";
  return null;
}

/** What the server checks (`verifier`) and the PIN half of the wrap key, from the stretched PIN. */
export async function pinSecrets(
  stretched: Uint8Array,
  salt: Uint8Array,
): Promise<{ verifier: Uint8Array; wrapKey: (share: Uint8Array) => Promise<Uint8Array> }> {
  return {
    verifier: await hkdf(stretched, salt, "paopass/v1/pin-verifier"),
    wrapKey: (share) => hkdf(concat(stretched, share), salt, "paopass/v1/pin-wrap"),
  };
}

/** A PIN unlock's device proof signs this in place of an access token (a locked device has none). */
export const pinProofToken = (userId: string) => `paopass/v1/pin-unlock:${userId}`;
