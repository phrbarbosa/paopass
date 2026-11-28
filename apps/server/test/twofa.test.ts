import { describe, expect, it } from "vitest";
import { exports } from "cloudflare:workers";
import { ApiError, MemoryKV, hkdf, login, parseTotp, register, totp, type Platform } from "@paopass/core";
import * as opaque from "../src/vendor/opaque/index.js";

const fastKdf = async (pw: string, salt: Uint8Array) => hkdf(new TextEncoder().encode(pw), salt, "test-local-kdf");
function platform(): Platform {
  const worker = (exports as unknown as { default: Fetcher }).default;
  return {
    baseUrl: "https://pass.test/api/v1",
    opaque: opaque as unknown as Platform["opaque"],
    kv: new MemoryKV(),
    fetch: ((i: RequestInfo | URL, init?: RequestInit) => worker.fetch(i as string, init)) as typeof fetch,
    localKdf: fastKdf,
  };
}

/** Supplies the given codes in order, then gives up (like a user pressing Cancel). */
function codes(...list: string[]) {
  let i = 0;
  const fn = async () => {
    if (i >= list.length) throw new Error("cancelled");
    return list[i++]!;
  };
  return Object.assign(fn, { asked: () => i });
}

describe("two-factor (TOTP) for new devices", () => {
  it("enrols, requires a code on new devices only, blocks replay, accepts recovery codes once", async () => {
    const { session: a, secretKey } = await register(platform(), {
      email: "tfa@example.com",
      password: "two factor password",
      bootstrap: "test-bootstrap-token",
      deviceName: "laptop",
    });
    expect(await a.twoFactorStatus()).toEqual({ enabled: false });

    await expect(a.startTotp("wrong password")).rejects.toThrow(/wrong master password|invalid/);
    const start = await a.startTotp("two factor password");
    const params = parseTotp(start.uri);
    expect(params.secret.length).toBeGreaterThanOrEqual(20);
    await expect(a.confirmTotp(start.ticket, "000000")).rejects.toBeInstanceOf(ApiError);
    const first = (await totp(params)).code;
    const { recoveryCodes } = await a.confirmTotp(start.ticket, first);
    expect(recoveryCodes).toHaveLength(10);
    expect((await a.twoFactorStatus()).enabled).toBe(true);

    const creds = { email: "tfa@example.com", password: "two factor password", secretKey, deviceName: "new phone" };

    // no code callback -> explicit error
    await expect(login(platform(), creds)).rejects.toMatchObject({ code: "two_factor_required" });

    // the code used at enrolment can't be replayed; wrong codes are retried, then a fresh code works
    const c1 = codes("123456", first);
    await expect(login(platform(), { ...creds, twoFactorCode: c1 })).rejects.toThrow("cancelled");
    expect(c1.asked()).toBe(2);

    // recovery code works exactly once
    const r1 = await login(platform(), { ...creds, twoFactorCode: async () => recoveryCodes[0]!.toUpperCase() });
    expect(r1.newDevice).toBe(true);
    await expect(login(platform(), { ...creds, twoFactorCode: codes(recoveryCodes[0]!) })).rejects.toThrow("cancelled");
    expect((await a.twoFactorStatus()).recoveryCodesLeft).toBe(9);

    // a device that already passed 2FA is not asked again (same device key via same KV)
    const p = platform();
    await login(p, { ...creds, twoFactorCode: async () => recoveryCodes[1]! });
    const again = await login(p, creds); // no callback needed
    expect(again.newDevice).toBe(false);

    // disabling needs a valid code
    await expect(a.disableTwoFactor("000000", "two factor password")).rejects.toBeInstanceOf(ApiError);
    await a.disableTwoFactor(recoveryCodes[2]!, "two factor password");
    expect((await a.twoFactorStatus()).enabled).toBe(false);
    expect((await login(platform(), creds)).newDevice).toBe(true);
  });
});
