import { describe, expect, it } from "vitest";
import { b64u, decryptItem, encryptItem, openVaultKey } from "@paopass/core";
import { Device, call, jsonOf, login, register, type TestUser } from "./client.ts";

// Each test file shares one D1 instance, so the owner account is bootstrapped once.
let ownerPromise: Promise<TestUser> | undefined;
const owner = () => (ownerPromise ??= register("owner@example.com", "correct horse battery", { bootstrap: "test-bootstrap-token" }));

async function invite(by: TestUser, email: string, role: "admin" | "member" = "member"): Promise<string> {
  await by.reauth();
  const r = await by.api("POST", "/admin/invites", { email, role });
  expect(r.status).toBe(201);
  return (await jsonOf<{ code: string }>(r)).code;
}

async function syncAll(u: TestUser) {
  const r = await u.api("POST", "/sync", { vaults: u.cursors });
  expect(r.status).toBe(200);
  return jsonOf<any>(r);
}

describe("bootstrap and registration", () => {
  it("bootstraps the owner exactly once", async () => {
    const o = await owner();
    expect(o.userId).toMatch(/^[0-9a-f-]{36}$/);
    await expect(register("second@example.com", "pw pw pw pw", { bootstrap: "test-bootstrap-token" })).rejects.toThrow(/403/);
    await expect(register("x@example.com", "pw pw pw pw", { bootstrap: "wrong" })).rejects.toThrow(/403/);
  });

  it("requires a valid, unused invite bound to the e-mail", async () => {
    const o = await owner();
    await expect(register("nobody@example.com", "pw pw pw pw", {})).rejects.toThrow(/403/);
    const code = await invite(o, "ana@example.com");
    await expect(register("other@example.com", "pw pw pw pw", { invite: code })).rejects.toThrow(/403/);
    const ana = await register("ana@example.com", "ana's long password", { invite: code });
    expect(ana.userId).not.toBe(o.userId);
    await expect(register("ana@example.com", "pw pw pw pw", { invite: code })).rejects.toThrow(/403/);
  });

  it("does not let members create invites", async () => {
    const o = await owner();
    const m = await register("member@example.com", "member password", { invite: await invite(o, "member@example.com") });
    await m.reauth();
    expect((await m.api("POST", "/admin/invites", { email: "z@example.com", role: "member" })).status).toBe(403);
  });
});

describe("login", () => {
  it("logs in on a new device and unlocks the same account keys", async () => {
    const o = await owner();
    const dev = await Device.create("laptop");
    const res = await login(o.email, o.password, o.secretKey, dev);
    expect(res.status).toBe(200);
    expect(res.body.newDevice).toBe(true);
    expect(res.user!.account.signSk).toEqual(o.account.signSk);
    // logging in again from the same device key is not a "new device"
    expect((await login(o.email, o.password, o.secretKey, dev)).body.newDevice).toBe(false);
  });

  it("rejects wrong password, wrong Secret Key and unknown e-mail the same way", async () => {
    const o = await owner();
    const dev = await Device.create();
    const { generateSecretKey } = await import("@paopass/core");
    for (const [mail, pw, sk] of [
      [o.email, "wrong password", o.secretKey],
      [o.email, o.password, generateSecretKey()],
      ["ghost@example.com", o.password, o.secretKey],
    ] as const) {
      const r = await login(mail, pw, sk, dev);
      // The OPAQUE client itself detects failure (server never learns which part was wrong).
      expect(r.status).toBe(0);
    }
  });

  it("gives unknown e-mails a stable decoy user id (no account enumeration)", async () => {
    const start = async (email: string) => {
      const opaque = await import("../src/vendor/opaque/index.js");
      await opaque.ready;
      const { startLoginRequest } = opaque.client.startLogin({ password: "x" });
      const r = await call("/auth/login/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, startLoginRequest }),
      });
      return jsonOf<{ userId: string }>(r);
    };
    const a = await start("ghost2@example.com");
    const b = await start("ghost2@example.com");
    expect(a.userId).toBe(b.userId);
    expect(a.userId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("rejects a device binding MAC that was not made with the OPAQUE session key", async () => {
    const o = await owner();
    const opaque = await import("../src/vendor/opaque/index.js");
    const { opaquePassword } = await import("@paopass/core");
    const pw = opaquePassword(o.password, o.secretKey);
    const { clientLoginState, startLoginRequest } = opaque.client.startLogin({ password: pw });
    const s = await jsonOf<any>(
      await call("/auth/login/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: o.email, startLoginRequest }),
      }),
    );
    const fin = opaque.client.finishLogin({
      password: pw,
      clientLoginState,
      loginResponse: s.loginResponse,
      identifiers: { client: s.userId, server: s.serverIdentifier },
      keyStretching: "memory-constrained",
    })!;
    const dev = await Device.create();
    const r = await call("/auth/login/finish", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ticket: s.ticket,
        finishLoginRequest: fin.finishLoginRequest,
        device: { name: "x", jwk: dev.jwk },
        deviceMac: b64u(new Uint8Array(32)),
        deviceSig: await dev.loginSig(s.ticket, s.userId),
      }),
    });
    expect(r.status).toBe(401);
  });

  it("refuses to treat a login as a known device without the device's private key (2FA/alert bypass)", async () => {
    const o = await owner();
    const known = await Device.create("known laptop");
    expect((await login(o.email, o.password, o.secretKey, known)).status).toBe(200);
    // attacker knows the password + Secret Key and the known device's PUBLIC key, but not its private key
    const opaque = await import("../src/vendor/opaque/index.js");
    const { opaquePassword, concat: cc, lp: l } = await import("@paopass/core");
    const pw = opaquePassword(o.password, o.secretKey);
    const { clientLoginState, startLoginRequest } = opaque.client.startLogin({ password: pw });
    const s = await jsonOf<any>(
      await call("/auth/login/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: o.email, startLoginRequest }),
      }),
    );
    const fin = opaque.client.finishLogin({
      password: pw,
      clientLoginState,
      loginResponse: s.loginResponse,
      identifiers: { client: s.userId, server: s.serverIdentifier },
      keyStretching: "memory-constrained",
    })!;
    const macKey = await crypto.subtle.importKey(
      "raw",
      Uint8Array.from(atob(fin.sessionKey.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((fin.sessionKey.length + 3) % 4)), (ch) =>
        ch.charCodeAt(0),
      ),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const mac = b64u(
      new Uint8Array(await crypto.subtle.sign("HMAC", macKey, cc(l("paopass/v1/device-bind"), l(await known.jkt()), l(s.userId)))),
    );
    const attacker = await Device.create("attacker");
    const r = await call("/auth/login/finish", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ticket: s.ticket,
        finishLoginRequest: fin.finishLoginRequest,
        device: { name: "x", jwk: known.jwk },
        deviceMac: mac,
        deviceSig: await attacker.loginSig(s.ticket, s.userId),
      }),
    });
    expect(r.status).toBe(401);
  });
});

describe("device-bound tokens", () => {
  it("rejects requests without a proof, with a stale proof, or signed by another device", async () => {
    const o = await owner();
    const url = "https://pass.test/api/v1/sync";
    const body = JSON.stringify({ vaults: {} });
    const headers = (proof?: string) => ({
      Authorization: `PP ${o.session.accessToken}`,
      "Content-Type": "application/json",
      ...(proof ? { "PP-Proof": proof } : {}),
    });
    expect((await call("/sync", { method: "POST", headers: headers(), body })).status).toBe(401);
    const stale = await o.device.proof("POST", url, o.session.accessToken, Math.floor(Date.now() / 1000) - 120, body);
    expect((await call("/sync", { method: "POST", headers: headers(stale), body })).status).toBe(401);
    const thief = await Device.create("thief");
    expect((await o.api("POST", "/sync", { vaults: {} }, { device: thief })).status).toBe(401);
    // proof for a different path is not accepted
    const wrongPath = await o.device.proof("POST", "https://pass.test/api/v1/account/audit", o.session.accessToken, undefined, body);
    // a valid proof replayed with a different body is rejected
    const goodProof = await o.device.proof("POST", url, o.session.accessToken, undefined, body);
    expect(
      (await call("/sync", { method: "POST", headers: headers(goodProof), body: JSON.stringify({ vaults: { [crypto.randomUUID()]: 0 } }) }))
        .status,
    ).toBe(401);
    expect((await call("/sync", { method: "POST", headers: headers(goodProof), body })).status).toBe(200);
    expect((await call("/sync", { method: "POST", headers: headers(wrongPath), body })).status).toBe(401);
    expect((await o.api("POST", "/sync", { vaults: {} })).status).toBe(200);
  });

  it("rejects a tampered access token", async () => {
    const o = await owner();
    const [p, kid, body, mac] = o.session.accessToken.split(".");
    const claims = JSON.parse(atob(body!.replace(/-/g, "+").replace(/_/g, "/")));
    claims.role = "owner";
    claims.sub = crypto.randomUUID();
    const forged = `${p}.${kid}.${b64u(new TextEncoder().encode(JSON.stringify(claims)))}.${mac}`;
    expect((await o.api("POST", "/sync", { vaults: {} }, { token: forged })).status).toBe(401);
  });

  it("rotates refresh tokens and revokes the session when an old one is replayed", async () => {
    const o = await owner();
    const dev = await Device.create();
    const { user } = await login(o.email, o.password, o.secretKey, dev);
    const u = user!;
    const refresh = async (rt: string) =>
      call("/auth/refresh", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "PP-Proof": await dev.proof("POST", "https://pass.test/api/v1/auth/refresh", rt, undefined, JSON.stringify({ refreshToken: rt })),
        },
        body: JSON.stringify({ refreshToken: rt }),
      });
    const first = u.session.refreshToken;
    const r1 = await refresh(first);
    expect(r1.status).toBe(200);
    const s1 = await jsonOf<any>(r1);
    expect(s1.refreshToken).not.toBe(first);
    // attacker replays the old token -> session is killed
    expect((await refresh(first)).status).toBe(401);
    expect((await refresh(s1.refreshToken)).status).toBe(401);
  });

  it("requires the device key to refresh", async () => {
    const o = await owner();
    const { user } = await login(o.email, o.password, o.secretKey, await Device.create());
    const thief = await Device.create();
    const rt = user!.session.refreshToken;
    const r = await call("/auth/refresh", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "PP-Proof": await thief.proof("POST", "https://pass.test/api/v1/auth/refresh", rt, undefined, JSON.stringify({ refreshToken: rt })),
      },
      body: JSON.stringify({ refreshToken: rt }),
    });
    expect(r.status).toBe(401);
  });

  it("revoking a device ends its sessions and blocks future logins from it", async () => {
    const me = await owner();
    const o = (await login(me.email, me.password, me.secretKey, await Device.create("trusted"))).user!;
    const dev = await Device.create("lost phone");
    const { user } = await login(o.email, o.password, o.secretKey, dev);
    const devices = await jsonOf<any>(await o.api("GET", "/account/devices"));
    const lost = devices.devices.find((d: any) => d.name === "lost phone" && !d.revokedAt);
    const denied = await o.api("DELETE", `/account/devices/${lost.id}`);
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ reauth: true });
    await o.reauth();
    expect((await o.api("DELETE", `/account/devices/${lost.id}`)).status).toBe(204);
    const rt = user!.session.refreshToken;
    const r = await call("/auth/refresh", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "PP-Proof": await dev.proof("POST", "https://pass.test/api/v1/auth/refresh", rt, undefined, JSON.stringify({ refreshToken: rt })),
      },
      body: JSON.stringify({ refreshToken: rt }),
    });
    expect(r.status).toBe(401);
    expect((await login(o.email, o.password, o.secretKey, dev)).status).toBe(403);
  });
});

describe("vaults, items and sync", () => {
  it("syncs the personal vault and round-trips encrypted items", async () => {
    const o = await owner();
    const s0 = await syncAll(o);
    const pv = s0.vaults.find((v: any) => v.kind === "personal");
    expect(pv).toBeDefined();
    const vk = await openVaultKey(o.account, pv.id, pv.keyVersion, pv.sealedKey);
    expect(vk.raw).toEqual(o.personalVault.raw);
    o.cursors[pv.id] = pv.cursor;

    const id = crypto.randomUUID();
    const e1 = await encryptItem(vk, id, 1, { type: "login", title: "GitHub", username: "pedro", password: "s3cret" });
    const c = await o.api("POST", `/vaults/${pv.id}/items`, { items: [{ id, ...pick(e1) }] });
    expect(c.status).toBe(201);

    const s1 = await syncAll(o);
    const v1 = s1.vaults.find((v: any) => v.id === pv.id);
    expect(v1.items).toHaveLength(1);
    const it1 = v1.items[0];
    expect(await decryptItem(vk, { ...it1, itemId: it1.id, vaultId: pv.id })).toMatchObject({ title: "GitHub" });
    o.cursors[pv.id] = v1.cursor;

    // incremental sync returns nothing new
    const s2 = await syncAll(o);
    expect(s2.vaults).toHaveLength(0);
    expect(s2.unchanged).toContain(pv.id);

    // update, then a stale writer gets 409
    const e2 = await encryptItem(vk, id, 2, { type: "login", title: "GitHub", password: "rotated" });
    const u = await o.api("PUT", `/vaults/${pv.id}/items/${id}`, { expectedRev: it1.rev, ...pick(e2) });
    expect(u.status).toBe(200);
    const stale = await o.api("PUT", `/vaults/${pv.id}/items/${id}`, { expectedRev: it1.rev, ...pick({ ...e2, version: 3 }) });
    expect(stale.status).toBe(409);
    expect((await jsonOf<any>(stale)).currentVersion).toBe(2);

    // history keeps the previous version
    const h = await jsonOf<any>(await o.api("GET", `/vaults/${pv.id}/items/${id}/history`));
    expect(h.history.map((x: any) => x.version)).toEqual([1]);

    // delete -> tombstone visible to sync
    const newRev = (await jsonOf<any>(u)).rev;
    const d = await o.api("DELETE", `/vaults/${pv.id}/items/${id}?expectedRev=${newRev}`);
    expect(d.status).toBe(200);
    const s3 = await syncAll(o);
    const tomb = s3.vaults.find((v: any) => v.id === pv.id).items.find((x: any) => x.id === id);
    expect(tomb).toMatchObject({ deleted: true, content: null });
  });

  it("isolates users: another member cannot see or touch my vault", async () => {
    const o = await owner();
    const eve = await register("eve@example.com", "eve password!", { invite: await invite(o, "eve@example.com") });
    const pv = (await syncAll(o)).vaults.find((v: any) => v.kind === "personal") ?? { id: o.personalVault.vaultId };
    const vid = pv.id;
    const s = await syncAll(eve);
    expect(s.vaults.map((v: any) => v.id)).not.toContain(vid);
    // probing my vault with eve's credentials looks like it doesn't exist
    const probe = await eve.api("POST", `/vaults/${vid}/items`, {
      items: [{ id: crypto.randomUUID(), version: 1, keyVersion: 1, wrappedKey: "AAAA", content: "AAAA" }],
    });
    expect(probe.status).toBe(404);
    expect((await eve.api("GET", `/vaults/${vid}/items/${crypto.randomUUID()}/history`)).status).toBe(404);
    // asking for my vault's cursor in sync just reports it as removed
    const s2 = await eve.api("POST", "/sync", { vaults: { [vid]: 0 } });
    expect((await jsonOf<any>(s2)).removed).toEqual([vid]);
  });

  it("paginates large vaults", async () => {
    const o = await owner();
    const pv = o.personalVault;
    const items = [];
    for (let i = 0; i < 100; i++) {
      const id = crypto.randomUUID();
      items.push({ id, ...pick(await encryptItem(pv, id, 1, { title: `item ${i}` })) });
    }
    for (let k = 0; k < 6; k++) {
      const r = await o.api("POST", `/vaults/${pv.vaultId}/items`, { items: items.map((x) => ({ ...x, id: crypto.randomUUID() })) });
      expect(r.status).toBe(201);
    }
    const cursors: Record<string, number> = {};
    let total = 0;
    let rounds = 0;
    for (;;) {
      const s = await jsonOf<any>(await o.api("POST", "/sync", { vaults: cursors }));
      const v = s.vaults.find((x: any) => x.id === pv.vaultId);
      if (!v) break;
      total += v.items.length;
      cursors[pv.vaultId] = v.cursor;
      rounds++;
      if (!v.more) break;
    }
    expect(rounds).toBeGreaterThan(1);
    expect(total).toBeGreaterThanOrEqual(600);
  });

  it("validates input strictly", async () => {
    const o = await owner();
    const vid = o.personalVault.vaultId;
    expect((await o.api("POST", `/vaults/${vid}/items`, { items: [] })).status).toBe(400);
    expect(
      (
        await o.api("POST", `/vaults/${vid}/items`, {
          items: [{ id: "not-a-uuid", version: 1, keyVersion: 1, wrappedKey: "A", content: "A" }],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await o.api("POST", `/vaults/${vid}/items`, {
          items: [{ id: crypto.randomUUID(), version: 1, keyVersion: 1, wrappedKey: "A", content: "A", extra: 1 }],
        })
      ).status,
    ).toBe(400);
    expect((await o.api("POST", "/sync", { vaults: { x: 1 } })).status).toBe(400);
  });
});

describe("rate limiting", () => {
  it("throttles repeated login attempts for one account from one client", async () => {
    const opaque = await import("../src/vendor/opaque/index.js");
    await opaque.ready;
    let last = 0;
    for (let i = 0; i < 12; i++) {
      const { startLoginRequest } = opaque.client.startLogin({ password: "x" });
      const r = await call("/auth/login/start", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "192.0.2.10" },
        body: JSON.stringify({ email: "target@example.com", startLoginRequest }),
      });
      last = r.status;
      if (r.status === 429) {
        expect(r.headers.get("Retry-After")).toBeTruthy();
        break;
      }
    }
    expect(last).toBe(429);
  });
});

function pick(e: { version: number; keyVersion: number; wrappedKey: string; content: string }) {
  return { version: e.version, keyVersion: e.keyVersion, wrappedKey: e.wrappedKey, content: e.content };
}
