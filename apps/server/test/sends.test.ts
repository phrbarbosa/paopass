import { describe, expect, it } from "vitest";
import { exports } from "cloudflare:workers";
import { MemoryKV, fromB64u, hkdf, openSend, register, sealSend, sendAuth, type Platform } from "@paopass/core";
import * as opaque from "../src/vendor/opaque/index.js";
import { call, jsonOf } from "./client.ts";

const fast = async (pw: string, salt: Uint8Array) => hkdf(new TextEncoder().encode(pw), salt, "test-kdf");
function platform(): Platform {
  const worker = (exports as unknown as { default: Fetcher }).default;
  return {
    baseUrl: "https://pass.test/api/v1",
    opaque: opaque,
    kv: new MemoryKV(),
    fetch: (i: RequestInfo | URL, init?: RequestInit) => worker.fetch(i, init),
    localKdf: fast,
  };
}
const post = (path: string, body: unknown) =>
  call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("Send", () => {
  it("serves a one-time encrypted link only to holders of the key; views are counted only on success", async () => {
    const { session } = await register(platform(), {
      email: "sender@example.com",
      password: "sender password",
      bootstrap: "test-bootstrap-token",
      deviceName: "x",
    });
    const link = await session.createSend({
      text: "wifi: hunter2",
      title: "Wi-Fi",
      maxViews: 1,
      expiresInHours: 1,
      origin: "https://pass.test",
    });
    const [id, key] = new URL(link).hash.slice(1).split(".") as [string, string];

    expect(await jsonOf(await post(`/public/sends/${id}/info`, {}))).toEqual({ passwordSalt: null });
    // someone who only knows the id (e.g. from logs) can't open or burn it
    expect((await post(`/public/sends/${id}/open`, { auth: "A".repeat(43) })).status).toBe(401);
    const ok = await jsonOf<{ ciphertext: string; remainingViews: number }>(
      await post(`/public/sends/${id}/open`, { auth: await sendAuth(fromB64u(key)) }),
    );
    expect(ok.remainingViews).toBe(0);
    expect(await openSend(id, key, ok.ciphertext)).toEqual({ text: "wifi: hunter2", title: "Wi-Fi" });
    expect((await post(`/public/sends/${id}/open`, { auth: await sendAuth(fromB64u(key)) })).status).toBe(404);
    expect((await post(`/public/sends/${id}/info`, {})).status).toBe(404);

    // password-protected
    const s = await sealSend({ text: "secret" }, "open sesame", fast);
    expect(
      await session.api.request<unknown>("POST", "/sends", {
        id: s.id,
        ciphertext: s.ciphertext,
        authHash: s.authHash,
        passwordSalt: s.passwordSalt,
        maxViews: 3,
        expiresInHours: 1,
      }),
    ).toMatchObject({ expiresAt: expect.any(Number) });
    const info = await jsonOf<{ passwordSalt: string }>(await post(`/public/sends/${s.id}/info`, {}));
    const salt = fromB64u(info.passwordSalt);
    expect((await post(`/public/sends/${s.id}/open`, { auth: await sendAuth(fromB64u(s.key), "wrong", salt, fast) })).status).toBe(401);
    const r = await jsonOf<{ ciphertext: string; remainingViews: number }>(
      await post(`/public/sends/${s.id}/open`, { auth: await sendAuth(fromB64u(s.key), "open sesame", salt, fast) }),
    );
    expect(r.remainingViews).toBe(2); // the wrong attempt didn't count
    expect(await openSend(s.id, s.key, r.ciphertext, "open sesame", info.passwordSalt, fast)).toEqual({ text: "secret" });
    await expect(openSend(s.id, s.key, r.ciphertext, "wrong", info.passwordSalt, fast)).rejects.toThrow();

    expect((await session.listSends()).sends).toHaveLength(1);
    await session.deleteSend(s.id);
    expect((await post(`/public/sends/${s.id}/info`, {})).status).toBe(404);
  });
});
