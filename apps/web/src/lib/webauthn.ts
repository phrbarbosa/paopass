// Bridges @simplewebauthn/browser to the SDK's own (browser-independent) WebAuthn JSON types.
// The shapes are the same W3C JSON serialization; only the TypeScript declarations differ.
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@paopass/core";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";

type BrowserAuthOptions = Parameters<typeof startAuthentication>[0]["optionsJSON"];
type BrowserRegOptions = Parameters<typeof startRegistration>[0]["optionsJSON"];

export async function authenticate(o: PublicKeyCredentialRequestOptionsJSON): Promise<AuthenticationResponseJSON> {
  return (await startAuthentication({ optionsJSON: o as unknown as BrowserAuthOptions })) as unknown as AuthenticationResponseJSON;
}

export async function register(o: PublicKeyCredentialCreationOptionsJSON): Promise<RegistrationResponseJSON> {
  return (await startRegistration({ optionsJSON: o as unknown as BrowserRegOptions })) as unknown as RegistrationResponseJSON;
}
