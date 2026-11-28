/**
 * Attacks by a malicious server (it controls D1) against the client's vault-key trust model.
 * Each test tampers with the database directly, like a compromised server would.
 */
import { describe, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import {
  MemoryKV,
  b64u,
  aad,
  createVaultKey,
  encrypt,
  hkdf,
  login,
  register,
  sealVaultKey,
  signManifest,
  generateSignKeyPair,
  type Platform,
  type SignedManifest,
} from "@paopass/core";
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
const DB = () => (env as unknown as { DB: D1Database }).DB;
const meta = async (vk: Awaited<ReturnType<typeof createVaultKey>>, name: string) =>
  b64u(await encrypt(vk.key, new TextEncoder().encode(JSON.stringify({ name })), aad("vault-meta", vk.vaultId)));

let victim: import("@paopass/core").Session | undefined;

describe("malicious server vs vault keys", () => {
  it("can't make a client use a server-chosen key for the personal vault, or fake a new personal vault", async () => {
    const { secretKey, session: a } = await register(platform(), {
      email: "victim@example.com",
      password: "victim password",
      bootstrap: "test-bootstrap-token",
      deviceName: "x",
    });
    victim = a;
    const pv = a.personalVaultId!;
    const evil = await createVaultKey(pv, 2);
    // swap the sealed key + bump key version, re-encrypt meta, as the server could
    await DB().batch([
      DB()
        .prepare("UPDATE vault_members SET sealed_key = ?, key_version = 2 WHERE vault_id = ?")
        .bind(await sealVaultKey(evil, a.userId, a.publicKeys.encPk), pv),
      DB()
        .prepare("UPDATE vaults SET key_version = 2, meta = ?, rev = rev + 1 WHERE id = ?")
        .bind(await meta(evil, "Personal"), pv),
    ]);
    // a fresh device (no pins) and the existing device both refuse it
    const fresh = (await login(platform(), { email: "victim@example.com", password: "victim password", secretKey, deviceName: "new" }))
      .session;
    for (const s of [a, fresh]) {
      await s.sync();
      expect(s.warnings.some((w) => w.vaultId === pv && w.reason === "vault_key_invalid")).toBe(true);
      expect(s.personalVaultId).toBeUndefined();
      await expect(s.createItem(pv, { type: "note", title: "leak?", createdAt: 0, updatedAt: 0 })).rejects.toThrow(
        /verification|unknown vault/,
      );
    }

    // a server-fabricated "personal" vault is not accepted either
    const fakeId = crypto.randomUUID();
    const fk = await createVaultKey(fakeId);
    await DB().batch([
      DB()
        .prepare("INSERT INTO vaults (id, owner_id, kind, meta, created_at, updated_at) VALUES (?, ?, 'personal', ?, 0, 0)")
        .bind(fakeId, a.userId, await meta(fk, "Personal")),
      DB()
        .prepare(
          "INSERT INTO vault_members (vault_id, user_id, role, key_version, sealed_key, added_by, created_at) VALUES (?, ?, 'owner', 1, ?, ?, 0)",
        )
        .bind(fakeId, a.userId, await sealVaultKey(fk, a.userId, a.publicKeys.encPk), a.userId),
    ]);
    await fresh.sync();
    expect(fresh.personalVaultId).toBeUndefined();
    expect(fresh.vaults().find((v) => v.id === fakeId)?.name).toMatch(/untrusted/);
  });

  it("can't hand a member a key the owner didn't commit to, nor make the owner seal to injected or substituted keys", async () => {
    const owner = victim!;
    const inv = await owner.api.request<{ code: string }>("POST", "/admin/invites", { email: "member@example.com", role: "member" });
    const { session: m } = await register(platform(), {
      email: "member@example.com",
      password: "member password",
      invite: inv.code,
      deviceName: "m",
    });
    const fp = async () => (await owner.directory(true)).find((u) => u.id === m.userId)!.fingerprint;

    // ---- A: server gives the member a different vault key (bumped version, no owner manifest)
    const v1 = await owner.createVault("Shared A");
    await owner.createItem(v1, { type: "note", title: "family secret", createdAt: 0, updatedAt: 0 });
    await owner.shareVault(v1, m.userId, "write", await fp());
    await m.sync();
    expect(m.vaults().find((v) => v.id === v1)?.name).toBe("Shared A");
    const evil = await createVaultKey(v1, 2);
    await DB().batch([
      DB()
        .prepare("UPDATE vault_members SET sealed_key = ?, key_version = 2 WHERE vault_id = ? AND user_id = ?")
        .bind(await sealVaultKey(evil, m.userId, m.publicKeys.encPk), v1, m.userId),
      DB().prepare("UPDATE vaults SET key_version = 2, rev = rev + 1 WHERE id = ?").bind(v1),
    ]);
    await m.sync();
    expect(m.warnings.some((w) => w.vaultId === v1 && (w.reason === "manifest_invalid" || w.reason === "vault_key_invalid"))).toBe(true);
    await expect(m.createItem(v1, { type: "note", title: "would leak", createdAt: 0, updatedAt: 0 })).rejects.toThrow(
      /verification|unknown vault/,
    );

    // ---- B: server injects a member into the stored manifest; the owner refuses to build on it
    const v2 = await owner.createVault("Shared B");
    await owner.shareVault(v2, m.userId, "write", await fp());
    const row = await DB().prepare("SELECT manifest FROM vaults WHERE id = ?").bind(v2).first<{ manifest: string }>();
    const sm = JSON.parse(row!.manifest) as SignedManifest;
    const attacker = generateSignKeyPair();
    const forged = signManifest(
      { ...sm.m, version: sm.m.version + 1, members: [...sm.m.members, { userId: crypto.randomUUID(), role: "write", fingerprint: "x" }] },
      attacker.secretKey,
    );
    await DB()
      .prepare("UPDATE vaults SET manifest = ?, manifest_version = manifest_version + 1, rev = rev + 1 WHERE id = ?")
      .bind(JSON.stringify(forged), v2)
      .run();
    await owner.sync();
    await expect(owner.rotateVaultKey(v2)).rejects.toThrow(/failed verification/);
    await expect(owner.setMemberRole(v2, m.userId, "read")).rejects.toThrow(/failed verification/);

    // ---- C: server swaps the member's public keys in the directory; rotation refuses to seal to them
    const v3 = await owner.createVault("Shared C");
    await owner.shareVault(v3, m.userId, "write", await fp());
    const { createAccount, importKey, randomBytes } = await import("@paopass/core");
    const fake = await createAccount(await importKey(randomBytes(32)), m.userId);
    await DB()
      .prepare("UPDATE users SET enc_pk = ?, sign_pk = ?, self_sig = ? WHERE id = ?")
      .bind(fake.bundle.publicKeys.encPk, fake.bundle.publicKeys.signPk, fake.bundle.publicKeys.selfSig, m.userId)
      .run();
    await expect(owner.rotateVaultKey(v3)).rejects.toThrow(/keys of member .* changed/);
    // and sharing a new vault with the substituted key fails the safety-number check the user compared
    const v4 = await owner.createVault("Shared D");
    await expect(
      owner.shareVault(v4, m.userId, "read", await fp().then(() => "11111 11111 11111 11111 11111 11111 11111 11111")),
    ).rejects.toThrow(/safety number/);
  });

  it("closes the gaps found in verification: personal relabel, key rollback, re-login pins, rotation race", async () => {
    const kvA = new MemoryKV();
    const pA = { ...platform(), kv: kvA };
    const inv = await victim!.api.request<{ code: string }>("POST", "/admin/invites", { email: "alice2@example.com", role: "admin" });
    const reg = await register(pA, { email: "alice2@example.com", password: "alice2 password", invite: inv.code, deviceName: "a" });
    let a = reg.session;
    const inv2 = await a.api.request<{ code: string }>("POST", "/admin/invites", { email: "bob2@example.com", role: "member" });
    const { session: b } = await register(platform(), {
      email: "bob2@example.com",
      password: "bob2 password",
      invite: inv2.code,
      deviceName: "b",
    });

    // (1) the real personal vault relabeled as a "shared" vault owned by bob with a bob-signed manifest
    const pv = a.personalVaultId!;
    const fake = await createVaultKey(pv, 1);
    const { vaultKeyCommitment, publicKeyFingerprint } = await import("@paopass/core");
    const bobSignSk = (b as unknown as { account: { signSk: Uint8Array } }).account.signSk;
    const m = {
      vaultId: pv,
      version: 1,
      ownerId: b.userId,
      prevHash: "",
      keyVersion: 1,
      keyCommit: await vaultKeyCommitment(fake),
      members: [
        { userId: b.userId, role: "owner" as const, fingerprint: "x" },
        { userId: a.userId, role: "write" as const, fingerprint: publicKeyFingerprint(a.userId, a.publicKeys) },
      ],
    };
    const snapshot = await DB().prepare("SELECT owner_id, kind, manifest, manifest_version FROM vaults WHERE id = ?").bind(pv).first();
    const snapMember = await DB()
      .prepare("SELECT sealed_key FROM vault_members WHERE vault_id = ?")
      .bind(pv)
      .first<{ sealed_key: string }>();
    await DB().batch([
      DB()
        .prepare("UPDATE vaults SET owner_id = ?, kind = 'shared', manifest = ?, manifest_version = 1, rev = rev + 1 WHERE id = ?")
        .bind(b.userId, JSON.stringify(signManifest(m, bobSignSk)), pv),
      DB()
        .prepare("UPDATE vault_members SET sealed_key = ? WHERE vault_id = ? AND user_id = ?")
        .bind(await sealVaultKey(fake, a.userId, a.publicKeys.encPk), pv, a.userId),
    ]);
    const fresh = (
      await login(platform(), { email: "alice2@example.com", password: "alice2 password", secretKey: reg.secretKey, deviceName: "fresh" })
    ).session;
    expect(fresh.personalVaultId).toBeUndefined();
    expect(fresh.warnings.some((w) => w.vaultId === pv)).toBe(true);
    await DB().batch([
      DB()
        .prepare("UPDATE vaults SET owner_id = ?, kind = ?, manifest = ?, manifest_version = ?, rev = rev + 1 WHERE id = ?")
        .bind(snapshot!.owner_id, snapshot!.kind, snapshot!.manifest, snapshot!.manifest_version, pv),
      DB().prepare("UPDATE vault_members SET sealed_key = ? WHERE vault_id = ? AND user_id = ?").bind(snapMember!.sealed_key, pv, a.userId),
    ]);

    // (2) owner key rollback after a rotation is refused
    const v = await a.createVault("Rollback target");
    const fp = (await a.directory(true)).find((u) => u.id === b.userId)!.fingerprint;
    await a.shareVault(v, b.userId, "write", fp);
    const old = await DB()
      .prepare("SELECT sealed_key FROM vault_members WHERE vault_id = ? AND user_id = ?")
      .bind(v, a.userId)
      .first<{ sealed_key: string }>();
    await a.rotateVaultKey(v);
    await DB().batch([
      DB()
        .prepare("UPDATE vault_members SET sealed_key = ?, key_version = 1 WHERE vault_id = ? AND user_id = ?")
        .bind(old!.sealed_key, v, a.userId),
      DB().prepare("UPDATE vaults SET key_version = 1, rev = rev + 1 WHERE id = ?").bind(v),
    ]);
    await a.sync();
    await expect(a.createItem(v, { type: "note", title: "under old key?", createdAt: 0, updatedAt: 0 })).rejects.toThrow(
      /verification|unknown vault/,
    );

    // (3) pins survive a forced re-login of the same user on the same device
    a = (await login(pA, { email: "alice2@example.com", password: "alice2 password", secretKey: reg.secretKey, deviceName: "a" })).session;
    expect(a.warnings.some((w) => w.vaultId === v)).toBe(true); // still refuses the rolled-back key

    // (4) a member's edit landing during the owner's rotation aborts the rotation instead of being clobbered
    const v2 = await a.createVault("Race target");
    await a.shareVault(v2, b.userId, "write", fp);
    const itemId = await a.createItem(v2, { type: "note", title: "v1", createdAt: 0, updatedAt: 0 });
    await b.sync();
    const worker = (exports as unknown as { default: Fetcher }).default;
    let raced = false;
    const racing: Platform = {
      ...platform(),
      kv: pA.kv,
      fetch: async (i: RequestInfo | URL, init?: RequestInit) => {
        if (!raced && (i instanceof Request ? i.url : i.toString()).endsWith(`/vaults/${v2}/rotate`)) {
          raced = true;
          await b.updateItem(itemId, { ...b.item(itemId)!.payload, title: "edited by bob mid-rotation" });
        }
        return worker.fetch(i, init);
      },
    };
    const a2 = (
      await login(racing, { email: "alice2@example.com", password: "alice2 password", secretKey: reg.secretKey, deviceName: "a" })
    ).session;
    await expect(a2.rotateVaultKey(v2)).rejects.toMatchObject({ status: 409 });
    await a2.sync();
    expect(a2.item(itemId)!.payload.title).toBe("edited by bob mid-rotation");
    await a2.rotateVaultKey(v2); // and a clean retry succeeds
    await b.sync();
    expect(b.item(itemId)!.payload.title).toBe("edited by bob mid-rotation");
  });
});
