/**
 * A malicious member of a shared vault (write role) writes item payloads crafted to break or
 * abuse the other members' clients. The vault key opens them, so the client must not trust
 * their shape: everything downstream (lists, URL matching, autofill, attachment requests)
 * assumes the types in packages/core/src/items/model.ts.
 */
import { describe, expect, it } from "vitest";
import { exports } from "cloudflare:workers";
import {
  MemoryKV,
  hkdf,
  loginMatches,
  publicKeyFingerprint,
  register,
  searchableText,
  type ItemPayload,
  type Platform,
} from "@paopass/core";
import * as opaque from "../src/vendor/opaque/index.js";

const fastKdf = async (pw: string, salt: Uint8Array) => hkdf(new TextEncoder().encode(pw), salt, "test-local-kdf");
function platform(): Platform {
  const worker = (exports as unknown as { default: Fetcher }).default;
  return {
    baseUrl: "https://pass.test/api/v1",
    opaque: opaque,
    kv: new MemoryKV(),
    fetch: (i, init) => worker.fetch(i, init),
    localKdf: fastKdf,
  };
}

let fam: ReturnType<typeof setup> | undefined;
const family = () => (fam ??= setup());
async function setup() {
  const { session: victim } = await register(platform(), {
    email: "victim@example.com",
    password: "victim password 123",
    bootstrap: "test-bootstrap-token",
    deviceName: "victim laptop",
  });
  const inv = await victim.createInvite("mallory@example.com", "member", "victim password 123");
  const { session: mallory } = await register(platform(), {
    email: "mallory@example.com",
    password: "mallory password 123",
    invite: inv.code,
    deviceName: "mallory phone",
  });
  const vaultId = await victim.createVault("Shared");
  const fp = (await victim.directory()).find((u) => u.id === mallory.userId)!.fingerprint;
  await victim.shareVault(vaultId, mallory.userId, "write", fp);
  await mallory.sync();
  // a family member who compared safety numbers in person (the attack is from inside the family)
  await mallory.confirmOwner(vaultId, publicKeyFingerprint(victim.userId, victim.publicKeys));
  return { victim, mallory, vaultId };
}

const evil = (p: Record<string, unknown>) => p as unknown as ItemPayload;

describe("hostile shared-vault member", () => {
  it("malformed payloads are normalised: matching, search and sorting keep working for every item", async () => {
    const { victim, mallory, vaultId } = await family();
    const now = Date.now();
    await victim.createItem(victim.personalVaultId!, {
      type: "login",
      title: "Bank",
      username: "me",
      password: "pw",
      urls: [{ url: "https://bank.example" }],
      createdAt: now,
      updatedAt: now,
    });
    await mallory.createItems(vaultId, [
      evil({ type: "login", title: { x: 1 }, urls: [{ url: 42 }, { url: ["https://bank.example"] }], createdAt: 1e308, updatedAt: "x" }),
      evil({ type: "login", title: "ok", urls: { url: "https://x.example" }, fields: [{ name: 1, kind: "nope", value: {} }, null] }),
      evil({ type: "card", title: 7, number: 4111111111111111, favorite: "yes", tags: ["a", 3, null] }),
      evil(JSON.parse('{"type":"identity","title":"id","firstName":["Mal"],"__proto__":{"polluted":true},"constructor":{"prototype":1}}')),
      evil({ type: "alias", title: "alias" }),
      evil({ type: "teleporter", title: "unknown type" }),
    ]);
    await victim.sync();

    const items = victim.items();
    // what the extension and the web vault do with every item
    for (const it of items) {
      const p = it.payload;
      expect(typeof p.title).toBe("string");
      expect(Number.isFinite(new Date(p.createdAt).getTime())).toBe(true);
      expect(Number.isFinite(new Date(p.updatedAt).getTime())).toBe(true);
      expect(() => searchableText(p)).not.toThrow();
      expect(() => p.title.localeCompare("x")).not.toThrow();
      if (p.type === "login") {
        expect(() => loginMatches(p, "https://bank.example/login")).not.toThrow();
        for (const u of p.urls ?? []) expect(typeof u.url).toBe("string");
      }
      for (const f of p.fields ?? []) {
        expect(typeof f.name).toBe("string");
        expect(typeof f.value).toBe("string");
        expect(["text", "hidden", "totp", "date", "url", "email", "phone"]).toContain(f.kind);
      }
      if (p.type === "card" && p.number !== undefined) expect(typeof p.number).toBe("string");
      if (p.type === "alias") expect(typeof p.address).toBe("string");
      expect(Object.getPrototypeOf(p)).toBe(Object.prototype);
    }
    // the honest item still matches; the unknown type is reported, not shown
    expect(
      items.filter((i) => i.payload.type === "login" && loginMatches(i.payload, "https://bank.example/")).map((i) => i.payload.title),
    ).toEqual(["Bank"]);
    expect(items.some((i) => (i.payload.type as string) === "teleporter")).toBe(false);
    expect(victim.warnings.some((w) => w.vaultId === vaultId)).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("an attachment id can't steer the victim's authenticated requests to another API route", async () => {
    const { victim, mallory, vaultId } = await family();
    const { address } = await victim.createAlias({ mode: "random" });
    const now = Date.now();
    const traversal = `../../../aliases/${address}`;
    const id = await mallory.createItem(
      vaultId,
      evil({
        type: "login",
        title: "Netflix",
        createdAt: now,
        updatedAt: now,
        attachments: [{ id: traversal, name: "receipt.pdf", size: 10, mime: "application/pdf", key: "A".repeat(43), chunks: 1 }],
      }),
    );
    await victim.sync();
    // the victim removes the "receipt": the request must not become DELETE /aliases/<address>
    await victim.removeAttachment(id, traversal).catch(() => {});
    await victim.getAttachment(id, traversal).catch(() => {});
    const { aliases } = await victim.aliases();
    expect(aliases.map((a) => a.address)).toContain(address);
    expect(victim.item(id)?.payload.attachments ?? []).toEqual([]);
  });

  it("a vault shared by a hostile owner can't break the vault list with a non-text name", async () => {
    const { victim, mallory } = await family();
    const theirs = await mallory.createVault({ evil: true } as unknown as string);
    const fp = (await mallory.directory()).find((u) => u.id === victim.userId)!.fingerprint;
    await mallory.shareVault(theirs, victim.userId, "read", fp);
    await victim.sync();
    const vaults = victim.vaults();
    expect(vaults.find((v) => v.id === theirs)?.name).toBe("(unreadable)");
    for (const v of vaults) expect(typeof v.name).toBe("string");
  });
});
