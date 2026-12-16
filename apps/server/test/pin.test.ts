/**
 * PIN unlock (crypto-spec §5.4) end to end: the real client (packages/core) against the worker.
 * The PIN must survive a restart (state reloaded from storage), never be guessable offline from
 * the device's storage, allow at most PIN_ATTEMPTS online guesses, and die with the session.
 */
import { describe, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import {
  ApiError,
  LockedDevice,
  MemoryKV,
  PIN_ATTEMPTS,
  b64u,
  hkdf,
  login,
  pinProofToken,
  register,
  signProof,
  type Platform,
} from "@paopass/core";
import * as opaque from "../src/vendor/opaque/index.js";

const fastKdf = async (pw: string, salt: Uint8Array) => hkdf(new TextEncoder().encode(pw), salt, "test-local-kdf");
const worker = () => (exports as unknown as { default: Fetcher }).default;
function platform(kv = new MemoryKV()): Platform {
  return {
    baseUrl: "https://pass.test/api/v1",
    opaque,
    kv,
    fetch: (i: RequestInfo | URL, init?: RequestInit) => worker().fetch(i, init),
    localKdf: fastKdf,
  };
}

const PW = "pin unlock test password";
const EMAIL = "pin@example.com";
const PIN = "480913";
/** Step-ups are rate-limited per account, so the password-change test gets its own account. */
const EMAIL2 = "pin2@example.com";
let owner: Promise<{ session: Awaited<ReturnType<typeof register>>["session"]; secretKey: string; invite: string }> | undefined;
const account = () =>
  (owner ??= (async () => {
    const r = await register(platform(), { email: EMAIL, password: PW, bootstrap: "test-bootstrap-token", deviceName: "laptop" });
    const { code } = await r.session.createInvite(EMAIL2, "member", PW);
    return { ...r, invite: code };
  })());
let second: Promise<string> | undefined;
const secondAccount = () =>
  (second ??= account().then(async ({ invite }) => {
    const r = await register(platform(), { email: EMAIL2, password: PW, invite, deviceName: "laptop" });
    return r.secretKey;
  }));

/** Another device of an account, with its own storage (so "restart" = restore from it). */
async function device(name: string, email = EMAIL) {
  const secretKey = email === EMAIL ? (await account()).secretKey : await secondAccount();
  const kv = new MemoryKV();
  const { session } = await login(platform(kv), { email, password: PW, secretKey, deviceName: name });
  return { kv, session };
}

/** Lock, then come back as after a browser restart: a fresh LockedDevice read from storage. */
async function restart(kv: MemoryKV) {
  return (await LockedDevice.restore(platform(kv)))!;
}

async function pinError(p: Promise<unknown>): Promise<ApiError> {
  const e = await p.then(
    () => undefined,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(ApiError);
  return e as ApiError;
}

const pinRow = (deviceId: string) =>
  env.DB.prepare("SELECT failures FROM device_pins WHERE device_id = ?").bind(deviceId).first<{ failures: number }>();
const currentId = async (s: Awaited<ReturnType<typeof device>>["session"]) => (await s.devices()).find((d) => d.current)!.id;

describe("PIN unlock", () => {
  it("unlocks after a restart with the PIN alone, and the vault opens", async () => {
    const { kv, session } = await device("pin roundtrip");
    const vid = session.personalVaultId!;
    const item = await session.createItem(vid, { type: "note", title: "behind a PIN", createdAt: 0, updatedAt: 0 });
    await session.enablePin(PW, PIN);
    expect(session.hasPin).toBe(true);
    session.lock();

    const locked = await restart(kv);
    expect(locked.hasPin).toBe(true);
    const s2 = await locked.unlockWithPin(PIN);
    expect(s2.item(item)?.payload.title).toBe("behind a PIN");
    await s2.sync(); // the refresh token reopened with the Account Key: the API works again
  });

  it("refuses a wrong master password and obvious PINs when setting it", async () => {
    const { session } = await device("pin setup");
    expect((await pinError(session.enablePin("not the password", PIN))).code).toBe("invalid_credentials");
    for (const bad of ["12345", "1234567", "abcdef", "000000", "123456", "987654", "111111"]) {
      expect((await pinError(session.enablePin(PW, bad))).code, bad).toBe("invalid_pin");
    }
    expect(session.hasPin).toBe(false);
  });

  it("counts wrong PINs, resets on success, and erases the PIN at the fifth wrong one", async () => {
    const { kv, session } = await device("pin guesses");
    await session.enablePin(PW, PIN);
    const id = await currentId(session);
    session.lock();

    let locked = await restart(kv);
    const e1 = await pinError(locked.unlockWithPin("111222"));
    expect([e1.code, e1.body.attemptsLeft]).toEqual(["pin_wrong", PIN_ATTEMPTS - 1]);
    (await locked.unlockWithPin(PIN)).lock(); // success resets the count
    expect((await pinRow(id))!.failures).toBe(0);

    locked = await restart(kv);
    for (let left = PIN_ATTEMPTS - 1; left >= 1; left--) {
      const e = await pinError(locked.unlockWithPin("111222"));
      expect([e.code, e.body.attemptsLeft]).toEqual(["pin_wrong", left]);
    }
    const last = await pinError(locked.unlockWithPin("111222"));
    expect([last.code, last.body.erased]).toEqual(["pin_unavailable", true]);
    expect(await pinRow(id)).toBeNull();
    expect(locked.hasPin).toBe(false);
    // the right PIN is useless now, also after another restart; the master password still works
    expect((await restart(kv)).hasPin).toBe(false);
    await (await restart(kv)).unlock(PW);
    const audit = await env.DB.prepare("SELECT event FROM audit_log WHERE device_id = ? AND event LIKE 'pin.%' ORDER BY id")
      .bind(id)
      .all<{ event: string }>();
    expect(audit.results.map((r) => r.event)).toEqual([
      "pin.set",
      "pin.failure",
      "pin.unlock",
      ...Array(4).fill("pin.failure"),
      "pin.erased",
    ]);
  });

  it("parallel guesses can't exceed the attempt limit", async () => {
    const { kv, session } = await device("pin parallel");
    await session.enablePin(PW, PIN);
    session.lock();
    const guesses = ["000001", "000002", "000003", "000004", "000005", "000006", "000007", "000008", "000009", PIN];
    const results = await Promise.allSettled(guesses.map(async (g) => (await restart(kv)).unlockWithPin(g)));
    // every attempt is spent before it is checked: the PIN wins only if it was among the first five
    const ok = results.filter((r) => r.status === "fulfilled").length;
    const wrong = results.filter((r) => r.status === "rejected" && (r.reason as ApiError).code === "pin_wrong").length;
    expect(ok + wrong).toBeLessThanOrEqual(PIN_ATTEMPTS);
  });

  it("fails closed when the server returns another share (malicious server)", async () => {
    const { kv, session } = await device("pin bad share");
    await session.enablePin(PW, PIN);
    const id = await currentId(session);
    session.lock();
    await env.DB.prepare("UPDATE device_pins SET share = ? WHERE device_id = ?")
      .bind(b64u(new Uint8Array(32).fill(7)), id)
      .run();
    const locked = await restart(kv);
    expect((await pinError(locked.unlockWithPin(PIN))).code).toBe("pin_mismatch");
    expect(locked.hasPin).toBe(true); // nothing is erased on the server's say-so
  });

  it("dies with the device: revoked, signed out, or a fresh sign-in", async () => {
    const { session: main } = await account();
    const a = await device("pin revoked");
    await a.session.enablePin(PW, PIN);
    const aId = await currentId(a.session);
    a.session.lock();
    await main.revokeDevice(aId, PW);
    expect(await pinRow(aId)).toBeNull();
    const ea = await pinError((await restart(a.kv)).unlockWithPin(PIN));
    expect(ea.status).toBe(401); // a revoked device can't even ask

    const b = await device("pin logout");
    await b.session.enablePin(PW, PIN);
    const bId = await currentId(b.session);
    await b.session.logout();
    expect(await pinRow(bId)).toBeNull();

    // revoke-others ends the session but leaves the row: the live-session check refuses it
    const c = await device("pin other sessions");
    await c.session.enablePin(PW, PIN);
    c.session.lock();
    await main.revokeOtherSessions();
    const ec = await pinError((await restart(c.kv)).unlockWithPin(PIN));
    expect(ec.code).toBe("pin_unavailable");
    expect((await restart(c.kv)).hasPin).toBe(false);
  });

  it("the unlock route needs this device's own, fresh proof", async () => {
    const { kv, session } = await device("pin proofs");
    await session.enablePin(PW, PIN);
    const id = await currentId(session);
    session.lock();
    const st = (await kv.get<{ userId: string; device: Parameters<typeof signProof>[0] }>("paopass:state"))!;
    const jkt = (await env.DB.prepare("SELECT jkt FROM devices WHERE id = ?").bind(id).first<string>("jkt"))!;
    const url = "https://pass.test/api/v1/auth/pin/unlock";
    const body = JSON.stringify({ userId: st.userId, jkt, verifier: "A".repeat(43) });
    const send = (proof?: string) =>
      worker().fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(proof ? { "PP-Proof": proof } : {}) },
        body,
      });
    expect((await send()).status).toBe(401);
    // a proof made for an access token, not the PIN label
    expect((await send(await signProof(st.device, "POST", url, "some-access-token", body))).status).toBe(401);
    const proof = await signProof(st.device, "POST", url, pinProofToken(st.userId), body);
    expect((await send(proof)).status).toBe(401); // wrong verifier: one attempt spent
    expect((await send(proof)).status).toBe(401); // replay refused before it reaches the counter
    expect((await pinRow(id))!.failures).toBe(1);
  });

  it("a master password change retires every PIN", async () => {
    const a = await device("pin pw a", EMAIL2);
    const b = await device("pin pw b", EMAIL2);
    await a.session.enablePin(PW, PIN);
    await b.session.enablePin(PW, "736251");
    await a.session.changeMasterPassword(PW, PW + " (new)");
    expect(a.session.hasPin).toBe(false);
    const user = (await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(EMAIL2).first<string>("id"))!;
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM device_pins WHERE user_id = ?").bind(user).first<number>("n")).toBe(0);
    b.session.lock();
    expect((await pinError((await restart(b.kv)).unlockWithPin("736251"))).code).toBe("pin_unavailable");
  });
});
