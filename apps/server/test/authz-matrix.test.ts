/**
 * Authorization matrix: every route of the API, exercised by every kind of caller that must NOT
 * be able to use it on someone else's data (unauthenticated, other users, lower vault roles,
 * lower instance roles, disabled/deleted users, revoked devices, stale step-up, REQUIRE_2FA,
 * removed members). Requests are raw API calls with filler ciphertext: the server never
 * decrypts, so authorization is all that is under test. Each denial also checks that nothing
 * changed (a 4xx must not have side effects).
 *
 * Route inventory (method, path → auth, step-up, check):
 *   public    GET /health, GET /instance, GET /.well-known/security.txt
 *   public    POST /auth/register/{start,finish}, /auth/login/{start,finish,2fa,webauthn}, /auth/refresh (refresh token + device proof)
 *   public    POST /auth/recover/{start,finish} (recovery key), POST /public/sends/:id/{info,open} (send key)
 *   public    POST /auth/pin/unlock (device proof of a non-revoked device with a live session → its own PIN row)
 *   auth      POST /auth/logout                      → own session
 *   auth      POST /sync                             → memberships of the caller only
 *   auth      POST /vaults                           → creates a vault owned by the caller
 *   auth      PUT /vaults/:vid                       → vault role ≥ manage (owner)
 *   auth+up   DELETE /vaults/:vid                    → vault owner, shared only
 *   auth      POST /vaults/:vid/items                → write; ids are global
 *   auth      PUT|DELETE /vaults/:vid/items/:iid     → write; item must be in :vid
 *   auth      GET /vaults/:vid/items/:iid/history    → read; item must be in :vid
 *   auth      POST /vaults/:vid/members, PUT /vaults/:vid/members/:uid, POST /vaults/:vid/rotate → vault owner, shared
 *   auth      PUT|GET|DELETE /vaults/:vid/attachments/:aid → write|read|write; object key is per vault
 *   auth      GET /vaults/:vid/attachments          → read; sizes of that vault's attachments only
 *   auth      GET /account/devices, POST /account/sessions/revoke-others, GET /account/audit → own rows
 *   auth+up   DELETE /account/devices/:id            → own device
 *   auth      GET /account/users/:id/public-keys, GET /account/directory → any enabled user (family scope)
 *   auth(+up) /account/2fa, /account/webauthn, /account/recovery, /account/reauth, /account/password/*, DELETE /account
 *   auth+up   PUT /account/pin; auth DELETE /account/pin → own device's PIN row
 *   admin(+up) /admin/invites, /admin/users[/:id[/role]] → admin; owner/admins untouchable by admins; roles by owner
 *   auth      /aliases[/:address], /sends[/:id]       → own rows
 *   auth      POST /realtime/ticket; GET /realtime/connect (sealed single-use ticket → the ticket's user hub only)
 */
import { describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { b64u, concat, lp } from "@paopass/core";
import { app } from "../src/index.ts";
import type { AppEnv } from "../src/env.ts";
import { sealTicket } from "../src/lib/tokens.ts";
import { Device, call, jsonOf, login, register, type TestUser } from "./client.ts";

const DB = () => (env as unknown as AppEnv).DB;
const R2 = () => (env as unknown as { FILES: R2Bucket }).FILES;
const BASE = "https://pass.test/api/v1";
/** Filler ciphertext: the server only checks that it is base64url. */
const B = "AAAA";
const CREDS = { password: "authz matrix password" };
const PW = CREDS.password;
const sendIdOf = () => b64u(crypto.getRandomValues(new Uint8Array(16)));

/** Authenticated request with a device proof; optional env overrides, raw bytes (streamed upload) and headers. */
async function req(
  u: TestUser,
  method: string,
  path: string,
  body?: unknown,
  o: { env?: Partial<AppEnv>; device?: Device; token?: string; bytes?: Uint8Array; headers?: Record<string, string> } = {},
): Promise<Response> {
  const url = BASE + path;
  const token = o.token ?? u.session.accessToken;
  const dev = o.device ?? u.device;
  const text = body === undefined ? "" : JSON.stringify(body);
  let proof: string;
  if (o.bytes) {
    const iat = Math.floor(Date.now() / 1000);
    const th = b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))));
    const msg = concat(lp("paopass/v1/proof"), lp(method), lp(new URL(url).pathname), lp(String(iat)), lp(th), lp("stream"));
    proof = `${iat}.${b64u(new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, dev.keys.privateKey, msg)))}`;
  } else {
    proof = await dev.proof(method, url, token, undefined, text);
  }
  const init: RequestInit = {
    method,
    headers: {
      Authorization: `PP ${token}`,
      "PP-Proof": proof,
      ...(o.bytes ? { "Content-Type": "application/octet-stream" } : body === undefined ? {} : { "Content-Type": "application/json" }),
      ...o.headers,
    },
    body: o.bytes ?? (body === undefined ? undefined : text),
  };
  if (!o.env) return call(path, init);
  const ctx = createExecutionContext();
  const res = await app.fetch(new Request(url, init), { ...(env as unknown as AppEnv), ...o.env }, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}
const status = async (p: Promise<Response>) => (await p).status;

const item = (id: string, version = 1, keyVersion = 1) => ({ id, version, keyVersion, wrappedKey: B, content: B });
/** Body of an item update (the id is in the URL). */
const upd = (version: number) => ({ version, keyVersion: 1, wrappedKey: B, content: B });
async function addItem(u: TestUser, vid: string, keyVersion = 1): Promise<{ id: string; rev: number }> {
  const id = crypto.randomUUID();
  const r = await req(u, "POST", `/vaults/${vid}/items`, { items: [item(id, 1, keyVersion)] });
  expect(r.status, await r.clone().text()).toBe(201);
  return { id, rev: (await jsonOf<{ rev: number }>(r)).rev };
}
async function editItem(u: TestUser, vid: string, id: string, expectedRev: number, version: number, keyVersion = 1): Promise<number> {
  const r = await req(u, "PUT", `/vaults/${vid}/items/${id}`, { expectedRev, ...upd(version), keyVersion });
  expect(r.status, await r.clone().text()).toBe(200);
  return (await jsonOf<{ rev: number }>(r)).rev;
}
const upload = (u: TestUser, vid: string, aid: string, itemId: string, bytes = new Uint8Array([1, 2, 3, 4])) =>
  req(u, "PUT", `/vaults/${vid}/attachments/${aid}`, undefined, { bytes, headers: { "X-Item-Id": itemId } });

const pv = (u: TestUser) => u.personalVault.vaultId;
const itemRow = (id: string) =>
  DB().prepare("SELECT vault_id, version, content, deleted_at FROM items WHERE id = ?").bind(id).first<Record<string, unknown>>();
const historyCount = async (id: string) =>
  (await DB().prepare("SELECT COUNT(*) AS n FROM item_history WHERE item_id = ?").bind(id).first<number>("n")) ?? 0;
const vaultRow = (id: string) =>
  DB().prepare("SELECT owner_id, rev, meta, manifest, manifest_version, deleted_at FROM vaults WHERE id = ?").bind(id).first();
const memberRole = (vid: string, uid: string) =>
  DB().prepare("SELECT role FROM vault_members WHERE vault_id = ? AND user_id = ?").bind(vid, uid).first<string>("role");
/** Moves every step-up of the user's sessions just past the 5-minute window. */
const makeStale = (u: TestUser) =>
  DB()
    .prepare("UPDATE sessions SET reauth_at = ? WHERE user_id = ?")
    .bind(Date.now() - 6 * 60_000, u.userId)
    .run();

interface Fixture {
  /** Instance owner, two admins, and members: M owns shared vault S, W writes in S, R reads in S, X is an outsider. */
  O: TestUser;
  A1: TestUser;
  A2: TestUser;
  M: TestUser;
  W: TestUser;
  R: TestUser;
  X: TestUser;
  S: string;
  itemS: { id: string; rev: number };
  /** Item in M's personal vault, with one history version. */
  itemM: { id: string; rev: number };
  itemX: { id: string; rev: number };
  attS: string;
  attX: string;
  sendX: string;
  aliasX: string;
  deviceX: string;
  inviteAdminByOwner: string;
  inviteMemberByOwner: string;
}

async function invitesFrom(by: TestUser, list: [string, "admin" | "member"][]): Promise<string[]> {
  await by.reauth();
  const codes: string[] = [];
  for (const [email, role] of list) {
    const r = await req(by, "POST", "/admin/invites", { email, role });
    expect(r.status, await r.clone().text()).toBe(201);
    codes.push((await jsonOf<{ code: string }>(r)).code);
  }
  return codes;
}
const inviteId = async (admin: TestUser, email: string) =>
  (await jsonOf<{ invites: { id: string; email: string }[] }>(await req(admin, "GET", "/admin/invites"))).invites.find(
    (i) => i.email === email,
  )!.id;

let fixturePromise: Promise<Fixture> | undefined;
const fixture = () => (fixturePromise ??= build());

async function build(): Promise<Fixture> {
  const O = await register("authz-owner@example.com", PW, { bootstrap: "test-bootstrap-token" });
  const emails: [string, "admin" | "member"][] = [
    ["authz-admin1@example.com", "admin"],
    ["authz-admin2@example.com", "admin"],
    ["authz-m@example.com", "member"],
    ["authz-w@example.com", "member"],
    ["authz-r@example.com", "member"],
    ["authz-x@example.com", "member"],
  ];
  const codes = await invitesFrom(O, emails);
  const [A1, A2, M, W, R, X] = await Promise.all(emails.map(([e], i) => register(e, PW, { invite: codes[i]! })));
  // Two pending invites the owner issued, for the invite-management cases.
  await invitesFrom(O, [
    ["authz-pending-admin@example.com", "admin"],
    ["authz-pending-member@example.com", "member"],
  ]);

  const S = crypto.randomUUID();
  expect(await status(req(M!, "POST", "/vaults", { id: S, meta: B, sealedKey: B, manifest: "m1" }))).toBe(201);
  const share = (u: TestUser, role: "write" | "read", manifestVersion: number) =>
    req(M!, "POST", `/vaults/${S}/members`, {
      userId: u.userId,
      role,
      keyVersion: 1,
      sealedKey: B,
      manifest: `m${manifestVersion}`,
      manifestVersion,
    });
  expect(await status(share(W!, "write", 2))).toBe(204);
  expect(await status(share(R!, "read", 3))).toBe(204);

  const itemS = await addItem(M!, S);
  itemS.rev = await editItem(M!, S, itemS.id, itemS.rev, 2);
  const itemM = await addItem(M!, pv(M!));
  itemM.rev = await editItem(M!, pv(M!), itemM.id, itemM.rev, 2);
  const itemX = await addItem(X!, pv(X!));

  const attS = crypto.randomUUID();
  expect(await status(upload(W!, S, attS, itemS.id))).toBe(201);
  const attX = crypto.randomUUID();
  expect(await status(upload(X!, pv(X!), attX, itemX.id))).toBe(201);

  const sendX = sendIdOf();
  const sr = await req(X!, "POST", "/sends", { id: sendX, ciphertext: B, authHash: "A".repeat(43), maxViews: 5, expiresInHours: 1 });
  expect(sr.status).toBe(201);
  const ar = await req(X!, "POST", "/aliases", { mode: "random" });
  expect(ar.status).toBe(201);
  const aliasX = (await jsonOf<{ address: string }>(ar)).address;
  const deviceX = (await jsonOf<{ devices: { id: string }[] }>(await req(X!, "GET", "/account/devices"))).devices[0]!.id;

  return {
    O,
    A1: A1!,
    A2: A2!,
    M: M!,
    W: W!,
    R: R!,
    X: X!,
    S,
    itemS,
    itemM,
    itemX,
    attS,
    attX,
    sendX,
    aliasX,
    deviceX,
    inviteAdminByOwner: await inviteId(O, "authz-pending-admin@example.com"),
    inviteMemberByOwner: await inviteId(O, "authz-pending-member@example.com"),
  };
}

type Actor = "O" | "A1" | "A2" | "M" | "W" | "R" | "X";
interface Case {
  name: string;
  actor: Actor;
  method: string;
  path: (f: Fixture) => string;
  body?: (f: Fixture) => unknown;
  expect: number;
}

/** Vault-scoped routes: other users (incl. instance owner/admins) get 404, lower vault roles 403. */
const vaultCases: Case[] = [];
{
  const add = (name: string, method: string, path: Case["path"], body: Case["body"] | undefined, denied: [Actor, number][]) => {
    for (const [actor, code] of denied) vaultCases.push({ name: `${name} as ${actor}`, actor, method, path, body, expect: code });
  };
  const outsiders: [Actor, number][] = [
    ["X", 404],
    ["O", 404],
    ["A1", 404],
  ];
  add(
    "rename shared vault",
    "PUT",
    (f) => `/vaults/${f.S}`,
    () => ({ expectedRev: 1, meta: B }),
    [...outsiders, ["W", 403], ["R", 403]],
  );
  add("delete shared vault", "DELETE", (f) => `/vaults/${f.S}`, undefined, [...outsiders, ["W", 403], ["R", 403]]);
  add("delete someone's personal vault", "DELETE", (f) => `/vaults/${pv(f.M)}`, undefined, [...outsiders, ["W", 404]]);
  add("own personal vault can't be deleted", "DELETE", (f) => `/vaults/${pv(f.M)}`, undefined, [["M", 403]]);
  add(
    "rename someone's personal vault",
    "PUT",
    (f) => `/vaults/${pv(f.M)}`,
    () => ({ expectedRev: 1, meta: B }),
    outsiders,
  );
  add(
    "create items in shared vault",
    "POST",
    (f) => `/vaults/${f.S}/items`,
    () => ({ items: [item(crypto.randomUUID())] }),
    [...outsiders, ["R", 403]],
  );
  add(
    "create items in someone's personal vault",
    "POST",
    (f) => `/vaults/${pv(f.M)}/items`,
    () => ({ items: [item(crypto.randomUUID())] }),
    [...outsiders, ["W", 404]],
  );
  add(
    "update shared item",
    "PUT",
    (f) => `/vaults/${f.S}/items/${f.itemS.id}`,
    (f) => ({ expectedRev: f.itemS.rev, ...upd(99) }),
    [...outsiders, ["R", 403]],
  );
  add(
    "update item of someone's personal vault",
    "PUT",
    (f) => `/vaults/${pv(f.M)}/items/${f.itemM.id}`,
    (f) => ({ expectedRev: f.itemM.rev, ...upd(99) }),
    [...outsiders, ["W", 404]],
  );
  add(
    "update another vault's item through my own vault (URL mismatch)",
    "PUT",
    (f) => `/vaults/${pv(f.X)}/items/${f.itemM.id}`,
    (f) => ({ expectedRev: f.itemM.rev, ...upd(99) }),
    [["X", 404]],
  );
  add(
    "update a personal item through a shared vault I can write",
    "PUT",
    (f) => `/vaults/${f.S}/items/${f.itemX.id}`,
    (f) => ({ expectedRev: f.itemX.rev, ...upd(99) }),
    [["W", 404]],
  );
  add("delete shared item", "DELETE", (f) => `/vaults/${f.S}/items/${f.itemS.id}?expectedRev=${f.itemS.rev}`, undefined, [
    ...outsiders,
    ["R", 403],
  ]);
  add(
    "delete item of someone's personal vault",
    "DELETE",
    (f) => `/vaults/${pv(f.M)}/items/${f.itemM.id}?expectedRev=${f.itemM.rev}`,
    undefined,
    [...outsiders, ["W", 404]],
  );
  add(
    "delete another vault's item through my own vault (URL mismatch)",
    "DELETE",
    (f) => `/vaults/${pv(f.X)}/items/${f.itemM.id}?expectedRev=${f.itemM.rev}`,
    undefined,
    [["X", 409]],
  );
  add(
    "delete a personal item through a shared vault I can write",
    "DELETE",
    (f) => `/vaults/${f.S}/items/${f.itemM.id}?expectedRev=${f.itemM.rev}`,
    undefined,
    [["W", 409]],
  );
  add("read shared item history", "GET", (f) => `/vaults/${f.S}/items/${f.itemS.id}/history`, undefined, outsiders);
  add("read personal item history", "GET", (f) => `/vaults/${pv(f.M)}/items/${f.itemM.id}/history`, undefined, [...outsiders, ["W", 404]]);
  // membership: only the owner of a shared vault
  const addMember = (f: Fixture) => ({
    userId: f.X.userId,
    role: "write",
    keyVersion: 1,
    sealedKey: B,
    manifest: "evil",
    manifestVersion: 4,
  });
  add("add a member to a shared vault", "POST", (f) => `/vaults/${f.S}/members`, addMember, [...outsiders, ["W", 403], ["R", 403]]);
  add("add myself to someone's personal vault", "POST", (f) => `/vaults/${pv(f.M)}/members`, addMember, [["X", 404]]);
  add(
    "share my personal vault",
    "POST",
    (f) => `/vaults/${pv(f.X)}/members`,
    (f) => ({ ...addMember(f), userId: f.W.userId }),
    [["X", 403]],
  );
  add(
    "upgrade my own role",
    "PUT",
    (f) => `/vaults/${f.S}/members/${f.R.userId}`,
    () => ({ role: "write", manifest: "evil", manifestVersion: 4 }),
    [
      ["R", 403],
      ["W", 403],
      ["X", 404],
    ],
  );
  add(
    "change the owner's role",
    "PUT",
    (f) => `/vaults/${f.S}/members/${f.M.userId}`,
    () => ({ role: "read", manifest: "x", manifestVersion: 4 }),
    [
      ["M", 403],
      ["W", 403],
      ["X", 404],
    ],
  );
  const rotate = (f: Fixture) => ({
    removeUserId: f.M.userId,
    expectedRev: 1,
    keyVersion: 2,
    meta: B,
    members: [f.W, f.R].map((u) => ({ userId: u.userId, sealedKey: B })),
    items: [{ id: f.itemS.id, wrappedKey: B }],
    manifest: "evil",
    manifestVersion: 4,
  });
  add("rotate / remove the owner", "POST", (f) => `/vaults/${f.S}/rotate`, rotate, [...outsiders, ["W", 403], ["R", 403]]);
  // attachments
  add("list shared attachments", "GET", (f) => `/vaults/${f.S}/attachments`, undefined, outsiders);
  add("list personal attachments", "GET", (f) => `/vaults/${pv(f.X)}/attachments`, undefined, [
    ["M", 404],
    ["O", 404],
    ["W", 404],
  ]);
  add("download shared attachment", "GET", (f) => `/vaults/${f.S}/attachments/${f.attS}`, undefined, outsiders);
  add("download personal attachment", "GET", (f) => `/vaults/${pv(f.X)}/attachments/${f.attX}`, undefined, [
    ["M", 404],
    ["O", 404],
    ["W", 404],
  ]);
  add("download another vault's attachment through my vault", "GET", (f) => `/vaults/${pv(f.X)}/attachments/${f.attS}`, undefined, [
    ["X", 404],
  ]);
  add("download a personal attachment through a shared vault", "GET", (f) => `/vaults/${f.S}/attachments/${f.attX}`, undefined, [
    ["W", 404],
    ["R", 404],
  ]);
  add("delete shared attachment", "DELETE", (f) => `/vaults/${f.S}/attachments/${f.attS}`, undefined, [...outsiders, ["R", 403]]);
  add("delete another vault's attachment through my vault", "DELETE", (f) => `/vaults/${pv(f.X)}/attachments/${f.attS}`, undefined, [
    ["X", 404],
  ]);
  add("delete a personal attachment through a shared vault", "DELETE", (f) => `/vaults/${f.S}/attachments/${f.attX}`, undefined, [
    ["W", 404],
  ]);
}

/** Snapshot of everything the denied requests could touch. */
async function snapshot(f: Fixture) {
  const att = async (vid: string, aid: string) => ({
    row: await DB().prepare("SELECT vault_id, item_id FROM attachments WHERE id = ?").bind(aid).first(),
    object: !!(await R2().head(`v/${vid}/${aid}`)),
    queued: !!(await DB().prepare("SELECT 1 AS x FROM r2_deletions WHERE key = ?").bind(`v/${vid}/${aid}`).first()),
  });
  return {
    S: await vaultRow(f.S),
    Mpv: await vaultRow(pv(f.M)),
    Xpv: await vaultRow(pv(f.X)),
    roles: [await memberRole(f.S, f.M.userId), await memberRole(f.S, f.W.userId), await memberRole(f.S, f.R.userId)],
    xMember: await memberRole(f.S, f.X.userId),
    itemS: await itemRow(f.itemS.id),
    itemM: await itemRow(f.itemM.id),
    itemX: await itemRow(f.itemX.id),
    historyS: await historyCount(f.itemS.id),
    historyM: await historyCount(f.itemM.id),
    attS: await att(f.S, f.attS),
    attX: await att(pv(f.X), f.attX),
    sMembers: (await DB().prepare("SELECT COUNT(*) AS n FROM vault_members WHERE vault_id = ?").bind(f.S).first<number>("n")) ?? 0,
  };
}
/** rev bumps alone (a refused write may bump the vault cursor) are not a change of data. */
const sansRev = (s: Awaited<ReturnType<typeof snapshot>>) =>
  JSON.parse(JSON.stringify(s, (k, v) => (k === "rev" ? undefined : v))) as unknown;

describe("authorization matrix: vault-scoped routes", () => {
  it("is set up with every actor and a positive control for each role", async () => {
    const f = await fixture();
    expect(f.itemM.rev).toBeGreaterThan(0);
    expect(await historyCount(f.itemM.id)).toBe(1);
    // positive controls: the same kinds of request succeed for the right caller
    expect(await status(req(f.R, "GET", `/vaults/${f.S}/items/${f.itemS.id}/history`))).toBe(200);
    expect(await status(req(f.R, "GET", `/vaults/${f.S}/attachments/${f.attS}`))).toBe(200);
    expect(await status(req(f.M, "GET", `/vaults/${f.S}/attachments/${f.attS}`))).toBe(200);
    expect(await jsonOf(await req(f.R, "GET", `/vaults/${f.S}/attachments`))).toEqual({
      attachments: [{ id: f.attS, size: expect.any(Number), item: f.itemS.id }],
      more: false,
    });
    const extra = await addItem(f.W, f.S);
    expect(await status(req(f.W, "DELETE", `/vaults/${f.S}/items/${extra.id}?expectedRev=${extra.rev}`))).toBe(200);
  });

  for (const c of vaultCases) {
    it(`${c.name} → ${c.expect}`, async () => {
      const f = await fixture();
      const before = await snapshot(f);
      const r = await req(f[c.actor], c.method, c.path(f), c.body?.(f));
      expect(r.status, await r.text()).toBe(c.expect);
      expect(sansRev(await snapshot(f))).toEqual(sansRev(before));
    });
  }

  it("history of an item asked through another vault leaks nothing", async () => {
    const f = await fixture();
    const r = await req(f.X, "GET", `/vaults/${pv(f.X)}/items/${f.itemM.id}/history`);
    expect(r.status).toBe(200);
    expect((await jsonOf<{ history: unknown[] }>(r)).history).toEqual([]);
  });

  it("ids belonging to another vault can't be claimed: vault ids, item ids (also inside a batch), attachment ids", async () => {
    const f = await fixture();
    const before = await snapshot(f);
    // re-create an existing vault id (someone else's shared and personal vault)
    expect(await status(req(f.X, "POST", "/vaults", { id: f.S, meta: B, sealedKey: B }))).toBe(409);
    expect(await status(req(f.X, "POST", "/vaults", { id: pv(f.M), meta: B, sealedKey: B }))).toBe(409);
    // an item id that lives in M's vault, alone and as the second element of a batch
    const fresh = crypto.randomUUID();
    expect(await status(req(f.X, "POST", `/vaults/${pv(f.X)}/items`, { items: [item(f.itemM.id)] }))).toBe(409);
    expect(await status(req(f.X, "POST", `/vaults/${pv(f.X)}/items`, { items: [item(fresh), item(f.itemM.id)] }))).toBe(409);
    expect(await itemRow(fresh)).toBeNull(); // the batch is atomic
    // an attachment id used in another vault, and an upload pointing at another vault's item
    expect(await status(upload(f.W, f.S, f.attX, f.itemS.id))).toBe(409);
    expect(await status(upload(f.X, pv(f.X), crypto.randomUUID(), f.itemM.id))).toBe(404);
    expect(await status(upload(f.X, f.S, crypto.randomUUID(), f.itemS.id))).toBe(404);
    expect(await status(upload(f.R, f.S, crypto.randomUUID(), f.itemS.id))).toBe(403);
    expect(sansRev(await snapshot(f))).toEqual(sansRev(before));
    // the attachment bytes of X are untouched
    expect(new Uint8Array(await (await R2().get(`v/${pv(f.X)}/${f.attX}`))!.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]));
  });

  it("sync returns only the caller's vaults, whatever cursors it sends", async () => {
    const f = await fixture();
    const r = await req(f.X, "POST", "/sync", { vaults: { [f.S]: 0, [pv(f.M)]: 0 } });
    expect(r.status).toBe(200);
    const body = await jsonOf<{ vaults: { id: string }[]; removed: string[] }>(r);
    expect(body.vaults.map((v) => v.id)).toEqual([pv(f.X)]);
    expect(body.removed.sort()).toEqual([f.S, pv(f.M)].sort());
    const w = await jsonOf<{ vaults: { id: string; role: string }[] }>(await req(f.W, "POST", "/sync", { vaults: {} }));
    expect(w.vaults.map((v) => [v.id, v.role]).sort()).toEqual(
      [
        [pv(f.W), "owner"],
        [f.S, "write"],
      ].sort(),
    );
  });
});

describe("authorization matrix: per-user resources", () => {
  it("Sends, aliases and devices of another user can't be listed, changed or deleted", async () => {
    const f = await fixture();
    for (const u of [f.W, f.O, f.A1]) {
      expect(await status(req(u, "DELETE", `/sends/${f.sendX}`))).toBe(404);
      expect((await jsonOf<{ sends: { id: string }[] }>(await req(u, "GET", "/sends"))).sends.map((s) => s.id)).not.toContain(f.sendX);
      expect(
        await status(
          req(u, "POST", "/sends", { id: f.sendX, ciphertext: "BBBB", authHash: "B".repeat(43), maxViews: 1, expiresInHours: 1 }),
        ),
      ).toBe(409);

      expect(await status(req(u, "PUT", `/aliases/${encodeURIComponent(f.aliasX)}`, { enabled: false }))).toBe(404);
      expect(await status(req(u, "DELETE", `/aliases/${encodeURIComponent(f.aliasX)}`))).toBe(404);
      expect(
        (await jsonOf<{ aliases: { address: string }[] }>(await req(u, "GET", "/aliases"))).aliases.map((a) => a.address),
      ).not.toContain(f.aliasX);

      expect((await jsonOf<{ devices: { id: string }[] }>(await req(u, "GET", "/account/devices"))).devices.map((d) => d.id)).not.toContain(
        f.deviceX,
      );
    }
    await f.W.reauth();
    expect(await status(req(f.W, "DELETE", `/account/devices/${f.deviceX}`))).toBe(404);
    expect(await status(req(f.W, "POST", "/account/sessions/revoke-others"))).toBe(200);
    const audit = await jsonOf<{ events: { event: string }[] }>(await req(f.W, "GET", "/account/audit"));
    expect(audit.events.some((e) => e.event === "send.created" || e.event === "alias.created")).toBe(false);

    const send = await DB().prepare("SELECT ciphertext, auth_hash FROM sends WHERE id = ?").bind(f.sendX).first();
    expect(send).toEqual({ ciphertext: B, auth_hash: "A".repeat(43) });
    expect(await DB().prepare("SELECT enabled FROM aliases WHERE address = ?").bind(f.aliasX).first("enabled")).toBe(1);
    expect(await DB().prepare("SELECT revoked_at FROM devices WHERE id = ?").bind(f.deviceX).first("revoked_at")).toBeNull();
    // X still works
    expect(await status(req(f.X, "GET", "/account/devices"))).toBe(200);
  });

  it("security keys of another user can't be removed", async () => {
    const f = await fixture();
    const credId = "cred-of-x";
    await DB()
      .prepare("INSERT INTO webauthn_credentials (id, user_id, name, public_key, counter, created_at) VALUES (?, ?, 'key', ?, 0, ?)")
      .bind(credId, f.X.userId, B, Date.now())
      .run();
    await f.W.reauth();
    expect(await status(req(f.W, "DELETE", `/account/webauthn/${credId}`))).toBe(404);
    expect((await jsonOf<{ credentials: unknown[] }>(await req(f.W, "GET", "/account/webauthn"))).credentials).toEqual([]);
    expect(await DB().prepare("SELECT user_id FROM webauthn_credentials WHERE id = ?").bind(credId).first("user_id")).toBe(f.X.userId);
    await DB().prepare("DELETE FROM webauthn_credentials WHERE id = ?").bind(credId).run();
  });

  it("tickets minted for one user or session are refused for any other", async () => {
    const f = await fixture();
    // X's step-up ticket, presented by W, and by X's own second session
    const { opaquePassword } = await import("@paopass/core");
    const opaque = await import("../src/vendor/opaque/index.js");
    await opaque.ready;
    const { startLoginRequest } = opaque.client.startLogin({ password: opaquePassword(PW, f.X.secretKey) });
    const s = await jsonOf<{ ticket: string }>(await req(f.X, "POST", "/account/reauth/start", { startLoginRequest }));
    expect(await status(req(f.W, "POST", "/account/reauth/finish", { ticket: s.ticket, finishLoginRequest: B }))).toBe(403);
    const x2 = (await login(f.X.email, PW, f.X.secretKey, await Device.create("x second")))!.user!;
    expect(await status(req(x2, "POST", "/account/reauth/finish", { ticket: s.ticket, finishLoginRequest: B }))).toBe(403);

    // a fresh session of W can't finish X's password change, security-key or TOTP enrolment
    const E = env as unknown as AppEnv;
    const pwTicket = await sealTicket(E, "password-change", { uid: f.X.userId, sid: "x" }, 60_000);
    const waTicket = await sealTicket(E, "webauthn-register", { uid: f.X.userId, sid: "x", ch: "c" }, 60_000);
    const totpTicket = await sealTicket(E, "2fa-enroll", { uid: f.X.userId, secret: "JBSWY3DPEHPK3PXP" }, 60_000);
    await f.W.reauth();
    expect(
      await status(
        req(f.W, "POST", "/account/password/finish", { ticket: pwTicket, registrationRecord: B, wrappedAk: B, previousWrappedAk: B }),
      ),
    ).toBe(403);
    const response = { id: B, rawId: B, type: "public-key", response: { clientDataJSON: B, attestationObject: B } };
    expect(await status(req(f.W, "POST", "/account/webauthn/register/finish", { ticket: waTicket, name: "k", response }))).toBe(403);
    expect(await status(req(f.W, "POST", "/account/2fa/totp/confirm", { ticket: totpTicket, code: "123456" }))).toBe(403);
    expect(await DB().prepare("SELECT 1 AS x FROM twofa WHERE user_id IN (?, ?)").bind(f.X.userId, f.W.userId).first()).toBeNull();
  });
});

describe("authorization matrix: instance administration", () => {
  it("members can't use any admin route", async () => {
    const f = await fixture();
    await f.X.reauth();
    const routes: [string, string, unknown?][] = [
      ["GET", "/admin/users"],
      ["GET", "/admin/invites"],
      ["POST", "/admin/invites", { email: "authz-sneaky@example.com", role: "member" }],
      ["DELETE", `/admin/invites/${f.inviteMemberByOwner}`],
      ["PUT", `/admin/users/${f.W.userId}`, { disabled: true }],
      ["PUT", `/admin/users/${f.X.userId}/role`, { role: "admin" }],
      ["DELETE", `/admin/users/${f.W.userId}`],
    ];
    for (const [m, p, b] of routes) expect(await status(req(f.X, m, p, b)), `${m} ${p}`).toBe(403);
    expect(await DB().prepare("SELECT role FROM users WHERE id = ?").bind(f.X.userId).first("role")).toBe("member");
    expect(await DB().prepare("SELECT disabled_at FROM users WHERE id = ?").bind(f.W.userId).first("disabled_at")).toBeNull();
    expect(await DB().prepare("SELECT 1 AS x FROM invites WHERE code_hash = ?").bind(f.inviteMemberByOwner).first()).not.toBeNull();
  });

  it("admins can't act on the owner, on other admins or on themselves, nor change roles or mint admins", async () => {
    const f = await fixture();
    await f.A1.reauth();
    const cases: [string, string, unknown?][] = [
      ["PUT", `/admin/users/${f.O.userId}`, { disabled: true }],
      ["PUT", `/admin/users/${f.A2.userId}`, { disabled: true }],
      ["PUT", `/admin/users/${f.A1.userId}`, { disabled: true }],
      ["DELETE", `/admin/users/${f.O.userId}`],
      ["DELETE", `/admin/users/${f.A2.userId}`],
      ["DELETE", `/admin/users/${f.A1.userId}`],
      ["PUT", `/admin/users/${f.X.userId}/role`, { role: "admin" }],
      ["PUT", `/admin/users/${f.A1.userId}/role`, { role: "admin" }],
      ["PUT", `/admin/users/${f.A2.userId}/role`, { role: "member" }],
      ["PUT", `/admin/users/${f.O.userId}/role`, { role: "member" }],
      ["POST", "/admin/invites", { email: "authz-admin3@example.com", role: "admin" }],
      // only the owner mints admins, so only the owner cancels an admin invite
      ["DELETE", `/admin/invites/${f.inviteAdminByOwner}`],
    ];
    for (const [m, p, b] of cases) expect(await status(req(f.A1, m, p, b)), `${m} ${p}`).toBe(403);
    const roles = await DB()
      .prepare("SELECT id, role, disabled_at FROM users WHERE id IN (?, ?, ?, ?)")
      .bind(f.O.userId, f.A1.userId, f.A2.userId, f.X.userId)
      .all<{ id: string; role: string; disabled_at: number | null }>();
    expect(Object.fromEntries(roles.results.map((r) => [r.id, [r.role, r.disabled_at]]))).toEqual({
      [f.O.userId]: ["owner", null],
      [f.A1.userId]: ["admin", null],
      [f.A2.userId]: ["admin", null],
      [f.X.userId]: ["member", null],
    });
    expect(await DB().prepare("SELECT 1 AS x FROM invites WHERE code_hash = ?").bind(f.inviteAdminByOwner).first()).not.toBeNull();
    // unknown target
    expect(await status(req(f.A1, "PUT", `/admin/users/${crypto.randomUUID()}`, { disabled: true }))).toBe(404);
    // what admins may do: cancel a member invite
    expect(await status(req(f.A1, "DELETE", `/admin/invites/${f.inviteMemberByOwner}`))).toBe(204);
  });

  it("the owner can't demote, disable or delete itself; a demotion applies to live tokens at once", async () => {
    const f = await fixture();
    await f.O.reauth();
    expect(await status(req(f.O, "PUT", `/admin/users/${f.O.userId}/role`, { role: "member" }))).toBe(403);
    expect(await status(req(f.O, "PUT", `/admin/users/${f.O.userId}`, { disabled: true }))).toBe(403);
    expect(await status(req(f.O, "DELETE", `/admin/users/${f.O.userId}`))).toBe(403);
    expect(await status(req(f.O, "DELETE", "/account"))).toBe(403);
    expect(await DB().prepare("SELECT role FROM users WHERE id = ?").bind(f.O.userId).first("role")).toBe("owner");
    expect(await status(req(f.O, "DELETE", `/admin/invites/${f.inviteAdminByOwner}`))).toBe(204);

    expect(await status(req(f.A2, "GET", "/admin/users"))).toBe(200);
    expect(await status(req(f.O, "PUT", `/admin/users/${f.A2.userId}/role`, { role: "member" }))).toBe(204);
    expect(await status(req(f.A2, "GET", "/admin/users"))).toBe(403); // same access token, role read from the DB
    expect(await status(req(f.O, "PUT", `/admin/users/${f.A2.userId}/role`, { role: "admin" }))).toBe(204);
    expect(await status(req(f.A2, "GET", "/admin/users"))).toBe(200);
  });
});

describe("authorization matrix: who the caller is", () => {
  const authed: [string, string][] = [
    ["POST", "/auth/logout"],
    ["POST", "/sync"],
    ["POST", "/vaults"],
    ["PUT", "/vaults/00000000-0000-4000-8000-000000000000"],
    ["DELETE", "/vaults/00000000-0000-4000-8000-000000000000"],
    ["POST", "/vaults/00000000-0000-4000-8000-000000000000/items"],
    ["PUT", "/vaults/00000000-0000-4000-8000-000000000000/items/00000000-0000-4000-8000-000000000001"],
    ["DELETE", "/vaults/00000000-0000-4000-8000-000000000000/items/00000000-0000-4000-8000-000000000001?expectedRev=1"],
    ["GET", "/vaults/00000000-0000-4000-8000-000000000000/items/00000000-0000-4000-8000-000000000001/history"],
    ["POST", "/vaults/00000000-0000-4000-8000-000000000000/members"],
    ["PUT", "/vaults/00000000-0000-4000-8000-000000000000/members/00000000-0000-4000-8000-000000000001"],
    ["POST", "/vaults/00000000-0000-4000-8000-000000000000/rotate"],
    ["GET", "/vaults/00000000-0000-4000-8000-000000000000/attachments"],
    ["GET", "/vaults/00000000-0000-4000-8000-000000000000/attachments/00000000-0000-4000-8000-000000000001"],
    ["DELETE", "/vaults/00000000-0000-4000-8000-000000000000/attachments/00000000-0000-4000-8000-000000000001"],
    ["GET", "/account/devices"],
    ["DELETE", "/account/devices/00000000-0000-4000-8000-000000000001"],
    ["POST", "/account/sessions/revoke-others"],
    ["GET", "/account/audit"],
    ["GET", "/account/users/00000000-0000-4000-8000-000000000001/public-keys"],
    ["GET", "/account/directory"],
    ["GET", "/account/2fa"],
    ["POST", "/account/2fa/totp/start"],
    ["POST", "/account/2fa/totp/confirm"],
    ["POST", "/account/2fa/disable"],
    ["GET", "/account/webauthn"],
    ["POST", "/account/webauthn/register/start"],
    ["POST", "/account/webauthn/register/finish"],
    ["DELETE", "/account/webauthn/abc"],
    ["GET", "/account/recovery"],
    ["PUT", "/account/recovery"],
    ["POST", "/account/reauth/start"],
    ["POST", "/account/reauth/finish"],
    ["PUT", "/account/pin"],
    ["DELETE", "/account/pin"],
    ["POST", "/account/password/start"],
    ["POST", "/account/password/finish"],
    ["DELETE", "/account"],
    ["GET", "/admin/users"],
    ["GET", "/admin/invites"],
    ["POST", "/admin/invites"],
    ["DELETE", `/admin/invites/${"A".repeat(43)}`],
    ["PUT", "/admin/users/00000000-0000-4000-8000-000000000001"],
    ["PUT", "/admin/users/00000000-0000-4000-8000-000000000001/role"],
    ["DELETE", "/admin/users/00000000-0000-4000-8000-000000000001"],
    ["GET", "/aliases"],
    ["POST", "/aliases"],
    ["PUT", "/aliases/a@alias.localhost"],
    ["DELETE", "/aliases/a@alias.localhost"],
    ["GET", "/sends"],
    ["POST", "/sends"],
    ["DELETE", `/sends/${"A".repeat(22)}`],
    ["POST", "/realtime/ticket"],
  ];

  it("every authenticated route refuses anonymous callers and borrowed tokens", async () => {
    const f = await fixture();
    for (const [m, p] of authed) {
      const body = m === "GET" || m === "DELETE" ? undefined : "{}";
      const anon = await call(p, { method: m, headers: body ? { "Content-Type": "application/json" } : {}, body });
      expect(anon.status, `anonymous ${m} ${p}`).toBe(401);
      // X's access token, proof signed by W's device key
      const stolen = await req(f.X, m, p, body ? {} : undefined, { device: f.W.device });
      expect(stolen.status, `borrowed token ${m} ${p}`).toBe(401);
    }
    // attachment upload (streamed body) as well
    const up = await call("/vaults/00000000-0000-4000-8000-000000000000/attachments/00000000-0000-4000-8000-000000000001", {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream", "X-Item-Id": "00000000-0000-4000-8000-000000000002" },
      body: new Uint8Array([1]),
    });
    expect(up.status).toBe(401);
  });

  it("disabled and deleted users are locked out at once, even with a live access token", async () => {
    const f = await fixture();
    const [c1, c2, c3] = await invitesFrom(f.O, [
      ["authz-disabled@example.com", "member"],
      ["authz-admindisabled@example.com", "member"],
      ["authz-deleted@example.com", "member"],
    ]);
    const D = await register("authz-disabled@example.com", PW, { invite: c1! });
    const D2 = await register("authz-admindisabled@example.com", PW, { invite: c2! });
    const Del = await register("authz-deleted@example.com", PW, { invite: c3! });
    const probes = async (u: TestUser) => [
      await status(req(u, "GET", "/account/devices")),
      await status(req(u, "POST", "/sync", { vaults: {} })),
      await status(req(u, "POST", "/realtime/ticket")),
      await status(req(u, "POST", `/vaults/${pv(u)}/items`, { items: [item(crypto.randomUUID())] })),
      (
        await call("/auth/refresh", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "PP-Proof": await u.device.proof(
              "POST",
              `${BASE}/auth/refresh`,
              u.session.refreshToken,
              undefined,
              JSON.stringify({ refreshToken: u.session.refreshToken }),
            ),
          },
          body: JSON.stringify({ refreshToken: u.session.refreshToken }),
        })
      ).status,
    ];
    // disabled directly (sessions still un-revoked): the account check alone must lock it out
    await DB().prepare("UPDATE users SET disabled_at = ? WHERE id = ?").bind(Date.now(), D.userId).run();
    expect(await probes(D)).toEqual([401, 401, 401, 401, 401]);
    expect((await login(D.email, PW, D.secretKey, D.device)).user).toBeUndefined();
    expect(await status(req(f.X, "GET", `/account/users/${D.userId}/public-keys`))).toBe(404);
    // can't be added to a vault while disabled
    expect(
      await status(
        req(f.M, "POST", `/vaults/${f.S}/members`, {
          userId: D.userId,
          role: "read",
          keyVersion: 1,
          sealedKey: B,
          manifest: "x",
          manifestVersion: ((await vaultRow(f.S)) as { manifest_version: number }).manifest_version + 1,
        }),
      ),
    ).toBe(404);

    await f.A1.reauth();
    expect(await status(req(f.A1, "PUT", `/admin/users/${D2.userId}`, { disabled: true }))).toBe(204);
    expect(await probes(D2)).toEqual([401, 401, 401, 401, 401]);
    // re-enabling does not resurrect the old sessions
    expect(await status(req(f.A1, "PUT", `/admin/users/${D2.userId}`, { disabled: false }))).toBe(204);
    expect(await probes(D2)).toEqual([401, 401, 401, 401, 401]);

    expect(await status(req(f.A1, "DELETE", `/admin/users/${Del.userId}`))).toBe(204);
    expect(await probes(Del)).toEqual([401, 401, 401, 401, 401]);
    expect((await login(Del.email, PW, Del.secretKey, Del.device)).user).toBeUndefined();
  });

  it("a revoked device loses its session, its refresh token and its ability to sign in again", async () => {
    const f = await fixture();
    const dev2 = await Device.create("x tablet");
    const x2 = (await login(f.X.email, PW, f.X.secretKey, dev2)).user!;
    const dev2Id = (await jsonOf<{ devices: { id: string; current: boolean }[] }>(await req(x2, "GET", "/account/devices"))).devices.find(
      (d) => d.current,
    )!.id;
    // the revoked device can't revoke the revoker first: step-up is required and per session
    expect(await status(req(x2, "DELETE", `/account/devices/${f.deviceX}`))).toBe(403);
    await f.X.reauth();
    expect(await status(req(f.X, "DELETE", `/account/devices/${dev2Id}`))).toBe(204);
    expect(await status(req(x2, "GET", "/account/devices"))).toBe(401);
    expect(await status(req(x2, "POST", "/realtime/ticket"))).toBe(401);
    expect((await login(f.X.email, PW, f.X.secretKey, dev2)).status).toBe(403);
    expect(await status(req(f.X, "GET", "/account/devices"))).toBe(200);
  });

  it("step-up routes refuse a stale session, and freshness is per session", async () => {
    const f = await fixture();
    const [code] = await invitesFrom(f.O, [["authz-stale@example.com", "member"]]);
    const U = await register("authz-stale@example.com", PW, { invite: code! });
    const U2 = (await login(U.email, PW, U.secretKey, await Device.create("stale 2")))!.user!;
    const UV = crypto.randomUUID();
    expect(await status(req(U, "POST", "/vaults", { id: UV, meta: B, sealedKey: B }))).toBe(201);
    const recovery = { wrappedAkRecovery: B, verifier: "A".repeat(43) };
    const stepUp = (u: TestUser): [string, string, unknown?][] => [
      ["DELETE", `/account/devices/${crypto.randomUUID()}`],
      ["DELETE", `/vaults/${UV}`],
      ["PUT", "/account/recovery", recovery],
      ["POST", "/account/2fa/totp/start"],
      ["POST", "/account/2fa/disable", { code: "123456" }],
      ["POST", "/account/webauthn/register/start"],
      ["POST", "/account/webauthn/register/finish", { ticket: B, name: "k", response: {} }],
      ["DELETE", "/account/webauthn/abc"],
      ["PUT", "/account/pin", { verifier: "A".repeat(43), share: "A".repeat(43) }],
      ["POST", "/account/password/start", { registrationRequest: B }],
      ["POST", "/account/password/finish", { ticket: B, registrationRecord: B, wrappedAk: B, previousWrappedAk: B }],
      ["DELETE", "/account"],
      ...(u === f.O
        ? ([
            ["POST", "/admin/invites", { email: "authz-late@example.com", role: "member" }],
            ["PUT", `/admin/users/${f.X.userId}`, { disabled: true }],
            ["PUT", `/admin/users/${f.X.userId}/role`, { role: "admin" }],
            ["DELETE", `/admin/users/${f.X.userId}`],
          ] as [string, string, unknown?][])
        : []),
    ];
    const isReauth = async (r: Response) => r.status === 403 && (await r.json<{ reauth?: boolean }>()).reauth === true;
    // never re-authenticated
    for (const [m, p, b] of stepUp(U)) expect(await isReauth(await req(U, m, p, b)), `${m} ${p}`).toBe(true);
    // fresh on one session only
    await U.reauth();
    for (const [m, p, b] of stepUp(U2)) expect(await isReauth(await req(U2, m, p, b)), `other session ${m} ${p}`).toBe(true);
    // stale after 5 minutes
    await makeStale(U);
    for (const [m, p, b] of stepUp(U)) expect(await isReauth(await req(U, m, p, b)), `stale ${m} ${p}`).toBe(true);
    await makeStale(f.O);
    for (const [m, p, b] of stepUp(f.O).slice(-4)) expect(await isReauth(await req(f.O, m, p, b)), `stale owner ${m} ${p}`).toBe(true);
    expect(await DB().prepare("SELECT role, disabled_at FROM users WHERE id = ?").bind(f.X.userId).first()).toEqual({
      role: "member",
      disabled_at: null,
    });
  });

  it("REQUIRE_2FA: an account without a second factor reads and manages itself but changes nothing else", async () => {
    const f = await fixture();
    const strict = { env: { REQUIRE_2FA: "true" } };
    const blocked: [string, string, unknown?][] = [
      ["POST", "/vaults", { id: crypto.randomUUID(), meta: B, sealedKey: B }],
      ["POST", `/vaults/${pv(f.X)}/items`, { items: [item(crypto.randomUUID())] }],
      ["PUT", `/vaults/${pv(f.X)}/items/${f.itemX.id}`, { expectedRev: f.itemX.rev, ...upd(50) }],
      ["DELETE", `/vaults/${pv(f.X)}/attachments/${f.attX}`],
      ["POST", "/aliases", { mode: "random" }],
      ["PUT", `/aliases/${encodeURIComponent(f.aliasX)}`, { enabled: false }],
      ["POST", "/sends", { id: sendIdOf(), ciphertext: B, authHash: "A".repeat(43), maxViews: 1, expiresInHours: 1 }],
      ["DELETE", `/sends/${f.sendX}`],
    ];
    for (const [m, p, b] of blocked) {
      const r = await req(f.X, m, p, b, strict);
      expect([r.status, (await r.json<{ error: string }>()).error], `${m} ${p}`).toEqual([403, "twofa_required"]);
    }
    const adminBlocked = await req(f.A1, "POST", "/admin/invites", { email: "authz-2fa@example.com", role: "member" }, strict);
    expect(adminBlocked.status).toBe(403);
    expect(await status(req(f.X, "POST", "/sync", { vaults: {} }, strict))).toBe(200);
    expect(await status(req(f.X, "GET", `/vaults/${pv(f.X)}/attachments/${f.attX}`, undefined, strict))).toBe(200);
    expect(await status(req(f.X, "POST", "/realtime/ticket", undefined, strict))).toBe(200);
    expect(await status(req(f.X, "GET", "/account/2fa", undefined, strict))).toBe(200);
    expect((await itemRow(f.itemX.id))!.version).toBe(1);
  });

  it("realtime: a ticket opens only its own user's hub, and nobody hears about vaults they don't belong to", async () => {
    const f = await fixture();
    const ticketOf = async (u: TestUser) => (await jsonOf<{ ticket: string }>(await req(u, "POST", "/realtime/ticket"))).ticket;
    const connect = (ticket: string) =>
      call("/realtime/connect", { headers: { Upgrade: "websocket", "Sec-WebSocket-Protocol": `paopass.v1, paopass.ticket.${ticket}` } });
    const open = async (u: TestUser) => {
      const res = await connect(await ticketOf(u));
      expect(res.status).toBe(101);
      const ws = res.webSocket!;
      ws.accept();
      const messages: { vaultId?: string; reason?: string }[] = [];
      ws.addEventListener("message", (e) => messages.push(JSON.parse(e.data as string)));
      return { ws, messages };
    };
    // a ticket naming another user's session is refused (forged with the server key: still bound to that session)
    const forged = await sealTicket(
      env as unknown as AppEnv,
      "realtime",
      { uid: f.M.userId, did: "d", sid: f.X.session.accessToken, jti: "j" },
      30_000,
    );
    expect((await connect(forged)).status).toBe(401);

    const x = await open(f.X);
    const w = await open(f.W);
    await addItem(f.M, f.S);
    await vi.waitFor(() => expect(w.messages.some((m) => m.vaultId === f.S)).toBe(true));
    await addItem(f.X, pv(f.X));
    await vi.waitFor(() => expect(x.messages.some((m) => m.vaultId === pv(f.X))).toBe(true));
    expect(x.messages.some((m) => m.vaultId === f.S)).toBe(false);
    x.ws.close();
    w.ws.close();
  });
});

describe("authorization matrix: middleware scope", () => {
  it("the attachments switch (no R2 bucket) refuses only attachment routes, not the rest of /vaults", async () => {
    const f = await fixture();
    const noR2 = { env: { FILES: undefined } as unknown as Partial<AppEnv> };
    expect(await status(req(f.X, "GET", `/vaults/${pv(f.X)}/attachments/${f.attX}`, undefined, noR2))).toBe(403);
    expect(await status(req(f.X, "GET", `/vaults/${pv(f.X)}/attachments`, undefined, noR2))).toBe(403);
    expect(await status(req(f.X, "POST", `/vaults/${pv(f.X)}/items`, { items: [item(crypto.randomUUID())] }, noR2))).toBe(201);
    expect(await status(req(f.X, "GET", `/vaults/${pv(f.X)}/items/${f.itemX.id}/history`, undefined, noR2))).toBe(200);
    expect(await status(req(f.X, "POST", "/vaults", { id: crypto.randomUUID(), meta: B, sealedKey: B }, noR2))).toBe(201);
    // and the authorization checks still run first for everyone else
    expect(await status(req(f.W, "GET", `/vaults/${pv(f.X)}/items/${f.itemX.id}/history`, undefined, noR2))).toBe(404);
  });
});

describe("authorization matrix: members who left and vaults that are gone", () => {
  it("a removed member keeps nothing: no items, history, files, writes or hints, whatever ids and old keys it holds", async () => {
    const f = await fixture();
    // M creates a fresh shared vault with R in it, then removes R (key rotation)
    const V = crypto.randomUUID();
    expect(await status(req(f.M, "POST", "/vaults", { id: V, meta: B, sealedKey: B, manifest: "m1" }))).toBe(201);
    expect(
      await status(
        req(f.M, "POST", `/vaults/${V}/members`, {
          userId: f.R.userId,
          role: "write",
          keyVersion: 1,
          sealedKey: B,
          manifest: "m2",
          manifestVersion: 2,
        }),
      ),
    ).toBe(204);
    const it1 = await addItem(f.R, V);
    const rev = await editItem(f.R, V, it1.id, it1.rev, 2);
    const att = crypto.randomUUID();
    expect(await status(upload(f.R, V, att, it1.id))).toBe(201);

    const rhub = await (async () => {
      const t = (await jsonOf<{ ticket: string }>(await req(f.R, "POST", "/realtime/ticket"))).ticket;
      const res = await call("/realtime/connect", {
        headers: { Upgrade: "websocket", "Sec-WebSocket-Protocol": `paopass.v1, paopass.ticket.${t}` },
      });
      const ws = res.webSocket!;
      ws.accept();
      const messages: { vaultId?: string; reason?: string }[] = [];
      ws.addEventListener("message", (e) => messages.push(JSON.parse(e.data as string)));
      return { ws, messages };
    })();

    const vrev = ((await vaultRow(V)) as { rev: number }).rev;
    const rot = await req(f.M, "POST", `/vaults/${V}/rotate`, {
      removeUserId: f.R.userId,
      expectedRev: vrev,
      keyVersion: 2,
      meta: "BBBB",
      members: [{ userId: f.M.userId, sealedKey: B }],
      items: [{ id: it1.id, wrappedKey: B }],
      manifest: "m3",
      manifestVersion: 3,
    });
    expect(rot.status, await rot.text()).toBe(204);
    await vi.waitFor(() => expect(rhub.messages.some((m) => m.reason === "vault-removed")).toBe(true));
    rhub.messages.length = 0;

    const r = f.R;
    expect(await status(req(r, "GET", `/vaults/${V}/items/${it1.id}/history`))).toBe(404);
    expect(await status(req(r, "GET", `/vaults/${V}/attachments/${att}`))).toBe(404);
    expect(await status(req(r, "DELETE", `/vaults/${V}/attachments/${att}`))).toBe(404);
    expect(await status(upload(r, V, crypto.randomUUID(), it1.id))).toBe(404);
    expect(await status(req(r, "POST", `/vaults/${V}/items`, { items: [item(crypto.randomUUID(), 1, 1)] }))).toBe(404);
    expect(await status(req(r, "PUT", `/vaults/${V}/items/${it1.id}`, { expectedRev: rev, ...upd(3) }))).toBe(404);
    expect(await status(req(r, "DELETE", `/vaults/${V}/items/${it1.id}?expectedRev=${rev}`))).toBe(404);
    // ...nor through its own vault (URL mismatch with an id it remembers)
    expect(await status(req(r, "DELETE", `/vaults/${pv(r)}/items/${it1.id}?expectedRev=${rev}`))).toBe(409);
    expect(await status(req(r, "PUT", `/vaults/${V}/members/${r.userId}`, { role: "write", manifest: "x", manifestVersion: 4 }))).toBe(404);
    const sync = await jsonOf<{ vaults: { id: string }[]; removed: string[] }>(await req(r, "POST", "/sync", { vaults: { [V]: 1 } }));
    expect(sync.vaults.map((v) => v.id)).not.toContain(V);
    expect(sync.removed).toEqual([V]);
    // later changes in V don't reach R's hub
    await addItem(f.M, V, 2);
    await addItem(r, pv(r));
    await vi.waitFor(() => expect(rhub.messages.some((m) => m.vaultId === pv(r))).toBe(true));
    expect(rhub.messages.some((m) => m.vaultId === V)).toBe(false);
    rhub.ws.close();
    // M's data in V is intact; history of the remembered item is not R's to destroy
    expect((await itemRow(it1.id))!.deleted_at).toBeNull();
    expect(await historyCount(it1.id)).toBe(0); // the rotation itself drops old versions
    await editItem(f.M, V, it1.id, (await DB().prepare("SELECT rev FROM items WHERE id = ?").bind(it1.id).first<number>("rev"))!, 3, 2);
    expect(await historyCount(it1.id)).toBe(1);
    expect(await status(req(r, "DELETE", `/vaults/${pv(r)}/items/${it1.id}?expectedRev=1`))).toBe(409);
    expect(await historyCount(it1.id)).toBe(1);
  });

  it("a deleted shared vault is gone for every member", async () => {
    const f = await fixture();
    const V = crypto.randomUUID();
    expect(await status(req(f.M, "POST", "/vaults", { id: V, meta: B, sealedKey: B, manifest: "m1" }))).toBe(201);
    expect(
      await status(
        req(f.M, "POST", `/vaults/${V}/members`, {
          userId: f.W.userId,
          role: "write",
          keyVersion: 1,
          sealedKey: B,
          manifest: "m2",
          manifestVersion: 2,
        }),
      ),
    ).toBe(204);
    const it1 = await addItem(f.W, V);
    const att = crypto.randomUUID();
    expect(await status(upload(f.W, V, att, it1.id))).toBe(201);
    await f.M.reauth();
    expect(await status(req(f.M, "DELETE", `/vaults/${V}`))).toBe(204);
    for (const u of [f.M, f.W]) {
      expect(await status(req(u, "GET", `/vaults/${V}/items/${it1.id}/history`))).toBe(404);
      expect(await status(req(u, "GET", `/vaults/${V}/attachments/${att}`))).toBe(404);
      expect(await status(req(u, "POST", `/vaults/${V}/items`, { items: [item(crypto.randomUUID())] }))).toBe(404);
    }
    // the id can't be taken over by someone else
    expect(await status(req(f.X, "POST", "/vaults", { id: V, meta: B, sealedKey: B }))).toBe(409);
  });
});

describe("authorization matrix: no side effects on refusal", () => {
  it("a role change for someone who isn't a member changes nothing (no manifest bump)", async () => {
    const f = await fixture();
    const before = await vaultRow(f.S);
    const v = (before as { manifest_version: number }).manifest_version;
    const r = await req(f.M, "PUT", `/vaults/${f.S}/members/${f.X.userId}`, { role: "write", manifest: "bogus", manifestVersion: v + 1 });
    expect(r.status).toBe(409);
    expect(await vaultRow(f.S)).toEqual(before);
  });

  it("a deleted attachment is not served while its file waits in the deletion queue", async () => {
    const f = await fixture();
    const aid = crypto.randomUUID();
    expect(await status(upload(f.X, pv(f.X), aid, f.itemX.id))).toBe(201);
    expect(await status(req(f.X, "GET", `/vaults/${pv(f.X)}/attachments/${aid}`))).toBe(200);
    expect(await status(req(f.X, "DELETE", `/vaults/${pv(f.X)}/attachments/${aid}`))).toBe(204);
    // the object is still in R2 until the cron drains r2_deletions
    expect(await env.FILES!.head(`v/${pv(f.X)}/${aid}`)).not.toBeNull();
    expect(await status(req(f.X, "GET", `/vaults/${pv(f.X)}/attachments/${aid}`))).toBe(404);
  });
});
