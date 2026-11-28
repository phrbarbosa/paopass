import { describe, expect, it } from "vitest";
import { exports } from "cloudflare:workers";
import { ApiError, MemoryKV, formatRecoveryKey, generateRecoveryKey, hkdf, login, recoverAccount, register, type Platform } from "@paopass/core";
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

describe("Recovery Kit", () => {
  it("resets a forgotten master password without losing data, and invalidates the old credentials", async () => {
    const email = "forgetful@example.com";
    const { session: a, secretKey: oldSk } = await register(platform(), { email, password: "original password", bootstrap: "test-bootstrap-token", deviceName: "laptop" });
    const itemId = await a.createItem(a.personalVaultId!, { type: "login", title: "Bank", password: "keep-me", createdAt: 0, updatedAt: 0 });
    expect(await a.recoveryStatus()).toEqual({ enabled: false });
    await expect(a.setupRecovery("wrong password")).rejects.toBeInstanceOf(ApiError);
    const rk = await a.setupRecovery("original password");
    expect(rk).toMatch(/^PPR1-/);
    expect(await a.recoveryStatus()).toEqual({ enabled: true });

    // a wrong recovery key is refused, same as an unknown e-mail
    await expect(recoverAccount(platform(), { email, recoveryKey: formatRecoveryKey(generateRecoveryKey()), newPassword: "x".repeat(12), deviceName: "x" })).rejects.toMatchObject({ status: 401 });
    await expect(recoverAccount(platform(), { email: "nobody@example.com", recoveryKey: rk, newPassword: "x".repeat(12), deviceName: "x" })).rejects.toMatchObject({ status: 401 });

    const r = await recoverAccount(platform(), { email, recoveryKey: rk, newPassword: "brand new password", deviceName: "new laptop" });
    expect(r.secretKey).not.toBe(oldSk);
    expect(r.recoveryKey).not.toBe(rk);
    expect(r.session.item(itemId)!.payload).toMatchObject({ password: "keep-me" });

    // old device's session is gone; old password/Secret Key no longer log in; the used kit is spent
    await expect(a.sync()).rejects.toBeInstanceOf(ApiError);
    await expect(login(platform(), { email, password: "original password", secretKey: oldSk, deviceName: "x" })).rejects.toBeInstanceOf(ApiError);
    await expect(recoverAccount(platform(), { email, recoveryKey: rk, newPassword: "y".repeat(12), deviceName: "x" })).rejects.toMatchObject({ status: 401 });
    const fresh = await login(platform(), { email, password: "brand new password", secretKey: r.secretKey, deviceName: "phone" });
    expect(fresh.session.item(itemId)!.payload).toMatchObject({ password: "keep-me" });
  });
});
