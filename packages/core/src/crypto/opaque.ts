/**
 * Client side of OPAQUE (crypto-spec §3.3). The password fed to OPAQUE is
 * NFKC(master password) ‖ U+0000 ‖ base64url(Secret Key), so the server-side record
 * cannot be attacked offline without the Secret Key.
 */
import * as opaque from "@serenity-kit/opaque";

export { KEY_STRETCHING, opaquePassword } from "./opaque-input.ts";
import { KEY_STRETCHING } from "./opaque-input.ts";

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
