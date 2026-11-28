import { describe, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import { ApiError, MemoryKV, hkdf, login, register, type Platform, type PublicKeyCredentialCreationOptionsJSON } from "@paopass/core";
import type { AppEnv } from "../src/env.ts";
import { verifyWebauthnLogin, webauthnLoginOptions } from "../src/routes/webauthn.ts";
import * as opaque from "../src/vendor/opaque/index.js";
import { SoftAuthenticator } from "./soft-authenticator.ts";

const fastKdf = async (pw: string, salt: Uint8Array) => hkdf(new TextEncoder().encode(pw), salt, "test-local-kdf");
function platform(): Platform {
  const worker = (exports as unknown as { default: Fetcher }).default;
  return {
    baseUrl: "https://pass.test/api/v1",
    opaque,
    kv: new MemoryKV(),
    fetch: (i: RequestInfo | URL, init?: RequestInit) => worker.fetch(i, init),
    localKdf: fastKdf,
  };
}

const creds = { email: "keys@example.com", password: "security key password" };
let accountPromise: ReturnType<typeof register> | undefined;
const account = () => (accountPromise ??= register(platform(), { ...creds, bootstrap: "test-bootstrap-token", deviceName: "laptop" }));
const key = new SoftAuthenticator(env.INSTANCE_ORIGIN);

describe("WebAuthn second factor", () => {
  it("registers a security key only after step-up, bound to the instance as relying party", async () => {
    const { session: a } = await account();
    await expect(a.api.request("POST", "/account/webauthn/register/start")).rejects.toMatchObject({ status: 403 });
    let seen: PublicKeyCredentialCreationOptionsJSON | undefined;
    const added = await a.addWebauthnCredential(creds.password, "YubiKey", (o) => {
      seen = o;
      return key.create(o);
    });
    expect(added).toEqual({ id: key.id, name: "YubiKey" });
    expect(seen).toMatchObject({ rp: { id: "localhost", name: "PaoPass" }, attestation: "none" });
    expect(await a.webauthnCredentials()).toEqual([expect.objectContaining({ id: key.id, name: "YubiKey", lastUsedAt: null })]);

    const again = a.addWebauthnCredential(creds.password, "same key", async (o) => {
      expect(o.excludeCredentials?.map((c) => c.id)).toEqual([key.id]);
      return key.create(o);
    });
    await expect(again).rejects.toMatchObject({ status: 409 });
    const stolen = new SoftAuthenticator("https://evil.example");
    await expect(a.addWebauthnCredential(creds.password, "phished", (o) => stolen.create(o))).rejects.toMatchObject({ status: 400 });
  });

  it("is offered on a new device and checked: origin, RP, sign counter", async () => {
    const { secretKey } = await account();
    const base = { ...creds, secretKey, deviceName: "new phone" };
    const refused = await login(platform(), base).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(ApiError);
    expect(refused).toMatchObject({ code: "two_factor_required", body: { methods: ["webauthn"] } });

    await expect(login(platform(), { ...base, webauthn: (o) => key.get(o, { origin: "https://evil.example" }) })).rejects.toMatchObject({
      status: 401,
    });
    await expect(login(platform(), { ...base, webauthn: (o) => key.get(o, { rpId: "evil.example" }) })).rejects.toMatchObject({
      status: 401,
    });
    const ok = await login(platform(), { ...base, webauthn: (o) => key.get(o) });
    expect(ok.newDevice).toBe(true);
    await expect(login(platform(), { ...base, webauthn: (o) => key.get(o, { counter: 1 }) })).rejects.toMatchObject({ status: 401 });
    expect((await ok.session.webauthnCredentials())[0]!.lastUsedAt).toEqual(expect.any(Number));
  });

  it("uses every challenge once", async () => {
    const { session: a } = await account();
    const e = env as unknown as AppEnv;
    const options = (await webauthnLoginOptions(e, a.userId))!;
    const assertion = await key.get(options);
    expect(await verifyWebauthnLogin(e, a.userId, options.challenge, assertion)).toBe(true);
    expect(await verifyWebauthnLogin(e, a.userId, options.challenge, assertion)).toBe(false);
  });

  it("can be removed with step-up, after which new devices need no second factor", async () => {
    const { session: a, secretKey } = await account();
    await expect(a.removeWebauthnCredential(key.id, "wrong password")).rejects.toThrow(/wrong master password/);
    await a.removeWebauthnCredential(key.id, creds.password);
    expect(await a.webauthnCredentials()).toEqual([]);
    expect((await login(platform(), { ...creds, secretKey, deviceName: "tv" })).newDevice).toBe(true);
    const events = (await a.activity()).map((x) => x.event);
    expect(events).toEqual(expect.arrayContaining(["webauthn.added", "webauthn.removed"]));
  });
});
