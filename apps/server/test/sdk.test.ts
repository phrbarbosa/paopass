import { describe, expect, it } from "vitest";
import { exports } from "cloudflare:workers";
import { strToU8, zipSync } from "fflate";
import { ApiError, LockedDevice, MemoryKV, hkdf, importFile, login, register, type Platform } from "@paopass/core";
import * as opaque from "../src/vendor/opaque/index.js";
import { protonExport } from "../../../packages/core/test/fixtures/protonpass-export.ts";

// Argon2 (hash-wasm) can't compile wasm inside workerd; use a fast KDF for the local-unlock step here.
const fastKdf = async (pw: string, salt: Uint8Array) => hkdf(new TextEncoder().encode(pw), salt, "test-local-kdf");

function platform(kv = new MemoryKV()): Platform {
  const worker = (exports as unknown as { default: Fetcher }).default;
  return {
    baseUrl: "https://pass.test/api/v1",
    opaque: opaque as unknown as Platform["opaque"],
    kv,
    fetch: ((input: RequestInfo | URL, init?: RequestInit) => worker.fetch(input as string, init)) as typeof fetch,
    localKdf: fastKdf,
  };
}

describe("client SDK end to end", () => {
  it("registers, imports from Proton Pass, syncs to a second device, resolves conflicts, unlocks offline", async () => {
    // ---- device A: bootstrap the owner
    const kvA = new MemoryKV();
    const { session: a, secretKey } = await register(platform(kvA), {
      email: "sdk-owner@example.com",
      password: "a long master password",
      bootstrap: "test-bootstrap-token",
      deviceName: "laptop",
    });
    expect(secretKey).toMatch(/^PP1-/);
    expect(a.vaults()).toEqual([expect.objectContaining({ name: "Personal", kind: "personal", itemCount: 0 })]);

    // ---- import the Proton Pass ZIP, keeping its vaults
    const zip = zipSync({ "Proton Pass/data.json": strToU8(JSON.stringify(protonExport)) });
    const result = await importFile(zip);
    const imported = await a.importResult(result, { mode: "separate" });
    expect(imported).toEqual({ created: 8, trashed: 1 });
    const names = a.vaults().map((v) => v.name);
    expect(names.sort()).toEqual(["Família", "Personal"]); // Proton's "Personal" merged into ours
    expect(a.search("forum")).toHaveLength(1);
    expect(a.search("", { trashed: true }).map((i) => i.payload.title)).toEqual(["Trashed note"]);

    // ---- device B logs in with password + Secret Key and sees the same data
    const kvB = new MemoryKV();
    const { session: b, newDevice } = await login(platform(kvB), {
      email: "SDK-Owner@example.com",
      password: "a long master password",
      secretKey: secretKey.toLowerCase().replace(/-/g, " "),
      deviceName: "phone",
    });
    expect(newDevice).toBe(true);
    expect(b.items().length).toBe(a.items().length);
    const forumOnB = b.search("forum")[0]!;
    expect(forumOnB.payload).toMatchObject({ type: "login", password: "correct-horse-battery-staple" });

    // ---- wrong Secret Key is rejected client-side
    await expect(
      login(platform(new MemoryKV()), { email: "sdk-owner@example.com", password: "a long master password", secretKey: "PP1-00000-00000-00000-00000-00000-0000", deviceName: "x" }),
    ).rejects.toThrow();

    // ---- edit on B, sync on A
    await b.updateItem(forumOnB.id, { ...forumOnB.payload, title: "Forum (renamed)" });
    await a.sync();
    expect(a.item(forumOnB.id)!.payload.title).toBe("Forum (renamed)");

    // ---- concurrent edit: A is stale -> 409, then succeeds after sync
    const stale = a.item(forumOnB.id)!;
    await b.updateItem(forumOnB.id, { ...stale.payload, title: "B wins" });
    // A has not synced; force the stale write
    await expect(a.updateItem(forumOnB.id, { ...stale.payload, title: "A loses" })).rejects.toBeInstanceOf(ApiError);
    expect(a.item(forumOnB.id)!.payload.title).toBe("B wins"); // updateItem synced after the conflict
    await a.updateItem(forumOnB.id, { ...a.item(forumOnB.id)!.payload, title: "A after merge" });
    await b.sync();
    expect(b.item(forumOnB.id)!.payload.title).toBe("A after merge");

    // ---- trash / restore / delete propagate
    await a.trashItem(forumOnB.id);
    await b.sync();
    expect(b.item(forumOnB.id)!.trashed).toBe(true);
    await b.restoreItem(forumOnB.id);
    await a.sync();
    expect(a.item(forumOnB.id)!.trashed).toBe(false);
    await a.deleteItem(forumOnB.id);
    await b.sync();
    expect(b.item(forumOnB.id)).toBeUndefined();

    // ---- lock, then unlock offline from local state; wrong password fails
    const lockedA = a.lock();
    expect(a.items()).toHaveLength(0);
    await expect(lockedA.unlock("wrong password")).rejects.toThrow(/wrong master password/);
    const restored = await LockedDevice.restore(platform(kvA));
    const a2 = await restored!.unlock("a long master password");
    expect(a2.items().length).toBe(b.items().length);
    // and it can still talk to the server (refresh token persisted across lock)
    await a2.createItem(a2.personalVaultId!, { type: "note", title: "after unlock", createdAt: Date.now(), updatedAt: Date.now() });
    await b.sync();
    expect(b.search("after unlock")).toHaveLength(1);

    // ---- logout wipes local state
    await b.logout();
    expect(await LockedDevice.restore(platform(kvB))).toBeUndefined();
  });
});
