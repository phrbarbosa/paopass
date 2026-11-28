import { describe, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import { MemoryKV, auditHash, hkdf, login, register, type Platform } from "@paopass/core";
import * as opaque from "../src/vendor/opaque/index.js";

const fastKdf = async (pw: string, salt: Uint8Array) => hkdf(new TextEncoder().encode(pw), salt, "test-local-kdf");
function platform(kv = new MemoryKV()): Platform {
  const worker = (exports as unknown as { default: Fetcher }).default;
  return {
    baseUrl: "https://pass.test/api/v1",
    opaque,
    kv,
    fetch: (i: RequestInfo | URL, init?: RequestInit) => worker.fetch(i, init),
    localKdf: fastKdf,
  };
}

const creds = { email: "chain@example.com", password: "activity chain password" };
let accountPromise: ReturnType<typeof register> | undefined;
const account = () => (accountPromise ??= register(platform(), { ...creds, bootstrap: "test-bootstrap-token", deviceName: "laptop" }));
const signIn = async (deviceName: string) =>
  (await login(platform(), { ...creds, secretKey: (await account()).secretKey, deviceName })).session;

describe("tamper-evident activity log", () => {
  it("chains every row per user and detects truncation against the device's pin", async () => {
    const { session: a } = await account();
    await signIn("phone");
    const events = await a.activity();
    expect(events.map((e) => e.event)).toEqual(["login.success", "device.new", "account.created"]);
    const [newest, middle, first] = events;
    expect(first!.prevHash).toBe("");
    expect(middle!.prevHash).toBe(first!.hash);
    expect(newest!.prevHash).toBe(middle!.hash);
    expect(newest!.hash).toBe(auditHash(newest!.prevHash!, { ...newest!, userId: a.userId }));

    expect(await a.verifyActivityChain()).toEqual({ ok: true, checked: 3 });
    await env.DB.prepare("DELETE FROM audit_log WHERE id = ?").bind(newest!.id).run();
    expect(await a.verifyActivityChain()).toEqual({ ok: false, checked: 2, brokenAt: newest!.id });
  });

  it("detects an edited or removed row in the middle of the chain", async () => {
    const b = await signIn("tablet");
    await signIn("tv");
    expect((await b.verifyActivityChain()).ok).toBe(true);
    const rows = (await b.activity()).reverse();
    const victim = rows[2]!;
    await env.DB.prepare("UPDATE audit_log SET ip = '192.0.2.1' WHERE id = ?").bind(victim.id).run();
    expect(await b.verifyActivityChain()).toMatchObject({ ok: false, brokenAt: victim.id });
    await env.DB.prepare("UPDATE audit_log SET ip = ? WHERE id = ?").bind(victim.ip, victim.id).run();
    expect((await b.verifyActivityChain()).ok).toBe(true);
    await env.DB.prepare("DELETE FROM audit_log WHERE id = ?").bind(rows[1]!.id).run();
    expect(await b.verifyActivityChain()).toMatchObject({ ok: false, brokenAt: victim.id });
  });
});
