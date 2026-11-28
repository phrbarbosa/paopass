import { b64u } from "./bytes.ts";

/** Argon2id m=64MiB t=3 p=4 (RFC 9106 second recommended option), serenity-kit preset name. */
export const KEY_STRETCHING = "memory-constrained" as const;

/** crypto-spec §3.3: NFKC(master password) ‖ U+0000 ‖ base64url(Secret Key). */
export function opaquePassword(masterPassword: string, secretKey: Uint8Array): string {
  if (masterPassword.length === 0) throw new Error("empty master password");
  if (secretKey.length !== 16) throw new RangeError("Secret Key must be 16 bytes");
  return masterPassword.normalize("NFKC") + "\u0000" + b64u(secretKey);
}
