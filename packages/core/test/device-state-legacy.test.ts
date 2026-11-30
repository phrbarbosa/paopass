/**
 * Frozen device state as the code deployed at commit bcfce71 wrote it (fixtures/
 * device-state-v1-legacy.json, generated once by scripts/gen-device-state-legacy.ts with that
 * commit's own client and server). Those devices pinned other people's signing keys only
 * (`pins`) and never wrote `keyPins` or `confirmed`: today's code must still unlock them, verify
 * their shared vaults with those pins while offline, show the owner's safety number and let it be
 * confirmed, without the server. device-state.test.ts covers the newer shape.
 */
import { describe, expect, it } from "vitest";
import { LockedDevice, MemoryKV, type OpaqueModule, type Platform } from "../src/index.ts";
import { generateDeviceKey } from "../src/client/device.ts";
import fixture from "./fixtures/device-state-v1-legacy.json" with { type: "json" };

const V = fixture.vaults;
const STATE = "paopass:state";

async function restoreFixture(o: { online?: boolean; directory?: unknown } = {}) {
  const kv = new MemoryKV();
  const device = await generateDeviceKey();
  for (const [k, v] of Object.entries(structuredClone(fixture.kv))) {
    if (k === STATE) (v as { device: unknown }).device = { ...(v as { device: object }).device, privateKey: device.privateKey };
    await kv.set(k, v);
  }
  const sent: { url: string; body: string }[] = [];
  const p: Platform = {
    baseUrl: fixture.kv[STATE].baseUrl,
    opaque: {} as OpaqueModule, // not used to unlock
    kv,
    fetch: async (i, init) => {
      const url = new Request(i).url;
      sent.push({ url, body: typeof init?.body === "string" ? init.body : "" });
      if (!o.online) throw new TypeError("offline");
      // online: only enough of a server to refresh the session and answer the directory
      if (url.endsWith("/auth/refresh")) return Response.json({ accessToken: "at", refreshToken: "rt2", expiresIn: 900 });
      if (url.endsWith("/account/directory")) return Response.json(o.directory ?? fixture.directory);
      throw new TypeError("offline");
    },
  };
  return { locked: (await LockedDevice.restore(p))!, kv, sent };
}

describe("frozen device state v1, as deployed before keyPins/confirmed (bcfce71)", () => {
  it("is the legacy shape", () => {
    const st = fixture.kv[STATE] as Record<string, unknown>;
    expect(st).not.toHaveProperty("keyPins");
    expect(st).not.toHaveProperty("confirmed");
    expect(Object.keys(st.pins as object).sort()).toEqual([fixture.people.owner.userId, fixture.people.stranger.userId].sort());
  });

  it("unlocks offline and verifies the shared vaults with the signing-key pins alone", async () => {
    const { locked, sent } = await restoreFixture();
    expect(locked.email).toBe("legacy-device@example.com");
    await expect(locked.unlock("not the password")).rejects.toMatchObject({ code: "invalid_credentials" });
    const s = await locked.unlock(fixture.masterPassword);
    expect(s.personalVaultId).toBe(V.personal);
    const byId = new Map(s.vaults().map((v) => [v.id, v]));
    const titles = (id: string) =>
      s
        .items()
        .filter((i) => i.vaultId === id)
        .map((i) => i.payload.title);
    expect(byId.get(V.personal)).toMatchObject({ name: "Personal", verified: true });
    expect(titles(V.personal)).toEqual(["Personal note"]);
    // readable, membership verified with the pin; not confirmed on this device yet, so read-only
    expect(byId.get(V.family)).toMatchObject({ name: "Family", role: "write", memberCount: 2, verified: false });
    expect(titles(V.family)).toEqual(["Family note"]);
    expect(byId.get(V.stranger)).toMatchObject({ name: "Stranger's", memberCount: 2, verified: false });
    expect(titles(V.stranger)).toEqual(["Stranger note"]);
    expect(s.warnings).toEqual([]);

    // A legacy pin is a signing key alone, and the safety number covers the full key set: offline
    // it can't be recomputed, and it is never copied from the manifest (whoever holds the pinned
    // key, a server that answered the first lookup included, could write the real owner's number
    // there). So the owner's number waits for the directory, and nothing can be confirmed yet.
    await expect(s.vaultOwner(V.family)).rejects.toThrow(/try again online/);
    await expect(s.confirmOwner(V.family, fixture.people.owner.fingerprint)).rejects.toThrow(/try again online/);
    expect(s.vaults().find((v) => v.id === V.family)).toMatchObject({ verified: false });

    // the sealed refresh token opens: the first request tries to refresh with it
    const refresh = sent.find((r) => r.url.endsWith("/auth/refresh"));
    expect(refresh && JSON.parse(refresh.body)).toEqual({ refreshToken: fixture.refreshToken });
  }, 60_000);

  it("online, completes the pins with the owners' full keys and keeps what was confirmed", async () => {
    const { locked, kv } = await restoreFixture({ online: true });
    const s = await locked.unlock(fixture.masterPassword);
    await s.confirmOwner(V.family, fixture.people.owner.fingerprint);
    await s.sync().catch(() => {}); // the vault routes are "offline": only the directory answers
    expect(await s.vaultOwner(V.family)).toMatchObject({ fingerprint: fixture.people.owner.fingerprint, confirmed: true });
    const st = (await kv.get<{ keyPins?: Record<string, unknown>; confirmed?: Record<string, string> }>(STATE))!;
    expect(Object.keys(st.keyPins ?? {})).toContain(fixture.people.owner.userId);
    expect(st.confirmed?.[fixture.people.owner.userId]).toBe(fixture.people.owner.fingerprint.replace(/\s/g, ""));
    expect(s.warnings.filter((w) => w.reason === "key_changed")).toEqual([]);
  }, 60_000);

  it("online, a directory with other keys for the owner never completes the pin", async () => {
    const owner = fixture.people.owner.userId;
    const other = fixture.directory.users.find((u) => u.id === fixture.people.stranger.userId)!.publicKeys;
    const forged = { users: fixture.directory.users.map((u) => (u.id === owner ? { ...u, publicKeys: other } : u)) };
    const { locked, kv } = await restoreFixture({ online: true, directory: forged });
    const s = await locked.unlock(fixture.masterPassword);
    await s.sync().catch(() => {});
    await expect(s.vaultOwner(V.family)).rejects.toThrow(/try again online/);
    const st = (await kv.get<{ keyPins?: Record<string, unknown> }>(STATE))!;
    expect(st.keyPins?.[owner]).toBeUndefined();
  }, 60_000);
});
