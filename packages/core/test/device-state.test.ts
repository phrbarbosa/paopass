/**
 * Frozen device state (fixtures/device-state-v1.json, generated once by scripts/gen-device-state.ts).
 *
 * Every installed browser and extension keeps a `paopass:state` record and vault caches written by
 * the deployed code. A change to how they are read (a renamed field, another AAD for the local
 * unlock or the sealed refresh token, a pin no longer consulted) would lock those devices out or
 * silently drop the trust decisions people made on them, and round-trip tests can't see it. This
 * test restores a LockedDevice from the frozen record and unlocks it through the real code path.
 * Never regenerate the fixture to make it pass: fix the code, or bump the state version.
 */
import { describe, expect, it } from "vitest";
import { ApiError, LockedDevice, MemoryKV, type OpaqueModule, type Platform } from "../src/index.ts";
import { generateDeviceKey } from "../src/client/device.ts";
import fixture from "./fixtures/device-state-v1.json" with { type: "json" };

const V = fixture.vaults;

async function restoreFixture() {
  const kv = new MemoryKV();
  const device = await generateDeviceKey();
  for (const [k, v] of Object.entries(structuredClone(fixture.kv))) {
    if (k === "paopass:state") (v as { device: unknown }).device = { ...(v as { device: object }).device, privateKey: device.privateKey };
    await kv.set(k, v);
  }
  // Offline: every request fails, but the bodies the client tried to send are kept.
  const sent: { url: string; body: string }[] = [];
  const p: Platform = {
    baseUrl: fixture.kv["paopass:state"].baseUrl,
    opaque: {} as OpaqueModule, // not used to unlock
    kv,
    fetch: async (i, init) => {
      sent.push({ url: new Request(i).url, body: typeof init?.body === "string" ? init.body : "" });
      throw new TypeError("offline");
    },
  };
  const locked = await LockedDevice.restore(p);
  return { locked: locked!, kv, sent };
}

describe("frozen device state v1", () => {
  it("restores a locked device from the stored record", async () => {
    const { locked } = await restoreFixture();
    expect(locked).toBeInstanceOf(LockedDevice);
    expect(locked.userId).toBe(fixture.kv["paopass:state"].userId);
    expect(locked.email).toBe("device-state@example.com");
    expect(locked.secretKey).toMatch(/^PP1-/);
  });

  it("refuses a wrong master password and unlocks offline with the right one", async () => {
    const { locked } = await restoreFixture();
    await expect(locked.unlock("not the password")).rejects.toMatchObject({ code: "invalid_credentials" } satisfies Partial<ApiError>);
    const s = await locked.unlock(fixture.masterPassword);
    expect(s.personalVaultId).toBe(V.personal);
    // the master-password step-up before an export is checked on this device while offline
    await expect(s.confirmMasterPassword("not the password")).rejects.toMatchObject({ code: "invalid_credentials" });
    await s.confirmMasterPassword(fixture.masterPassword);
  }, 60_000);

  it("reads the pins, confirmed safety numbers, vault pins and highest versions seen", async () => {
    const { locked, sent } = await restoreFixture();
    const s = await locked.unlock(fixture.masterPassword);
    const byId = new Map(s.vaults().map((v) => [v.id, v]));
    const titles = (vaultId: string) =>
      s
        .items()
        .filter((i) => i.vaultId === vaultId)
        .map((i) => i.payload.title);

    // personal vault: key wrapped under the Account Key
    expect(byId.get(V.personal)).toMatchObject({ name: "Personal", kind: "personal", verified: true });
    expect(titles(V.personal)).toEqual(["Personal note"]);

    // pins + keyPins: the owner's manifest verifies offline; confirmed: the vault is writable
    expect(byId.get(V.confirmed)).toMatchObject({ name: "Family", verified: true, memberCount: 2 });
    expect(titles(V.confirmed)).toEqual(["Family note"]);
    expect(await s.vaultOwner(V.confirmed)).toMatchObject({
      userId: fixture.people.owner.userId,
      fingerprint: fixture.people.owner.fingerprint,
      confirmed: true,
    });

    // a pinned owner nobody confirmed on this device: readable, not writable
    expect(byId.get(V.stranger)).toMatchObject({ name: "Stranger's", verified: false });
    expect(titles(V.stranger)).toEqual(["Stranger note"]);
    expect((await s.vaultOwner(V.stranger)).fingerprint).toBe(fixture.people.stranger.fingerprint);

    // vaultPins, keySeen and manifestSeen each turn one otherwise valid vault away
    for (const id of [V.ownerMoved, V.keyRolledBack, V.manifestRolledBack]) {
      expect(byId.get(id)).toMatchObject({ verified: false, memberCount: 0 });
      expect(titles(id)).toEqual([]);
    }
    const reasons = (id: string) => s.warnings.filter((w) => w.vaultId === id).map((w) => w.reason);
    expect(reasons(V.ownerMoved)).toContain("owner_changed");
    expect(reasons(V.keyRolledBack)).toContain("vault_key_invalid");
    expect(reasons(V.manifestRolledBack)).toContain("manifest_rollback");

    // the sealed refresh token opens: the first request tries to refresh with it
    const refresh = sent.find((r) => r.url.endsWith("/auth/refresh"));
    expect(refresh && JSON.parse(refresh.body)).toEqual({ refreshToken: fixture.refreshToken });
  }, 60_000);
});
