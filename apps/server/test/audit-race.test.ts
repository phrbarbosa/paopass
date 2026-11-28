import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { verifyAuditChain } from "@paopass/core";
import type { AppEnv } from "../src/env.ts";
import { AuditLog, auditBatch, writeAudit } from "../src/lib/audit.ts";

const e = env as unknown as AppEnv;
const req = () => new Request("https://pass.test/", { headers: { "CF-Connecting-IP": "192.0.2.10", "User-Agent": "test" } });

async function chainOf(userId: string) {
  const { results } = await e.DB.prepare(
    `SELECT id, user_id AS userId, at, event, device_id AS deviceId, ip, country, ua, detail, prev_hash AS prevHash, hash
     FROM audit_log WHERE user_id = ? ORDER BY id`,
  )
    .bind(userId)
    .all<Parameters<typeof verifyAuditChain>[0][number]>();
  return results;
}

describe("audit chain writes", () => {
  it("a writer that loses the race for the chain head retries instead of dropping its event", async () => {
    const userId = crypto.randomUUID();
    await writeAudit(e, req(), { userId, event: "login.success" });

    // Request A reads the head and builds its batch (an action plus its event)...
    const log = new AuditLog(e, req());
    const event = await log.stmt({ userId, event: "2fa.disabled" });
    const action = e.DB.prepare("INSERT INTO maintenance_state (k, v) VALUES (?, 'x')").bind(`race-${userId}`);
    // ...while request B appends to the same chain first.
    await writeAudit(e, req(), { userId, event: "device.revoked" });

    // A plain batch with the stale event is refused as a whole: no fork, and no action without its event.
    await expect(e.DB.batch([action, event])).rejects.toThrow(/audit_chain_moved/);
    expect(await e.DB.prepare("SELECT 1 AS x FROM maintenance_state WHERE k = ?").bind(`race-${userId}`).first()).toBeNull();

    await auditBatch(e, [action, event]);
    const rows = await chainOf(userId);
    expect(rows.map((r) => r.event)).toEqual(["login.success", "device.revoked", "2fa.disabled"]);
    expect(verifyAuditChain(rows)).toEqual({ ok: true, checked: 3 });
    expect(await e.DB.prepare("SELECT 1 AS x FROM maintenance_state WHERE k = ?").bind(`race-${userId}`).first()).not.toBeNull();
  });

  it("chains two events of one user built by separate loggers in one batch", async () => {
    const userId = crypto.randomUUID();
    const a = await new AuditLog(e, req()).stmt({ userId, event: "user.disabled" });
    const b = await new AuditLog(e, req()).stmt({ userId, event: "admin.role_changed" });
    await auditBatch(e, [a, b]);
    const rows = await chainOf(userId);
    expect(rows.map((r) => r.event)).toEqual(["user.disabled", "admin.role_changed"]);
    expect(verifyAuditChain(rows).ok).toBe(true);
  });

  it("concurrent writers to one chain all land, in some order, on one unbroken chain", async () => {
    const userId = crypto.randomUUID();
    await Promise.all(Array.from({ length: 6 }, (_, i) => writeAudit(e, req(), { userId, event: "reauth", detail: { i } })));
    const rows = await chainOf(userId);
    expect(rows).toHaveLength(6);
    expect(verifyAuditChain(rows)).toEqual({ ok: true, checked: 6 });
  });
});
