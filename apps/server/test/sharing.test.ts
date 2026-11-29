import { describe, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import {
  MemoryKV,
  generateSignKeyPair,
  hkdf,
  login,
  publicKeyFingerprint,
  register,
  signManifest,
  type Platform,
  type SignedManifest,
} from "@paopass/core";
import * as opaque from "../src/vendor/opaque/index.js";

const fastKdf = async (pw: string, salt: Uint8Array) => hkdf(new TextEncoder().encode(pw), salt, "test-local-kdf");
function platform(): Platform {
  const worker = (exports as unknown as { default: Fetcher }).default;
  return {
    baseUrl: "https://pass.test/api/v1",
    opaque: opaque,
    kv: new MemoryKV(),
    fetch: (i: RequestInfo | URL, init?: RequestInit) => worker.fetch(i, init),
    localKdf: fastKdf,
  };
}
const now = () => Date.now();

describe("family sharing", () => {
  it("shares a vault with signed membership, syncs edits both ways, and rotates keys on removal", async () => {
    const { session: owner } = await register(platform(), {
      email: "mom@example.com",
      password: "mom password 123",
      bootstrap: "test-bootstrap-token",
      deviceName: "mom laptop",
    });
    const inv = await owner.createInvite("kid@example.com", "member", "mom password 123");
    const { session: kid, secretKey: kidSk } = await register(platform(), {
      email: "kid@example.com",
      password: "kid password 123",
      invite: inv.code,
      deviceName: "kid phone",
    });

    const vaultId = await owner.createVault("Família");
    const netflix = await owner.createItem(vaultId, {
      type: "login",
      title: "Netflix",
      username: "family",
      password: "n3tfl1x",
      createdAt: now(),
      updatedAt: now(),
    });

    // personal vaults can't be shared; members must be verified by safety number if given
    await expect(owner.shareVault(owner.personalVaultId!, kid.userId, "read", "x")).rejects.toThrow(/personal/);
    await expect(owner.shareVault(vaultId, kid.userId, "write", "00000 00000")).rejects.toThrow(/safety number/);
    const kidFp = (await owner.directory()).find((u) => u.id === kid.userId)!.fingerprint;
    await owner.shareVault(vaultId, kid.userId, "write", kidFp);
    expect((await owner.members(vaultId)).map((m) => [m.email, m.role]).sort()).toEqual([
      ["kid@example.com", "write"],
      ["mom@example.com", "owner"],
    ]);

    await kid.sync();
    expect(kid.vaults().find((v) => v.id === vaultId)).toMatchObject({ name: "Família", role: "write", memberCount: 2 });
    expect(kid.item(netflix)!.payload).toMatchObject({ password: "n3tfl1x" });
    expect(kid.warnings).toEqual([]);

    // the kid saves nothing there until they compare mom's safety number with her
    await expect(kid.updateItem(netflix, { ...kid.item(netflix)!.payload, title: "too early" })).rejects.toMatchObject({
      code: "vault_unverified",
    });
    expect(kid.vaults().find((v) => v.id === vaultId)!.verified).toBe(false);
    await kid.confirmOwner(vaultId, publicKeyFingerprint(owner.userId, owner.publicKeys));
    expect(kid.vaults().find((v) => v.id === vaultId)!.verified).toBe(true);

    // kid edits, mom sees it
    await kid.updateItem(netflix, { ...kid.item(netflix)!.payload, title: "Netflix (kid)" });
    await owner.sync();
    expect(owner.item(netflix)!.payload.title).toBe("Netflix (kid)");

    // only the owner manages membership
    await expect(kid.shareVault(vaultId, owner.userId, "read", "x")).rejects.toThrow(/owner/);

    // downgrade to read: kid can no longer write
    await owner.setMemberRole(vaultId, kid.userId, "read");
    await kid.sync();
    await expect(kid.updateItem(netflix, { ...kid.item(netflix)!.payload, title: "x" })).rejects.toThrow();

    // remove kid: key rotates, kid loses the vault, mom keeps reading everything
    await owner.removeMember(vaultId, kid.userId);
    await kid.sync();
    expect(kid.vaults().some((v) => v.id === vaultId)).toBe(false);
    expect(kid.item(netflix)).toBeUndefined();
    expect(owner.vaults().find((v) => v.id === vaultId)).toMatchObject({ name: "Família", memberCount: 1 });
    expect(owner.item(netflix)!.payload.title).toBe("Netflix (kid)");
    const added = await owner.createItem(vaultId, { type: "note", title: "after rotation", createdAt: now(), updatedAt: now() });
    expect(owner.item(added)).toBeDefined();
    expect(owner.warnings).toEqual([]);

    // a malicious server rewrites a manifest to add an attacker: the owner's client flags it
    const v2 = await owner.createVault("Tamper target");
    const row = await (env as unknown as { DB: D1Database }).DB.prepare("SELECT manifest FROM vaults WHERE id = ?")
      .bind(v2)
      .first<{ manifest: string }>();
    const sm = JSON.parse(row!.manifest) as SignedManifest;
    const attacker = generateSignKeyPair();
    const forged = signManifest(
      { ...sm.m, version: 2, members: [...sm.m.members, { userId: kid.userId, role: "write", fingerprint: "x" }] },
      attacker.secretKey,
    );
    await (env as unknown as { DB: D1Database }).DB.prepare(
      "UPDATE vaults SET manifest = ?, manifest_version = 2, rev = rev + 1 WHERE id = ?",
    )
      .bind(JSON.stringify(forged), v2)
      .run();
    await owner.sync();
    expect(owner.warnings).toContainEqual({ vaultId: v2, reason: "manifest_invalid" });

    // a fresh login of the kid also has no access
    const kid2 = (
      await login(platform(), { email: "kid@example.com", password: "kid password 123", secretKey: kidSk, deviceName: "kid tablet" })
    ).session;
    expect(kid2.vaults().some((v) => v.id === vaultId)).toBe(false);
  });
});
