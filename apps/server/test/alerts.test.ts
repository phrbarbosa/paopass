import { describe, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { MemoryKV, hkdf, login, randomBytes, register, type Platform } from "@paopass/core";
import { app } from "../src/index.ts";
import type { AppEnv } from "../src/env.ts";
import { buildMime } from "../src/lib/mail.ts";
import * as opaque from "../src/vendor/opaque/index.js";

const fastKdf = async (pw: string, salt: Uint8Array) => hkdf(new TextEncoder().encode(pw), salt, "test-local-kdf");
const sent: { from: string; to: string }[] = [];
const MAILER = { send: async (m: { from: string; to: string }) => void sent.push({ from: m.from, to: m.to }) };
const mailing = { ALERT_FROM: "alerts@pass.example", INSTANCE_NAME: "Família Silva", MAILER } as unknown as Partial<AppEnv>;

function platform(overrides?: Partial<AppEnv>): Platform {
  const worker = (exports as unknown as { default: Fetcher }).default;
  return {
    baseUrl: "https://pass.test/api/v1",
    opaque,
    kv: new MemoryKV(),
    fetch: async (i: RequestInfo | URL, init?: RequestInit) => {
      if (!overrides) return worker.fetch(i, init);
      const headers = new Headers(init?.headers);
      if (init?.body instanceof Uint8Array) headers.set("Content-Length", String(init.body.byteLength));
      const ctx = createExecutionContext();
      const res = await app.fetch(new Request(i, { ...init, headers }), { ...(env as unknown as AppEnv), ...overrides }, ctx);
      await waitOnExecutionContext(ctx);
      return res;
    },
    localKdf: fastKdf,
  };
}

describe("security alerts and activity events", () => {
  it("e-mails the account owner about sensitive changes and logs what happened", async () => {
    const creds = { email: "alerts@example.com", password: "alerting password" };
    const { secretKey } = await register(platform(), { ...creds, bootstrap: "test-bootstrap-token", deviceName: "laptop" });
    const { session: s } = await login(platform(mailing), { ...creds, secretKey, deviceName: "watched" });
    const other = (await login(platform(), { ...creds, secretKey, deviceName: "old phone" })).session;
    const otherId = (await s.devices()).find((d) => d.name === "old phone")!.id;
    await s.revokeDevice(otherId, creds.password);
    await s.setupRecovery(creds.password);
    await s.changeMasterPassword(creds.password, "brand new password");
    expect(sent).toEqual(Array(4).fill({ from: "alerts@pass.example", to: creds.email }));
    await expect(other.sync()).rejects.toThrow();

    const vault = await s.createVault("Docs");
    const item = await s.createItem(vault, { type: "note", title: "n", createdAt: 0, updatedAt: 0 });
    await s.addAttachment(item, { name: "x", mime: "text/plain", bytes: randomBytes(10) });
    await s.createSend({ text: "t", maxViews: 1, expiresInHours: 1, origin: "https://pass.test" });
    await s.deleteVault(vault, "brand new password");
    const events = new Set((await s.activity()).map((e) => e.event));
    for (const e of ["device.new", "reauth", "device.revoked", "recovery.set", "password.changed", "vault.created", "attachment.added"]) {
      expect(events, e).toContain(e);
    }
    expect(events).toContain("send.created");
    expect(events).toContain("vault.deleted");
    expect((await s.verifyActivityChain()).ok).toBe(true);
  });

  it("names the instance in the sender and subject without allowing header injection", () => {
    const mime = buildMime("alerts@pass.example", "a@example.com", "Família: line\r\nBcc: x@evil.example", "body", 'Evil"\r\nBcc: y');
    const headers = mime.split("\r\n\r\n")[0]!;
    expect(headers).not.toMatch(/^Bcc:/m);
    expect(headers).toMatch(/^From: EvilBcc: y <alerts@pass\.example>$/m);
    expect(headers).toMatch(/^Subject: =\?UTF-8\?B\?/m);
  });
});
