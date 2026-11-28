import { describe, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import { MemoryKV, hkdf, randomBytes, register, type Platform } from "@paopass/core";
import * as opaque from "../src/vendor/opaque/index.js";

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
const R2 = () => (env as unknown as { FILES: R2Bucket }).FILES;

describe("attachments", () => {
  it("uploads ciphertext only, downloads and decrypts, survives moves, and is cleaned up on delete", async () => {
    const { session: a } = await register(platform(), {
      email: "files@example.com",
      password: "files password 1",
      bootstrap: "test-bootstrap-token",
      deviceName: "x",
    });
    const id = await a.createItem(a.personalVaultId!, { type: "note", title: "passport scan", createdAt: 0, updatedAt: 0 });
    const bytes = randomBytes(200_000);
    bytes.set(new TextEncoder().encode("%PDF-1.7 PASSPORT"), 0);
    const att = await a.addAttachment(id, { name: "passport.pdf", mime: "application/pdf", bytes });
    expect(a.item(id)!.payload.attachments).toEqual([att]);

    // R2 holds only ciphertext
    const obj = await R2().get(`v/${a.personalVaultId}/${att.id}`);
    const stored = new Uint8Array(await obj!.arrayBuffer());
    expect(stored.length).toBeGreaterThan(bytes.length);
    expect(new TextDecoder().decode(stored)).not.toContain("PASSPORT");

    expect((await a.getAttachment(id, att.id)).bytes).toEqual(bytes);

    // another user can't fetch it
    const inv = await a.createInvite("nosy@example.com", "member", "files password 1");
    const { session: b } = await register(platform(), {
      email: "nosy@example.com",
      password: "nosy password 1",
      invite: inv.code,
      deviceName: "y",
    });
    await expect(b.api.binary("GET", `/vaults/${a.personalVaultId}/attachments/${att.id}`)).rejects.toMatchObject({ status: 404 });

    // move to a shared vault: attachment is carried over (new id), old object removed
    const fam = await a.createVault("Docs");
    const moved = await a.moveItem(id, fam);
    const att2 = a.item(moved)!.payload.attachments![0]!;
    expect(att2.id).not.toBe(att.id);
    expect((await a.getAttachment(moved, att2.id)).bytes).toEqual(bytes);
    const { runMaintenance } = await import("../src/maintenance.ts");
    await runMaintenance(env);
    expect(await R2().get(`v/${a.personalVaultId}/${att.id}`)).toBeNull();

    // removing the attachment queues the object for deletion; the cron deletes it
    await a.removeAttachment(moved, att2.id);
    expect(a.item(moved)!.payload.attachments).toEqual([]);
    expect(await env.DB.prepare("SELECT 1 AS x FROM attachments WHERE id = ?").bind(att2.id).first()).toBeNull();
    expect(await env.DB.prepare("SELECT key FROM r2_deletions WHERE key = ?").bind(`v/${fam}/${att2.id}`).first("key")).toBe(
      `v/${fam}/${att2.id}`,
    );
    await runMaintenance(env);
    expect(await R2().get(`v/${fam}/${att2.id}`)).toBeNull();
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM r2_deletions").first("n")).toBe(0);
  });
});
