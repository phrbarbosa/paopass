/**
 * Attacks by a malicious server (it controls D1) against the client's vault-key trust model.
 * Each test tampers with the database directly, like a compromised server would.
 */
import { describe, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import {
  LockedDevice,
  MemoryKV,
  b64u,
  aad,
  createAccount,
  createVaultKey,
  encrypt,
  hkdf,
  importKey,
  login,
  publicKeyFingerprint,
  randomBytes,
  register,
  sealVaultKey,
  signManifest,
  generateSignKeyPair,
  vaultKeyCommitment,
  type Platform,
  type Session,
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
    const inv = await owner.createInvite("member@example.com", "member", "victim password");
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
    const inv = await victim!.createInvite("alice2@example.com", "admin", "victim password");
    const reg = await register(pA, { email: "alice2@example.com", password: "alice2 password", invite: inv.code, deviceName: "a" });
    let a = reg.session;
    const inv2 = await a.createInvite("bob2@example.com", "member", "alice2 password");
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
    await b.confirmOwner(v2, publicKeyFingerprint(a.userId, a.publicKeys)); // compared in person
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

/**
 * A server that plants a NEW shared vault, with a key it chose, on a member's existing device:
 * the member may read it, but nothing is written into it until they confirm the owner's safety
 * number on this device; and a manifest must carry the fingerprint of the keys that verified it.
 */
describe("malicious server vs new shared vaults", () => {
  const login1 = (title: string, password: string) =>
    ({ type: "login", title, username: "me", password, createdAt: 0, updatedAt: 0 }) as const;
  const refused = { code: "vault_unverified" };
  const itemCount = async (vaultId: string) =>
    (await DB().prepare("SELECT COUNT(*) AS n FROM items WHERE vault_id = ?").bind(vaultId).first<{ n: number }>())!.n;
  async function member(email: string, p: Platform = platform()) {
    const inv = await victim!.createInvite(email, "member", "victim password");
    const reg = await register(p, { email, password: "member password", invite: inv.code, deviceName: "m" });
    await reg.session.sync();
    return reg;
  }
  /** Insert a shared vault directly in D1, as the server could, sealed to `to` and signed by `signSk`. */
  async function plantVault(o: { ownerId: string; signSk: Uint8Array; ownerFingerprint: string; to: Session }) {
    const vid = crypto.randomUUID();
    const vk = await createVaultKey(vid, 1);
    const manifest = {
      vaultId: vid,
      version: 1,
      ownerId: o.ownerId,
      prevHash: "",
      keyVersion: 1,
      keyCommit: await vaultKeyCommitment(vk),
      members: [
        { userId: o.ownerId, role: "owner" as const, fingerprint: o.ownerFingerprint },
        { userId: o.to.userId, role: "write" as const, fingerprint: publicKeyFingerprint(o.to.userId, o.to.publicKeys) },
      ],
    };
    await DB().batch([
      DB()
        .prepare(
          "INSERT INTO vaults (id, owner_id, kind, meta, manifest, manifest_version, created_at, updated_at) VALUES (?, ?, 'shared', ?, ?, 1, 0, 0)",
        )
        .bind(vid, o.ownerId, await meta(vk, "Family"), JSON.stringify(signManifest(manifest, o.signSk))),
      DB()
        .prepare(
          "INSERT INTO vault_members (vault_id, user_id, role, key_version, sealed_key, added_by, created_at) VALUES (?, ?, 'write', 1, ?, ?, 0)",
        )
        .bind(vid, o.to.userId, await sealVaultKey(vk, o.to.userId, o.to.publicKeys.encPk), o.ownerId),
      DB().prepare("UPDATE users SET account_rev = account_rev + 1 WHERE id = ?").bind(o.to.userId),
    ]);
    return { vid, vk };
  }
  const ownerFp = () => publicKeyFingerprint(victim!.userId, victim!.publicKeys);
  const fpOf = async (s: Session, userId: string) => (await s.directory(true)).find((u) => u.id === userId)!.fingerprint;

  it("a vault owned by a server-made account is read-only on an existing device: nothing is written under the server's key", async () => {
    const { session: m } = await member("planted-a@example.com");
    // the server fabricates an account whose keys it knows
    const zId = crypto.randomUUID();
    const z = await createAccount(await importKey(randomBytes(32)), zId);
    const zk = z.bundle.publicKeys;
    await DB()
      .prepare(
        `INSERT INTO users (id, email, role, opaque_record, wrapped_ak, wrapped_private_keys, enc_pk, sign_pk, self_sig, created_at, updated_at)
         VALUES (?, ?, 'admin', 'x', ?, ?, ?, ?, ?, 0, 0)`,
      )
      .bind(zId, "family-admin@example.com", z.bundle.wrappedAk, z.bundle.wrappedPrivateKeys, zk.encPk, zk.signPk, zk.selfSig)
      .run();
    const zFp = publicKeyFingerprint(zId, zk);
    const { vid } = await plantVault({ ownerId: zId, signSk: z.account.signSk, ownerFingerprint: zFp, to: m });

    await m.sync();
    await expect(m.createItem(vid, login1("Bank", "hunter2-secret"))).rejects.toMatchObject(refused);
    expect(await itemCount(vid)).toBe(0);
    const seen = m.vaults().find((v) => v.id === vid)!;
    expect(seen.name).toBe("Family"); // readable...
    expect(seen.verified).toBe(false); // ...and marked unverified
    expect((await m.vaultOwner(vid)).fingerprint).toBe(zFp);
    await expect(m.createItems(vid, [login1("Bank", "hunter2-secret")])).rejects.toMatchObject(refused);
    const mine = await m.createItem(m.personalVaultId!, login1("Mine", "personal-secret"));
    await expect(m.moveItem(mine, vid)).rejects.toMatchObject(refused);
    expect(m.item(mine)?.vaultId).toBe(m.personalVaultId); // the move didn't delete the original
    expect(await itemCount(vid)).toBe(0);
    // the member compares with the person they believe is the owner: the numbers differ
    await expect(m.confirmOwner(vid, ownerFp())).rejects.toThrow(/safety number/);
    expect(m.vaults().find((v) => v.id === vid)!.verified).toBe(false);
  });

  it("a vault 'owned' by the real owner but signed with server keys is rejected, and never shows the real owner's safety number", async () => {
    const worker = (exports as unknown as { default: Fetcher }).default;
    const owner = victim!;
    const z = await createAccount(await importKey(randomBytes(32)), owner.userId);
    // to THIS member only, the directory shows the real owner with server keys (no pin yet)
    const mp: Platform = {
      ...platform(),
      fetch: async (i: RequestInfo | URL, init?: RequestInit) => {
        const r = await worker.fetch(i, init);
        const url = i instanceof Request ? i.url : i.toString();
        if (!url.endsWith("/account/directory")) return r;
        const j = (await r.json()) as { users: { id: string; publicKeys: unknown }[] };
        for (const u of j.users) if (u.id === owner.userId) u.publicKeys = z.bundle.publicKeys;
        return new Response(JSON.stringify(j), { status: 200, headers: { "content-type": "application/json" } });
      },
    };
    const { session: m } = await member("planted-b@example.com", mp);
    const serverFp = publicKeyFingerprint(owner.userId, z.bundle.publicKeys);

    // (a) the manifest claims the real owner's fingerprint, but server keys verified it
    const a = await plantVault({ ownerId: owner.userId, signSk: z.account.signSk, ownerFingerprint: ownerFp(), to: m });
    await m.sync();
    expect(m.warnings.some((w) => w.vaultId === a.vid && w.reason === "manifest_invalid")).toBe(true);
    await expect(m.members(a.vid)).rejects.toThrow(/failed verification/);
    await expect(m.createItem(a.vid, login1("Bank", "s3cret"))).rejects.toThrow(/verification|unknown vault/);

    // (b) the manifest carries the server key's fingerprint: that is the number the member sees
    const b = await plantVault({ ownerId: owner.userId, signSk: z.account.signSk, ownerFingerprint: serverFp, to: m });
    await m.sync();
    const ownerRow = (await m.members(b.vid)).find((x) => x.role === "owner")!;
    expect(ownerRow.email).toBe(owner.email);
    expect(ownerRow.fingerprint).toBe(serverFp);
    expect(ownerRow.fingerprint).not.toBe(ownerFp());
    expect((await m.vaultOwner(b.vid)).fingerprint).toBe(serverFp);
    expect(m.vaults().find((v) => v.id === b.vid)!.verified).toBe(false);
    await expect(m.createItem(b.vid, login1("Bank", "s3cret"))).rejects.toMatchObject(refused);
    // comparing with the real owner (in person) shows a different number: confirmation is refused
    await expect(m.confirmOwner(b.vid, ownerFp())).rejects.toThrow(/safety number/);
    await expect(m.createItem(b.vid, login1("Bank", "s3cret"))).rejects.toMatchObject(refused);
    expect(await itemCount(b.vid)).toBe(0);
  });

  it("a real shared vault becomes writable once the member confirms the owner, on this device, and stays so", async () => {
    const owner = victim!;
    const kv = new MemoryKV();
    const { session: m, secretKey } = await member("planted-c@example.com", { ...platform(), kv });
    const v = await owner.createVault("Família");
    const shared = await owner.createItem(v, login1("Wi-Fi", "pao-de-queijo"));
    await owner.shareVault(v, m.userId, "write", await fpOf(owner, m.userId));
    await m.sync();
    expect(m.item(shared)?.payload.title).toBe("Wi-Fi"); // reading works before confirming
    await expect(m.updateItem(shared, { ...m.item(shared)!.payload, title: "changed" })).rejects.toMatchObject(refused);
    expect(m.vaults().find((x) => x.id === v)!.verified).toBe(false);
    await expect(m.addAttachment(shared, { name: "a.txt", mime: "text/plain", bytes: new Uint8Array([1]) })).rejects.toMatchObject(refused);
    expect((await m.members(v)).find((x) => x.role === "owner")!.fingerprint).toBe(ownerFp());

    await m.confirmOwner(v, ownerFp().replace(/ /g, ""));
    expect(m.vaults().find((x) => x.id === v)!.verified).toBe(true);
    const id = await m.createItem(v, login1("Streaming", "s3cret"));
    expect(m.item(id)?.vaultId).toBe(v);

    // persisted like the pins: survives lock/unlock and a re-login on the same device
    m.lock();
    const unlocked = await (await LockedDevice.restore({ ...platform(), kv }))!.unlock("member password");
    expect(unlocked.vaults().find((x) => x.id === v)!.verified).toBe(true);
    const again = (
      await login({ ...platform(), kv }, { email: "planted-c@example.com", password: "member password", secretKey, deviceName: "m" })
    ).session;
    expect(again.vaults().find((x) => x.id === v)!.verified).toBe(true);
    // another device of the same member has confirmed nothing yet
    const other = (await login(platform(), { email: "planted-c@example.com", password: "member password", secretKey, deviceName: "n" }))
      .session;
    expect(other.vaults().find((x) => x.id === v)!.verified).toBe(false);

    // state saved before this check existed (no full key pins, no confirmations) still loads and reads
    const st = (await kv.get<Record<string, unknown>>("paopass:state"))!;
    delete st.keyPins;
    delete st.confirmed;
    await kv.set("paopass:state", st);
    const legacy = await (await LockedDevice.restore({ ...platform(), kv }))!.unlock("member password");
    expect(legacy.item(shared)?.payload.title).toBe("Wi-Fi");
    expect(legacy.personalVaultId).toBeDefined();
    expect(legacy.vaults().find((x) => x.id === v)!.verified).toBe(false);
    await legacy.confirmOwner(v, ownerFp());
    expect(legacy.vaults().find((x) => x.id === v)!.verified).toBe(true);

    // the owner's keys change later: the key-change warning still fires and the pinned keys stay in use
    const fake = await createAccount(await importKey(randomBytes(32)), owner.userId);
    const real = owner.publicKeys;
    const setKeys = (k: { encPk: string; signPk: string; selfSig: string }) =>
      DB()
        .prepare("UPDATE users SET enc_pk = ?, sign_pk = ?, self_sig = ? WHERE id = ?")
        .bind(k.encPk, k.signPk, k.selfSig, owner.userId)
        .run();
    await setKeys(fake.bundle.publicKeys);
    try {
      await legacy.directory(true);
      await legacy.sync();
      expect(legacy.warnings.some((w) => w.reason === "key_changed")).toBe(true);
      expect((await legacy.vaultOwner(v)).fingerprint).toBe(ownerFp());
    } finally {
      await setKeys(real);
    }
  });

  it("an invite link's safety number confirms the inviter at sign-up, only when it matches", async () => {
    const owner = victim!;
    const { session: ok } = await member("invited-ok@example.com");
    expect(await ok.confirmInviter(ownerFp().replace(/ /g, ""))).toBe(true);
    const { session: bad } = await member("invited-bad@example.com");
    expect(await bad.confirmInviter("11111 11111 11111 11111 11111 11111 11111 11111")).toBe(false);
    const v = await owner.createVault("Invited");
    for (const s of [ok, bad]) await owner.shareVault(v, s.userId, "write", await fpOf(owner, s.userId));
    await ok.sync();
    await bad.sync();
    expect(ok.vaults().find((x) => x.id === v)!.verified).toBe(true);
    expect(bad.vaults().find((x) => x.id === v)!.verified).toBe(false);
    await ok.createItem(v, login1("Ok", "fine"));
    await expect(bad.createItem(v, login1("Bad", "nope"))).rejects.toMatchObject(refused);
  });
});
