/**
 * Client side of OPAQUE (crypto-spec §3.3). The password fed to OPAQUE is
 * NFKC(master password) ‖ U+0000 ‖ base64url(Secret Key), so the server-side record
 * cannot be attacked offline without the Secret Key.
 */
import * as opaque from "@serenity-kit/opaque";
import { b64u } from "./bytes.ts";

/** Argon2id m=64MiB t=3 p=4 (RFC 9106 second recommended option). */
export const KEY_STRETCHING = "memory-constrained" as const;

export function opaquePassword(masterPassword: string, secretKey: Uint8Array): string {
  if (masterPassword.length === 0) throw new Error("empty master password");
  return masterPassword.normalize("NFKC") + "\u0000" + b64u(secretKey);
}

export interface Identifiers {
  /** Immutable user id (UUID). */
  client: string;
  /** Instance origin, e.g. https://pass.example.com */
  server: string;
}

export const ready = opaque.ready;

export function startRegistration(password: string) {
  return opaque.client.startRegistration({ password });
}

export function finishRegistration(p: {
  password: string;
  clientRegistrationState: string;
  registrationResponse: string;
  identifiers: Identifiers;
}) {
  return opaque.client.finishRegistration({ ...p, keyStretching: KEY_STRETCHING });
}

export function startLogin(password: string) {
  return opaque.client.startLogin({ password });
}

/** Returns undefined when the password (or Secret Key) is wrong or the server is not genuine. */
export function finishLogin(p: {
  password: string;
  clientLoginState: string;
  loginResponse: string;
  identifiers: Identifiers;
}) {
  return opaque.client.finishLogin({ ...p, keyStretching: KEY_STRETCHING });
}
