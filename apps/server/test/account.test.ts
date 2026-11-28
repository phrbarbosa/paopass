import { describe, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import {
  ApiError,
  LockedDevice,
  MemoryKV,
  hkdf,
  login,
  parseTotp,
  randomBytes,
  register,
  totp,
  type Platform,
  type Session,
} from "@paopass/core";
import { app } from "../src/index.ts";
import type { AppEnv } from "../src/env.ts";
import { runMaintenance } from "../src/maintenance.ts";
import * as opaque from "../src/vendor/opaque/index.js";

const fastKdf = async (pw: string, salt: Uint8Array) => hkdf(new TextEncoder().encode(pw), salt, "test-local-kdf");
function platform(overrides: Partial<AppEnv> = {}, kv = new MemoryKV()): Platform {
  return {
    baseUrl: "https://pass.test/api/v1",
    opaque,
    kv,
    fetch: async (i: RequestInfo | URL, init?: RequestInit) => {
      if (!Object.keys(overrides).length) return (exports as unknown as { default: Fetcher }).default.fetch(i, init);
      const ctx = createExecutionContext();
      const res = await app.fetch(new Request(i, init), { ...(env as unknown as AppEnv), ...overrides }, ctx);
      await waitOnExecutionContext(ctx);
      return res;
    },
    localKdf: fastKdf,
  };
}
const R2 = () => (env as unknown as { FILES: R2Bucket }).FILES;

const OWNER = { email: "acct-owner@example.com", password: "account owner password" };
let ownerPromise: ReturnType<typeof register> | undefined;
const owner = () => (ownerPromise ??= register(platform(), { ...OWNER, bootstrap: "test-bootstrap-token", deviceName: "owner laptop" }));

async function member(
  email: string,
  password: string,
  role: "admin" | "member" = "member",
): Promise<{ session: Session; secretKey: string }> {
  const { session: o } = await owner();
  const inv = await o.createInvite(email, role, OWNER.password);
  return register(platform(), { email, password, invite: inv.code, deviceName: "phone" });
}

const rows = async (sql: string, id: string) => (await env.DB.prepare(sql).bind(id).first<number>("n")) ?? 0;

describe("changing the master password", () => {
  it("keeps the data, makes the old password useless and signs out other sessions", async () => {
    const creds = { email: "changer@example.com", password: "old master password" };
    const kv = new MemoryKV();
    const { session: a, secretKey } = await (async () => {
      const m = await member(creds.email, creds.password);
      return {
        session: (await login(platform({}, kv), { ...creds, secretKey: m.secretKey, deviceName: "laptop" })).session,
        secretKey: m.secretKey,
      };
    })();
    const { session: b } = await login(platform(), { ...creds, secretKey, deviceName: "tablet" });
    const id = await a.createItem(a.personalVaultId!, { type: "note", title: "survives", createdAt: 0, updatedAt: 0 });

    await expect(a.changeMasterPassword("wrong password", "new master password")).rejects.toThrow(/wrong master password/);
    await a.changeMasterPassword(creds.password, "new master password");

    await expect(b.sync()).rejects.toBeInstanceOf(ApiError);
    await a.sync();
    expect(a.item(id)?.payload.title).toBe("survives");
    await expect(login(platform(), { ...creds, secretKey, deviceName: "x" })).rejects.toThrow(/wrong e-mail, password or Secret Key/);
    const fresh = await login(platform(), { ...creds, password: "new master password", secretKey, deviceName: "x" });
    expect(fresh.session.item(id)?.payload.title).toBe("survives");

    const locked = a.lock();
    await expect(locked.unlock(creds.password)).rejects.toThrow(/wrong master password/);
    const restored = await LockedDevice.restore(platform({}, kv));
    expect((await restored!.unlock("new master password")).item(id)?.payload.title).toBe("survives");
    const events = (await fresh.session.activity()).map((e) => e.event);
    expect(events).toContain("password.changed");
  });
});

describe("deleting an account", () => {
  it("removes every row and file of the account, keeps a tombstone, and refuses while sharing a vault", async () => {
    const pw = "leaving member password";
    const { session: m } = await member("leaver@example.com", pw);
    const uid = m.userId;
    const personal = m.personalVaultId!;
    const item = await m.createItem(personal, { type: "note", title: "mine", createdAt: 0, updatedAt: 0 });
    const att = await m.addAttachment(item, { name: "f.bin", mime: "application/octet-stream", bytes: randomBytes(500) });
    await m.createAlias({ mode: "random" });
    await m.createSend({ text: "bye", maxViews: 1, expiresInHours: 1, origin: "https://pass.test" });
    const solo = await m.createVault("Solo");

    const { session: o } = await owner();
    const family = await o.createVault("Family");
    const fp = (await o.directory(true)).find((u) => u.id === uid)!.fingerprint;
    await o.shareVault(family, uid, "write", fp);
    const sharedByLeaver = await m.createVault("Shared by leaver");
    const ownerFp = (await m.directory(true)).find((u) => u.id === o.userId)!.fingerprint;
    await m.shareVault(sharedByLeaver, o.userId, "read", ownerFp);
    await expect(m.deleteAccount(pw)).rejects.toMatchObject({ status: 409, code: "owns_shared_vault" });
    await m.removeMember(sharedByLeaver, o.userId);

    await expect(m.deleteAccount("not my password")).rejects.toThrow(/wrong master password/);
    await m.deleteAccount(pw);

    for (const sql of [
      "SELECT COUNT(*) AS n FROM users WHERE id = ?",
      "SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?",
      "SELECT COUNT(*) AS n FROM devices WHERE user_id = ?",
      "SELECT COUNT(*) AS n FROM vault_members WHERE user_id = ?",
      "SELECT COUNT(*) AS n FROM vaults WHERE owner_id = ?",
      "SELECT COUNT(*) AS n FROM aliases WHERE user_id = ?",
      "SELECT COUNT(*) AS n FROM sends WHERE user_id = ?",
      "SELECT COUNT(*) AS n FROM twofa WHERE user_id = ?",
      "SELECT COUNT(*) AS n FROM attachments WHERE user_id = ?",
      "SELECT COUNT(*) AS n FROM audit_log WHERE user_id = ?",
      "SELECT COUNT(*) AS n FROM invites WHERE used_by = ?",
    ]) {
      expect(await rows(sql, uid), sql).toBe(0);
    }
    for (const vid of [personal, solo, sharedByLeaver]) {
      expect(await rows("SELECT COUNT(*) AS n FROM items WHERE vault_id = ?", vid)).toBe(0);
    }
    const tomb = await env.DB.prepare("SELECT detail FROM audit_log WHERE user_id IS NULL AND event = 'account.deleted'").all<{
      detail: string;
    }>();
    expect(tomb.results.map((r) => JSON.parse(r.detail))).toContainEqual({ user: uid });
    expect(tomb.results.map((r) => r.detail).join()).not.toContain("leaver@");

    const key = `v/${personal}/${att.id}`;
    expect(await R2().head(key)).not.toBeNull();
    await runMaintenance(env as unknown as AppEnv);
    expect(await R2().head(key)).toBeNull();

    await o.sync();
    await o.removeMember(family, uid);
    expect((await o.members(family)).map((x) => x.userId)).toEqual([o.userId]);
  });

  it("is refused for the instance owner", async () => {
    const { session: o } = await owner();
    await expect(o.deleteAccount(OWNER.password)).rejects.toMatchObject({ status: 403 });
  });
});

describe("administration", () => {
  it("lets the owner change roles and delete users, within the rules", async () => {
    const { session: o } = await owner();
    const { session: a } = await member("future-admin@example.com", "future admin password");
    const { session: v } = await member("victim-user@example.com", "victim user password");

    await o.setUserRole(a.userId, "admin", OWNER.password);
    expect((await o.adminUsers()).find((u) => u.id === a.userId)?.role).toBe("admin");
    await expect(a.setUserRole(v.userId, "admin", "future admin password")).rejects.toMatchObject({ status: 403 });
    await expect(o.setUserRole(o.userId, "member", OWNER.password)).rejects.toMatchObject({ status: 403 });
    await expect(a.deleteUser(a.userId, "future admin password")).rejects.toMatchObject({ status: 403 });
    await expect(a.deleteUser(o.userId, "future admin password")).rejects.toMatchObject({ status: 403 });

    await a.deleteUser(v.userId, "future admin password");
    expect((await o.adminUsers()).find((u) => u.id === v.userId)).toBeUndefined();
    expect((await a.activity()).map((e) => e.event)).toContain("admin.user_deleted");
    expect((await a.activity()).find((e) => e.event === "admin.role_changed")?.detail).toBe(
      JSON.stringify({ by: o.userId, role: "admin" }),
    );

    await o.setUserRole(a.userId, "member", OWNER.password);
    await a.sync();
    await expect(a.adminUsers()).rejects.toMatchObject({ status: 403 });
  });
});

describe("REQUIRE_2FA", () => {
  it("flags accounts without a second factor, blocks their writes, and still lets them enrol", async () => {
    const pw = "needs two factor password";
    const { secretKey } = await member("no2fa@example.com", pw);
    const strict = { REQUIRE_2FA: "true" };
    const res = await login(platform(strict), { email: "no2fa@example.com", password: pw, secretKey, deviceName: "strict" });
    expect(res.twofaRequired).toBe(true);
    const s = res.session;
    expect(s.twofaRequired).toBe(true);
    await expect(s.createItem(s.personalVaultId!, { type: "note", title: "x", createdAt: 0, updatedAt: 0 })).rejects.toMatchObject({
      status: 403,
      code: "twofa_required",
    });
    const start = await s.startTotp(pw);
    await s.confirmTotp(start.ticket, (await totp(parseTotp(start.uri))).code);
    await s.sync();
    expect(s.twofaRequired).toBe(false);
    await s.createItem(s.personalVaultId!, { type: "note", title: "now allowed", createdAt: 0, updatedAt: 0 });
  });
});
