import { describe, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import { MemoryKV, hkdf, login, randomBytes, register, type Platform } from "@paopass/core";
import type { AppEnv } from "../src/env.ts";
import { reconcileR2, runMaintenance } from "../src/maintenance.ts";
import * as opaque from "../src/vendor/opaque/index.js";

const DAY = 24 * 3600 * 1000;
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
const R2 = () => (env as unknown as { FILES: R2Bucket }).FILES;
const creds = { email: "life@example.com", password: "data lifecycle password" };
let accountPromise: ReturnType<typeof register> | undefined;
const account = () => (accountPromise ??= register(platform(), { ...creds, bootstrap: "test-bootstrap-token", deviceName: "laptop" }));

describe("data lifecycle", () => {
  it("purges old tombstones and makes devices that missed them resync", async () => {
    const { session: a, secretKey } = await account();
    const { session: b } = await login(platform(), { ...creds, secretKey, deviceName: "phone" });
    const keep = await a.createItem(a.personalVaultId!, { type: "note", title: "keep me", createdAt: 0, updatedAt: 0 });
    const gone = await a.createItem(a.personalVaultId!, { type: "note", title: "delete me", createdAt: 0, updatedAt: 0 });
    await b.sync();
    const staleCursor = (await env.DB.prepare("SELECT rev FROM vaults WHERE id = ?").bind(a.personalVaultId).first<number>("rev"))!;
    expect(b.item(gone)).toBeDefined();

    await a.deleteItem(gone);
    await env.DB.prepare("UPDATE items SET deleted_at = ? WHERE id = ?")
      .bind(Date.now() - 91 * DAY, gone)
      .run();
    await runMaintenance(env as unknown as AppEnv);
    expect(await env.DB.prepare("SELECT 1 AS x FROM items WHERE id = ?").bind(gone).first()).toBeNull();

    const raw = await a.api.request<{ resync_required?: boolean; stale?: string[] }>("POST", "/sync", {
      vaults: { [a.personalVaultId!]: staleCursor },
    });
    expect(raw).toEqual({ resync_required: true, stale: [a.personalVaultId] });

    await b.sync();
    expect(b.item(gone)).toBeUndefined();
    expect(b.item(keep)?.payload.title).toBe("keep me");
  });

  it("purges vaults deleted 30+ days ago with their items and files", async () => {
    const { session: a } = await account();
    const vid = await a.createVault("Old docs");
    const item = await a.createItem(vid, { type: "note", title: "scan", createdAt: 0, updatedAt: 0 });
    const att = await a.addAttachment(item, { name: "scan.pdf", mime: "application/pdf", bytes: randomBytes(1000) });
    await a.deleteVault(vid, creds.password);
    await runMaintenance(env as unknown as AppEnv);
    expect(await R2().head(`v/${vid}/${att.id}`)).not.toBeNull();

    await env.DB.prepare("UPDATE vaults SET deleted_at = ? WHERE id = ?")
      .bind(Date.now() - 31 * DAY, vid)
      .run();
    await runMaintenance(env as unknown as AppEnv);
    for (const sql of [
      "SELECT 1 AS x FROM vaults WHERE id = ?1",
      "SELECT 1 AS x FROM items WHERE vault_id = ?1",
      "SELECT 1 AS x FROM vault_members WHERE vault_id = ?1",
      "SELECT 1 AS x FROM attachments WHERE vault_id = ?1",
    ]) {
      expect(await env.DB.prepare(sql).bind(vid).first(), sql).toBeNull();
    }
    expect(await R2().head(`v/${vid}/${att.id}`)).toBeNull();
  });

  it("deletes R2 objects that no attachment row points at", async () => {
    const orphan = `v/${crypto.randomUUID()}/${crypto.randomUUID()}`;
    await R2().put(orphan, randomBytes(10));
    const { session: a } = await account();
    const item = await a.createItem(a.personalVaultId!, { type: "note", title: "with file", createdAt: 0, updatedAt: 0 });
    const att = await a.addAttachment(item, { name: "a.txt", mime: "text/plain", bytes: randomBytes(10) });

    await reconcileR2(env as unknown as AppEnv);
    expect(await R2().head(orphan)).not.toBeNull();
    await reconcileR2(env as unknown as AppEnv, 0);
    expect(await R2().head(orphan)).toBeNull();
    expect(await R2().head(`v/${a.personalVaultId}/${att.id}`)).not.toBeNull();
  });
});
