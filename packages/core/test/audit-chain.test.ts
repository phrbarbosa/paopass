import { describe, expect, it } from "vitest";
import { type ChainedAuditRow, auditCanonical, auditHash, verifyAuditChain } from "../src/crypto/audit-chain.ts";

function chain(n: number, start = ""): ChainedAuditRow[] {
  const rows: ChainedAuditRow[] = [];
  let prev = start;
  for (let i = 0; i < n; i++) {
    const row = { userId: "u1", at: 1000 + i, event: `e${i}`, deviceId: null, ip: "192.0.2.1", country: null, ua: "ua", detail: null };
    const hash = auditHash(prev, row);
    rows.push({ ...row, id: i + 1, prevHash: prev, hash });
    prev = hash;
  }
  return rows;
}

describe("activity log hash chain", () => {
  it("binds every field of the row and the previous hash", () => {
    const row = { userId: "u", at: 1, event: "x", deviceId: "d", ip: "i", country: "c", ua: "a", detail: '{"k":1}' };
    expect(auditCanonical(row)).toBe('["u",1,"x","d","i","c","a","{\\"k\\":1}"]');
    const h = auditHash("", row);
    expect(h).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(auditHash("p", row)).not.toBe(h);
    for (const k of Object.keys(row) as (keyof typeof row)[]) {
      expect(auditHash("", { ...row, [k]: k === "at" ? 2 : "changed" }), k).not.toBe(h);
    }
  });

  it("accepts an intact chain and pinpoints edits, deletions and broken links", () => {
    const rows = chain(5);
    expect(verifyAuditChain(rows)).toEqual({ ok: true, checked: 5 });
    expect(verifyAuditChain(rows.slice(2))).toEqual({ ok: true, checked: 3 });
    expect(verifyAuditChain([])).toEqual({ ok: true, checked: 0 });

    const edited = rows.map((r) => (r.id === 3 ? { ...r, ip: "198.51.100.1" } : r));
    expect(verifyAuditChain(edited)).toEqual({ ok: false, checked: 2, brokenAt: 3 });
    expect(verifyAuditChain(rows.filter((r) => r.id !== 2))).toEqual({ ok: false, checked: 1, brokenAt: 3 });
    const noPrev = rows.map((r) => (r.id === 4 ? { ...r, prevHash: null } : r));
    expect(verifyAuditChain(noPrev)).toMatchObject({ ok: false, brokenAt: 4 });
  });

  it("skips rows from before chaining existed", () => {
    const legacy: ChainedAuditRow = { ...chain(1)[0]!, id: 0, prevHash: null, hash: null };
    const rows = [legacy, ...chain(2)];
    expect(verifyAuditChain(rows)).toEqual({ ok: true, checked: 2 });
  });

  it("rejects a hashless row once the chain has started (a malicious server can't use it to hide an edit)", () => {
    const rows = chain(5);
    const nulled = rows.map((r) => (r.id === 3 ? { ...r, hash: null, prevHash: null, event: "forged" } : r));
    expect(verifyAuditChain(nulled)).toEqual({ ok: false, checked: 2, brokenAt: 3 });
    // Rows 3 and 4 deleted, a hashless spacer put in their place.
    const spacer: ChainedAuditRow = { ...rows[2]!, id: 3, hash: null, prevHash: null };
    expect(verifyAuditChain([rows[0]!, rows[1]!, spacer, rows[4]!])).toMatchObject({ ok: false, brokenAt: 3 });
    // Turning the start of the chain into "legacy" rows doesn't work either: the next row doesn't start a chain.
    const prefix = rows.map((r) => (r.id <= 2 ? { ...r, hash: null, prevHash: null } : r));
    expect(verifyAuditChain(prefix)).toMatchObject({ ok: false, brokenAt: 3 });
  });

  it("rejects duplicate or unordered ids", () => {
    const rows = chain(3);
    expect(verifyAuditChain([rows[0]!, rows[1]!, rows[1]!, rows[2]!])).toMatchObject({ ok: false, brokenAt: 2 });
    expect(verifyAuditChain([rows[1]!, rows[0]!])).toMatchObject({ ok: false, brokenAt: 1 });
  });
});
