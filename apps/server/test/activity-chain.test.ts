import { describe, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import { MemoryKV, auditHash, hkdf, login, register, type Platform } from "@paopass/core";
import * as opaque from "../src/vendor/opaque/index.js";

type Row = { id: number; hash: string | null; prevHash: string | null };
/** Lets a test play a malicious server by rewriting the activity rows the client receives. */
let tamper: ((rows: Row[], url: URL) => Row[]) | undefined;

const fastKdf = async (pw: string, salt: Uint8Array) => hkdf(new TextEncoder().encode(pw), salt, "test-local-kdf");
function platform(kv = new MemoryKV()): Platform {
  const worker = (exports as unknown as { default: Fetcher }).default;
  return {
    baseUrl: "https://pass.test/api/v1",
    opaque,
    kv,
    fetch: async (i: RequestInfo | URL, init?: RequestInit) => {
      const res = await worker.fetch(i, init);
      const url = new URL(i instanceof Request ? i.url : String(i));
      if (!tamper || !url.pathname.endsWith("/account/audit") || res.status !== 200) return res;
      const { events } = await res.json<{ events: Row[] }>();
      return Response.json({ events: tamper(events, url) });
    },
    localKdf: fastKdf,
  };
}

/** Appends `n` correctly chained rows for a user straight into D1 (a busy account). */
async function appendRows(userId: string, n: number): Promise<void> {
  let prev =
    (await env.DB.prepare("SELECT hash FROM audit_log WHERE user_id = ? ORDER BY id DESC LIMIT 1").bind(userId).first<string>("hash")) ??
    "";
  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < n; i++) {
    const row = { userId, at: Date.now(), event: "reauth", deviceId: null, ip: "192.0.2.9", country: null, ua: "test", detail: null };
    const hash = auditHash(prev, row);
    stmts.push(
      env.DB.prepare(
        "INSERT INTO audit_log (user_id, at, event, device_id, ip, country, ua, detail, prev_hash, hash) VALUES (?, ?, ?, NULL, ?, NULL, ?, NULL, ?, ?)",
      ).bind(userId, row.at, row.event, row.ip, row.ua, prev, hash),
    );
    prev = hash;
  }
  await env.DB.batch(stmts);
}

const creds = { email: "chain-pages@example.com", password: "activity chain password" };
let accountPromise: ReturnType<typeof register> | undefined;
const account = () => (accountPromise ??= register(platform(), { ...creds, bootstrap: "test-bootstrap-token", deviceName: "laptop" }));
const signIn = async (deviceName: string) =>
  (await login(platform(), { ...creds, secretKey: (await account()).secretKey, deviceName })).session;

describe("activity chain against a malicious server", () => {
  it("rejects a hashless row the server slipped into the chain", async () => {
    const b = await signIn("watch");
    await signIn("console");
    expect((await b.verifyActivityChain()).ok).toBe(true);
    await signIn("car");
    const rows = (await b.activity()).reverse();
    const victim = rows[rows.length - 2]!;
    await env.DB.prepare("UPDATE audit_log SET hash = NULL, prev_hash = NULL, ip = '192.0.2.66' WHERE id = ?").bind(victim.id).run();
    expect(await b.verifyActivityChain()).toMatchObject({ ok: false, brokenAt: victim.id });
    await env.DB.prepare("UPDATE audit_log SET hash = ?, prev_hash = ?, ip = ? WHERE id = ?")
      .bind(victim.hash, victim.prevHash, victim.ip, victim.id)
      .run();
    expect((await b.verifyActivityChain()).ok).toBe(true);
  });

  it("pages back to the pinned row and fails when the server hides it", async () => {
    const d = await signIn("desktop");
    expect((await d.verifyActivityChain()).ok).toBe(true);
    const pin = (d as unknown as { st: { auditPin: { id: number; hash: string } } }).st.auditPin;
    await appendRows(d.userId, 1100);

    // Only rows above the pin: the pin is never compared and anything after it could be invented.
    tamper = (rows) => rows.filter((r) => r.id > pin.id);
    expect(await d.verifyActivityChain()).toMatchObject({ ok: false, brokenAt: pin.id });
    // A server that ignores `before` and keeps returning the newest page.
    tamper = (rows, url) => (url.searchParams.has("before") ? rows.slice(0, 0) : rows);
    expect(await d.verifyActivityChain()).toMatchObject({ ok: false, brokenAt: pin.id });
    tamper = undefined;

    // The honest server: three pages, chain unbroken from the pin to the head, then the pin moves.
    const res = await d.verifyActivityChain();
    expect(res.ok).toBe(true);
    expect(res.checked).toBeGreaterThan(1100);
    const head = (await d.activity({ limit: 1 }))[0]!;
    expect((d as unknown as { st: { auditPin: { id: number } } }).st.auditPin.id).toBe(head.id);
  });
});
