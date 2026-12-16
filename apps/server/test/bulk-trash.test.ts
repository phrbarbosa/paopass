/** Moving several items to the Trash at once (web vault selection mode) and undoing it. */
import { describe, expect, it } from "vitest";
import { exports } from "cloudflare:workers";
import { MemoryKV, hkdf, register, type Platform } from "@paopass/core";
import * as opaque from "../src/vendor/opaque/index.js";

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

describe("bulk trash", () => {
  it("trashes many items with one sync, skips those already there, and restores them", async () => {
    const { session: s } = await register(platform(), {
      email: "bulk@example.com",
      password: "bulk trash password",
      bootstrap: "test-bootstrap-token",
      deviceName: "laptop",
    });
    const vid = s.personalVaultId!;
    const login = (title: string, url: string) =>
      s.createItem(vid, { type: "login", title, urls: [{ url }], username: "me", password: "x", createdAt: 0, updatedAt: 0 });
    const a = await login("Client A", "https://a.ischolar.com.br");
    const b = await login("Client B", "https://b.ischolar.com.br");
    const keep = await login("Intranet", "https://intranet.ischolar.app");
    await s.trashItem(b);

    const picked = s.search("ischolar.com.br").map((i) => i.id);
    expect(new Set(picked)).toEqual(new Set([a])); // trashed items aren't in the list
    const seen: number[] = [];
    const r = await s.setTrashed([a, b], true, (n) => seen.push(n));
    expect(r.done).toEqual([a]); // b was already in the Trash
    expect(seen).toEqual([1]);
    expect(s.item(a)?.trashed).toBe(true);
    expect(s.item(keep)?.trashed).toBe(false);

    await s.setTrashed(r.done, false);
    expect(s.item(a)?.trashed).toBe(false);
    expect(s.item(a)?.payload.title).toBe("Client A");
  });
});
