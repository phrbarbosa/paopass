import { describe, expect, it } from "vitest";
import * as opaque from "@serenity-kit/opaque";
import { generateSecretKey } from "../src/crypto/secret-key.ts";
import * as client from "../src/crypto/opaque.ts";
import { deriveKek, createAccount, unlockAccount } from "../src/crypto/keys.ts";

const identifiers = { client: "0b0f6f3e-1111-4222-8333-944455556666", server: "https://pass.example" };

async function register(password: string, sk: Uint8Array, serverSetup: string) {
  await client.ready;
  const pw = client.opaquePassword(password, sk);
  const { clientRegistrationState, registrationRequest } = client.startRegistration(pw);
  const { registrationResponse } = opaque.server.createRegistrationResponse({
    serverSetup,
    userIdentifier: identifiers.client,
    registrationRequest,
  });
  return client.finishRegistration({ password: pw, clientRegistrationState, registrationResponse, identifiers });
}

function login(password: string, sk: Uint8Array, serverSetup: string, registrationRecord: string | null) {
  const pw = client.opaquePassword(password, sk);
  const { clientLoginState, startLoginRequest } = client.startLogin(pw);
  const { serverLoginState, loginResponse } = opaque.server.startLogin({
    serverSetup,
    registrationRecord,
    startLoginRequest,
    userIdentifier: identifiers.client,
    identifiers,
  });
  const fin = client.finishLogin({ password: pw, clientLoginState, loginResponse, identifiers });
  if (!fin) return undefined;
  const { sessionKey } = opaque.server.finishLogin({ serverLoginState, finishLoginRequest: fin.finishLoginRequest, identifiers });
  return { ...fin, serverSessionKey: sessionKey };
}

describe("OPAQUE + 2SKD", () => {
  it("registers, logs in, and derives the same KEK", async () => {
    await opaque.ready;
    const serverSetup = opaque.server.createSetup();
    const sk = generateSecretKey();
    const reg = await register("pão de queijo 🧀", sk, serverSetup);
    const { bundle } = await createAccount(await deriveKek(reg.exportKey, identifiers.client), identifiers.client);

    const ok = login("pão de queijo 🧀", sk, serverSetup, reg.registrationRecord);
    expect(ok).toBeDefined();
    expect(ok!.exportKey).toBe(reg.exportKey);
    expect(ok!.sessionKey).toBe(ok!.serverSessionKey);
    await unlockAccount(await deriveKek(ok!.exportKey, identifiers.client), identifiers.client, bundle);
  });

  it("fails with the right password but the wrong Secret Key, or a wrong password", async () => {
    const serverSetup = opaque.server.createSetup();
    const sk = generateSecretKey();
    const reg = await register("correct horse", sk, serverSetup);
    expect(login("correct horse", generateSecretKey(), serverSetup, reg.registrationRecord)).toBeUndefined();
    expect(login("correct hors", sk, serverSetup, reg.registrationRecord)).toBeUndefined();
  });

  it("normalises Unicode (NFKC) so composed/decomposed input logs in", async () => {
    const serverSetup = opaque.server.createSetup();
    const sk = generateSecretKey();
    const reg = await register("café", sk, serverSetup);
    expect(login("café", sk, serverSetup, reg.registrationRecord)).toBeDefined();
  });

  it("gives an indistinguishable failure for unknown users (null record)", () => {
    const serverSetup = opaque.server.createSetup();
    expect(login("x", generateSecretKey(), serverSetup, null)).toBeUndefined();
  });
});
