import { describe, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import {
  AttachmentExportError,
  MemoryKV,
  b64u,
  encryptExport,
  hkdf,
  importFile,
  login,
  randomBytes,
  publicKeyFingerprint,
  register,
  utf8,
  type ItemPayload,
  type Platform,
  type Session,
} from "@paopass/core";
import * as opaque from "../src/vendor/opaque/index.js";

// hash-wasm (Argon2id) can't compile wasm inside workerd: inject fast KDFs for the local unlock
// and for the PPX1 export (the real Argon2id export is covered by the core golden vectors).
const fast = async (pw: string, salt: Uint8Array) => hkdf(new TextEncoder().encode(pw), salt, "test-kdf");
const exportKdf = (pw: string, salt: Uint8Array) => fast(pw, salt);

type PlatformOpts = { attachments?: boolean; noSizeList?: boolean };
let devices = 0;
function platform(o: PlatformOpts = {}): Platform {
  const worker = (exports as unknown as { default: Fetcher }).default;
  // Each person signs up from their own device (the sign-up limit is per IP address).
  const ip = `198.51.100.${++devices}`;
  return {
    baseUrl: "https://pass.test/api/v1",
    opaque: opaque,
    kv: new MemoryKV(),
    fetch: async (i: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(i, init);
      // A server from before the attachment listing existed: no such route.
      if (o.noSizeList && req.method === "GET" && /\/vaults\/[^/]+\/attachments(\?|$)/.test(req.url)) {
        return Response.json({ error: "not_found", message: "not found" }, { status: 404 });
      }
      req.headers.set("CF-Connecting-IP", ip);
      const res = await worker.fetch(req);
      // An instance without an R2 bucket answers features.attachments = false.
      if (o.attachments === false && new Request(i).url.endsWith("/instance")) {
        const j = (await res.json()) as { features: Record<string, unknown> };
        return Response.json({ ...j, features: { ...j.features, attachments: false } });
      }
      return res;
    },
    localKdf: fast,
  };
}
const R2 = () => (env as unknown as { FILES: R2Bucket }).FILES;

// Storage is shared by the tests of this file: one owner (the bootstrap token works once), the
// other accounts sign up through invites.
const OWNER_PW = "exporter password 1";
let ownerPromise: ReturnType<typeof register> | undefined;
const owner = async () =>
  (
    await (ownerPromise ??= register(platform(), {
      email: "exporter@example.com",
      password: OWNER_PW,
      bootstrap: "test-bootstrap-token",
      deviceName: "laptop",
    }))
  ).session;
async function invited(email: string, o: PlatformOpts = {}) {
  const inv = await (await owner()).createInvite(email, "member", OWNER_PW);
  return (await register(platform(o), { email, password: `${email} password`, invite: inv.code, deviceName: "tablet" })).session;
}

describe("export with attachment files → import into a fresh account", () => {
  it("carries every readable file in the PPX1 export and re-uploads it under a fresh key and id", async () => {
    const a = await owner();
    const scan = randomBytes(150_000); // three 64 KiB segments
    const note = utf8("recovery codes: 1111 2222\n");
    const doc = await a.createItem(a.personalVaultId!, { type: "note", title: "Passport", createdAt: 0, updatedAt: 0 });
    const old = await a.createItem(a.personalVaultId!, { type: "login", title: "Old bank", createdAt: 0, updatedAt: 0 });
    const attScan = await a.addAttachment(doc, { name: "passport.pdf", mime: "application/pdf", bytes: scan });
    await a.addAttachment(old, { name: "codes.txt", mime: "text/plain", bytes: note });
    await a.trashItem(old);
    expect(a.attachmentStats()).toEqual({ count: 2, bytes: scan.length + note.length });

    // without files: the original v1 export, no `files` key at all
    expect((await a.exportData()).data).not.toHaveProperty("files");

    const progress: number[] = [];
    const { data, skipped } = await a.exportData({ files: true, onProgress: (d) => progress.push(d) });
    expect(skipped).toEqual([]);
    expect(progress.at(-1)).toBe(scan.length + note.length);
    expect(data.files).toHaveLength(2);
    expect(data.files![0]).toMatchObject({ attachmentId: attScan.id, name: "passport.pdf", mime: "application/pdf", size: scan.length });
    const ppx = await encryptExport(data, "export password 1", exportKdf);
    // the export holds plaintext only inside the PPX1 envelope
    expect(new TextDecoder().decode(ppx)).not.toContain("passport.pdf");

    // ---- a fresh account on the same server imports it
    const b = await invited("importer@example.com");
    const result = await importFile(ppx, "auto", { passphrase: "export password 1", exportKdf });
    expect(result.report.files).toEqual({ count: 2, bytes: scan.length + note.length });
    expect(await b.importResult(result, { mode: "separate" })).toEqual({ created: 2, trashed: 1, files: 2, filesNotRestored: 0 });

    const [passport] = b.search("passport");
    const att = passport!.payload.attachments![0]!;
    expect(att.id).not.toBe(attScan.id);
    expect(att.key).not.toBe(attScan.key);
    expect(att).toMatchObject({ name: "passport.pdf", mime: "application/pdf", size: scan.length });
    expect((await b.getAttachment(passport!.id, att.id)).bytes).toEqual(scan);
    const [bank] = b.search("old bank", { trashed: true });
    expect(bank!.trashed).toBe(true);
    expect((await b.getAttachment(bank!.id, bank!.payload.attachments![0]!.id)).bytes).toEqual(note);
  });

  it("imports the items and reports the files it could not restore when the server has no attachment storage", async () => {
    const a = await invited("deeds@example.com");
    const id = await a.createItem(a.personalVaultId!, { type: "note", title: "Deed", createdAt: 0, updatedAt: 0 });
    await a.addAttachment(id, { name: "deed.pdf", mime: "application/pdf", bytes: randomBytes(1000) });
    const { data } = await a.exportData({ files: true });
    const c = await invited("nofiles@example.com", { attachments: false });
    expect(await c.attachmentsEnabled()).toBe(false);
    const r = await importFile(utf8(JSON.stringify(data)));
    expect(await c.importResult(r, { mode: "merge" })).toEqual({ created: 1, trashed: 0, files: 0, filesNotRestored: 1 });
    expect(c.search("deed")[0]!.payload.attachments ?? []).toEqual([]);
  });

  it("refuses to build an export that would silently lack a file", async () => {
    const a = await invited("broken@example.com");
    const id = await a.createItem(a.personalVaultId!, { type: "note", title: "Will", createdAt: 0, updatedAt: 0 });
    const att = await a.addAttachment(id, { name: "will.pdf", mime: "application/pdf", bytes: randomBytes(100) });
    await R2().delete(`v/${a.personalVaultId}/${att.id}`);
    await expect(a.exportData({ files: true })).rejects.toBeInstanceOf(AttachmentExportError);
    await expect(a.exportData({ files: true })).rejects.toMatchObject({ itemTitle: "Will", fileName: "will.pdf" });
  });
});

describe("export with files from a vault shared with a hostile member", () => {
  const evil = (p: Record<string, unknown>) => p as unknown as ItemPayload;
  let fam: ReturnType<typeof setup> | undefined;
  const family = () => (fam ??= setup());
  async function setup() {
    const alice = await invited("alice-owner@example.com");
    const reader = await invited("reader@example.com");
    const legacy = await invited("legacy-reader@example.com", { noSizeList: true });
    const mallory = await invited("mallory-files@example.com");
    // someone with no access to the vault, who later imports the reader's export
    const outsider = await invited("outsider-files@example.com");
    const S = await alice.createVault("Family");
    const dir = await alice.directory(true);
    const fp = (s: Session) => dir.find((u) => u.id === s.userId)!.fingerprint;
    await alice.shareVault(S, reader.userId, "read", fp(reader));
    await alice.shareVault(S, legacy.userId, "read", fp(legacy));
    await alice.shareVault(S, mallory.userId, "write", fp(mallory));
    await mallory.sync();
    await mallory.confirmOwner(S, publicKeyFingerprint(alice.userId, alice.publicKeys));

    // honest files: alice's in the shared vault, the reader's in their own vault
    const photo = randomBytes(2000);
    const pid = await alice.createItem(S, { type: "note", title: "Photos", createdAt: 0, updatedAt: 0 });
    await alice.addAttachment(pid, { name: "photo.jpg", mime: "image/jpeg", bytes: photo });
    const own = utf8("my own file");
    const oid = await reader.createItem(reader.personalVaultId!, { type: "note", title: "Mine", createdAt: 0, updatedAt: 0 });
    await reader.addAttachment(oid, { name: "own.txt", mime: "text/plain", bytes: own });

    // mallory: a real file that claims to be 2^53 - 1 bytes (over every export budget) ...
    const small = randomBytes(500);
    const hid = await mallory.createItem(S, { type: "note", title: "Huge", createdAt: 0, updatedAt: 0 });
    const hatt = await mallory.addAttachment(hid, { name: "huge.bin", mime: "application/octet-stream", bytes: small });
    await mallory.updateItem(hid, { ...mallory.item(hid)!.payload, attachments: [{ ...hatt, size: Number.MAX_SAFE_INTEGER }] });
    // ... a reference to a file that was never uploaded ...
    await mallory.createItem(
      S,
      evil({
        type: "note",
        title: "Ghost",
        createdAt: 0,
        updatedAt: 0,
        attachments: [{ id: crypto.randomUUID(), name: "ghost.bin", size: 10, mime: "x/y", key: b64u(randomBytes(32)), chunks: 0 }],
      }),
    );
    // ... and a real file recorded with a key that doesn't open it
    const bid = await mallory.createItem(S, { type: "note", title: "Broken", createdAt: 0, updatedAt: 0 });
    const batt = await mallory.addAttachment(bid, { name: "broken.bin", mime: "x/y", bytes: randomBytes(300) });
    await mallory.updateItem(bid, { ...mallory.item(bid)!.payload, attachments: [{ ...batt, key: b64u(randomBytes(32)) }] });

    for (const s of [alice, reader, legacy]) await s.sync();
    return { alice, reader, legacy, mallory, outsider, S, photo, own, small };
  }

  it("a read-only member who never confirmed the owner still exports: the hostile files are left out and reported", async () => {
    const { reader, photo, own, small } = await family();
    expect(reader.vaults().find((v) => v.name === "Family")).toMatchObject({ role: "read", verified: false });

    const progress: number[] = [];
    const { data, skipped } = await reader.exportData({ files: true, onProgress: (d) => progress.push(d) });
    expect(data.files!.map((f) => `${f.name}:${f.size}`).sort()).toEqual(
      [`huge.bin:${small.length}`, `own.txt:${own.length}`, `photo.jpg:${photo.length}`].sort(),
    );
    expect(skipped).toEqual([
      { vault: "Family", item: "Ghost", file: "ghost.bin", reason: "missing" },
      { vault: "Family", item: "Broken", file: "broken.bin", reason: "unavailable" },
    ]);

    // what the export screen shows before anything is downloaded: sizes are the server's
    const plan = await reader.exportFilesPlan();
    // the broken file is on the server: only downloading it shows that its key is wrong
    expect(plan).toMatchObject({ count: 4, bytes: own.length + photo.length + small.length + 300, tooBig: false });
    expect(plan.skipped).toEqual([{ vault: "Family", item: "Ghost", file: "ghost.bin", reason: "missing" }]);
    expect(progress.at(-1)).toBe(plan.bytes);
  });

  it("against a server without the size listing, a file claiming an absurd size is skipped without being downloaded", async () => {
    const { legacy, photo } = await family();
    const plan = await legacy.exportFilesPlan();
    expect(plan.tooBig).toBe(false);
    expect(plan.skipped).toEqual([{ vault: "Family", item: "Huge", file: "huge.bin", reason: "too_large" }]);
    const { data, skipped } = await legacy.exportData({ files: true });
    expect(data.files!.map((f) => f.name)).toEqual(["photo.jpg"]);
    expect(data.files![0]!.size).toBe(photo.length);
    expect(skipped).toEqual([
      { vault: "Family", item: "Huge", file: "huge.bin", reason: "too_large" },
      { vault: "Family", item: "Ghost", file: "ghost.bin", reason: "missing" },
      { vault: "Family", item: "Broken", file: "broken.bin", reason: "unavailable" },
    ]);
  });

  it("the owner of the vault still gets a hard failure: a backup of their own vault never silently lacks a file", async () => {
    const { alice } = await family();
    await expect(alice.exportData({ files: true })).rejects.toBeInstanceOf(AttachmentExportError);
    await expect(alice.exportData({ files: true })).rejects.toMatchObject({ itemTitle: "Ghost", fileName: "ghost.bin" });
  });

  it("a shared vault whose owner wasn't confirmed is marked unverified, and an import skips it unless asked", async () => {
    const { reader, outsider } = await family();
    const { data } = await reader.exportData();
    const family_ = data.vaults.find((v) => v.name === "Family")!;
    expect(family_.unverified).toBe(true);
    expect(data.vaults.find((v) => v.name !== "Family")).not.toHaveProperty("unverified");
    // after a round trip through a file, as a person would do it
    const r = await importFile(utf8(JSON.stringify(data)));
    expect(r.report.unverified).toEqual({ vaults: 1, items: family_.items.length });

    const own = data.vaults.filter((v) => !v.unverified).reduce((n, v) => n + v.items.length, 0);
    expect(await outsider.importResult(r, { mode: "separate" })).toEqual({
      created: own,
      trashed: 0,
      skippedUnverified: family_.items.length,
    });
    expect(outsider.vaults().map((v) => v.name)).not.toContain("Family");
    expect(outsider.search("ghost")).toEqual([]);

    // an explicit choice imports it (into a new vault of the importer's)
    expect(await outsider.importResult(r, { mode: "separate", includeUnverified: true })).toEqual({
      created: own + family_.items.length,
      trashed: 0,
    });
    expect(outsider.vaults().map((v) => v.name)).toContain("Family");
  });

  it("the Bitwarden-format export leaves out a shared vault whose owner wasn't confirmed, unless asked", async () => {
    const { reader, mallory } = await family();
    const inFamily = reader.items().filter((i) => reader.vaults().find((v) => v.id === i.vaultId)!.name === "Family").length;
    expect(inFamily).toBeGreaterThan(0);
    const { data, summary } = reader.exportBitwarden();
    expect(data.folders.map((f) => f.name)).toEqual(["Personal"]);
    expect(data.items.map((i) => i.name)).toEqual(["Mine"]);
    expect(summary).toMatchObject({ items: 1, unverified: inFamily });
    const all = reader.exportBitwarden({ includeUnverified: true });
    expect(all.data.folders.map((f) => f.name).sort()).toEqual(["Family", "Personal"]);
    expect(all.summary).toMatchObject({ items: 1 + inFamily, unverified: 0 });
    // confirmed on this device: an ordinary vault
    await mallory.sync();
    expect(mallory.exportBitwarden().summary.unverified).toBe(0);
  });

  it("a shared vault whose owner was confirmed on this device is exported as an ordinary vault", async () => {
    const { mallory } = await family(); // compared alice's safety number
    await mallory.sync();
    const { data } = await mallory.exportData();
    expect(data.vaults.find((v) => v.name === "Family")).not.toHaveProperty("unverified");
  });

  it("'Keep the original vaults' never puts an import into a shared vault because its name matches", async () => {
    const { alice, S } = await family();
    const solo = await alice.createVault("Solo");
    const note = (title: string) => ({ type: "note", title, createdAt: 0, updatedAt: 0 });
    const file = {
      format: "paopass-export",
      version: 1,
      exportedAt: 1,
      vaults: [
        { name: "family ", items: [note("Meant for my own copy")] },
        { name: "Solo", items: [note("Into my solo vault")] },
        { name: "personal", items: [note("Into my personal vault")] },
      ],
    };
    const r = await importFile(utf8(JSON.stringify(file)));
    const inFamily = () => alice.items().filter((i) => i.vaultId === S).length;
    const before = inFamily();

    // what the import screen shows before anything is written
    expect(await alice.importTargets(r)).toEqual([
      { name: "family ", items: 1, into: null },
      { name: "Solo", items: 1, into: { vaultId: solo, name: "Solo" } },
      { name: "personal", items: 1, into: { vaultId: alice.personalVaultId, name: "Personal" } },
    ]);
    expect(await alice.importResult(r, { mode: "separate" })).toEqual({ created: 3, trashed: 0 });
    expect(inFamily()).toBe(before); // nothing landed where the reader and mallory can see it
    const [copy] = alice.search("meant for my own copy");
    expect(copy!.vaultId).not.toBe(S);
    expect(alice.vaults().find((v) => v.id === copy!.vaultId)).toMatchObject({ name: "family ", ownerId: alice.userId, memberCount: 1 });
    expect(alice.search("into my solo vault")[0]!.vaultId).toBe(solo);
    expect(alice.search("into my personal vault")[0]!.vaultId).toBe(alice.personalVaultId);
  });

  it("the master-password step-up before an export is the server's re-authentication when it answers", async () => {
    const { reader } = await family();
    await expect(reader.confirmMasterPassword("not my password")).rejects.toMatchObject({ code: "invalid_credentials" });
    await reader.confirmMasterPassword("reader@example.com password");
    // while that step-up is fresh for the server, the next exports check the password on the device
    await reader.confirmMasterPassword("reader@example.com password");
    await expect(reader.confirmMasterPassword("not my password")).rejects.toMatchObject({ code: "invalid_credentials" });
    expect((await reader.activity()).filter((e) => e.event === "reauth")).toHaveLength(1);
  });

  it("the server lists a vault's attachment sizes to its members only", async () => {
    const { reader, alice, outsider, S } = await family();
    const r = await reader.api.request<{ attachments: { id: string; size: number }[]; more: boolean }>("GET", `/vaults/${S}/attachments`);
    expect(r.more).toBe(false);
    expect(r.attachments).toHaveLength(3); // photo, huge, broken (the ghost was never uploaded)
    for (const a of r.attachments) expect(a.size).toBeGreaterThan(0);
    await expect(outsider.api.request("GET", `/vaults/${S}/attachments`)).rejects.toMatchObject({ status: 404 });
    await expect(outsider.api.request("GET", `/vaults/${alice.personalVaultId}/attachments`)).rejects.toMatchObject({ status: 404 });
  });
});

describe("each attachment file is bound to exactly one item (a planted attachment id never captures it)", () => {
  const evil = (p: Record<string, unknown>) => p as unknown as ItemPayload;
  const fpOf = async (by: Session, s: Session) => (await by.directory(true)).find((u) => u.id === s.userId)!.fingerprint;
  const DB = () => (env as unknown as { DB: D1Database }).DB;
  const plant = (title: string, a: { id: string; key: string }, name = "decoy.bin") =>
    evil({
      type: "note",
      title,
      createdAt: 0,
      updatedAt: 0,
      attachments: [{ id: a.id, name, size: 1, mime: "x/y", key: a.key, chunks: 0 }],
    });
  // Every invite costs its issuer a step-up (10 per 15 minutes), and the owner has spent most of
  // theirs above: these accounts are invited by an admin of their own.
  let inviterP: Promise<Session> | undefined;
  const ADMIN_PW = "inviter-bind password";
  const inviter = () =>
    (inviterP ??= (async () => {
      const inv = await (await owner()).createInvite("inviter-bind@example.com", "admin", OWNER_PW);
      const r = await register(platform(), { email: "inviter-bind@example.com", password: ADMIN_PW, invite: inv.code, deviceName: "d" });
      return r.session;
    })());
  async function signUp(email: string): Promise<{ session: Session; secretKey: string; password: string }> {
    const inv = await (await inviter()).createInvite(email, "member", ADMIN_PW);
    const password = `${email} pw`;
    return { ...(await register(platform(), { email, password, invite: inv.code, deviceName: "laptop" })), password };
  }
  const member = async (email: string) => (await signUp(email)).session;

  /**
   * Alice owns "Zeta" (a shared vault) with a file; Mallory, a read-only member there, copies the
   * attachment record (id and key: any member can read it) into an item of her own vault "Alpha",
   * which sorts before "Zeta", and shares Alpha with Alice.
   */
  let setupP: ReturnType<typeof setup> | undefined;
  const planted = () => (setupP ??= setup());
  async function setup() {
    const reg = await signUp("alice-bind@example.com");
    const alice = reg.session;
    const mallory = await member("mallory-bind@example.com");
    const zeta = await alice.createVault("Zeta");
    await alice.shareVault(zeta, mallory.userId, "read", await fpOf(alice, mallory));
    const deed = randomBytes(4000);
    const did = await alice.createItem(zeta, { type: "note", title: "House deed", createdAt: 0, updatedAt: 0 });
    const att = await alice.addAttachment(did, { name: "deed.pdf", mime: "application/pdf", bytes: deed });
    await mallory.sync();
    const leaked = mallory.item(did)!.payload.attachments![0]!;
    expect(leaked.id).toBe(att.id);
    const alpha = await mallory.createVault("Alpha");
    await mallory.shareVault(alpha, alice.userId, "read", await fpOf(mallory, alice));
    await mallory.createItem(alpha, plant("Mallory's decoy", leaked));
    await alice.sync();
    return { alice, secretKey: reg.secretKey, password: reg.password, deed, att };
  }

  it("a member of my vault can't re-point my file onto their item when my export is restored", async () => {
    const { alice, deed, att } = await planted();
    const { data, skipped } = await alice.exportData({ files: true });
    expect(data.vaults.map((v) => v.name)).toEqual(["Personal", "Alpha", "Zeta"]);
    expect(data.files!.filter((f) => f.attachmentId === att.id)).toHaveLength(1);
    // the planted reference is left out of the export, and said so
    const decoy = data.vaults[1]!.items.find((i) => i.title === "Mallory's decoy")!;
    expect(decoy.attachments ?? []).toEqual([]);
    expect(data.vaults[2]!.items[0]!.attachments!.map((a) => a.id)).toEqual([att.id]);
    expect(skipped).toEqual([{ vault: "Alpha", item: "Mallory's decoy", file: "decoy.bin", reason: "duplicate" }]);
    expect((await alice.exportFilesPlan()).skipped).toEqual(skipped);

    const fresh = await member("fresh-bind@example.com");
    const r = await importFile(utf8(JSON.stringify(data)));
    expect(r.report.ambiguousFiles).toBeUndefined();
    expect(await fresh.importResult(r, { mode: "separate" })).toEqual({ created: 2, trashed: 0, files: 1, filesNotRestored: 0 });
    const [restored] = fresh.search("house deed");
    const [copy] = fresh.search("decoy");
    expect(copy!.payload.attachments ?? []).toEqual([]);
    expect(restored!.payload.attachments).toHaveLength(1);
    expect((await fresh.getAttachment(restored!.id, restored!.payload.attachments![0]!.id)).bytes).toEqual(deed);
  });

  it("on a device where the planter is unconfirmed, the file still goes to my item and the skipped vault takes nothing with it", async () => {
    const { secretKey, password, deed, att } = await planted();
    const phone = (await login(platform(), { email: "alice-bind@example.com", password, secretKey, deviceName: "phone" })).session;
    await phone.sync();
    const { data } = await phone.exportData({ files: true });
    expect(data.vaults.find((v) => v.name === "Alpha")!.unverified).toBe(true);
    expect(data.files!.map((f) => f.attachmentId)).toEqual([att.id]);
    const fresh = await member("fresh-bind-2@example.com");
    const r = await importFile(utf8(JSON.stringify(data)));
    expect(await fresh.importResult(r, { mode: "separate" })).toEqual({
      created: 1,
      trashed: 0,
      files: 1,
      filesNotRestored: 0,
      skippedUnverified: 1,
    });
    const [restored] = fresh.search("house deed");
    expect((await fresh.getAttachment(restored!.id, restored!.payload.attachments![0]!.id)).bytes).toEqual(deed);
  });

  it("an export made before the binding (two items claim the file) restores it onto neither and says so", async () => {
    const { alice, att } = await planted();
    const { data } = await alice.exportData({ files: true });
    // what the old code wrote: the planted reference stayed in the decoy item
    const old = structuredClone(data);
    old.vaults[1]!.items.find((i) => i.title === "Mallory's decoy")!.attachments = [
      { id: att.id, name: "decoy.bin", size: 1, mime: "x/y", key: att.key, chunks: 0 },
    ];
    const r = await importFile(utf8(JSON.stringify(old)));
    expect(r.report.ambiguousFiles).toBe(1);
    expect(r.report.files).toBeUndefined();
    expect(r.report.warnings).toContain("1 file(s) are claimed by more than one item and were not attached; they are in the export.");
    const fresh = await member("fresh-bind-3@example.com");
    expect(await fresh.importResult(r, { mode: "separate" })).toEqual({ created: 2, trashed: 0, filesAmbiguous: 1 });
    for (const i of fresh.items()) expect(i.payload.attachments ?? []).toEqual([]);
  });

  it("a writer of my own vault planting my file's id in another item there doesn't capture it either", async () => {
    const reg = await signUp("victim-same@example.com");
    const victim = reg.session;
    const writer = await member("writer-same@example.com");
    const v = await victim.createVault("Household");
    await victim.shareVault(v, writer.userId, "write", await fpOf(victim, writer));
    const id = await victim.createItem(v, { type: "note", title: "Zz real", createdAt: 0, updatedAt: 0 });
    const att = await victim.addAttachment(id, { name: "real.pdf", mime: "application/pdf", bytes: randomBytes(1000) });
    await writer.sync();
    await writer.confirmOwner(v, publicKeyFingerprint(victim.userId, victim.publicKeys));
    await writer.createItem(v, plant("Aa decoy", writer.item(id)!.payload.attachments![0]!));
    await victim.sync();
    // the server's row says which item holds the file
    const { data, skipped } = await victim.exportData({ files: true });
    const items = data.vaults.find((x) => x.name === "Household")!.items;
    expect(items.find((i) => i.title === "Zz real")!.attachments!.map((a) => a.id)).toEqual([att.id]);
    expect(items.find((i) => i.title === "Aa decoy")!.attachments ?? []).toEqual([]);
    expect(skipped).toEqual([{ vault: "Household", item: "Aa decoy", file: "decoy.bin", reason: "duplicate" }]);

    // A server that can't say (no attachment listing): the two can't be told apart, so neither is
    // dropped, the file is exported once, and an import attaches it to neither.
    const old = (
      await login(platform({ noSizeList: true }), {
        email: "victim-same@example.com",
        password: reg.password,
        secretKey: reg.secretKey,
        deviceName: "old",
      })
    ).session;
    await old.sync();
    const ex = await old.exportData({ files: true });
    expect(ex.skipped).toEqual([]);
    expect(ex.data.files).toHaveLength(1);
    const r = await importFile(utf8(JSON.stringify(ex.data)));
    expect(r.report.ambiguousFiles).toBe(1);
    expect(r.report.files).toBeUndefined();
  });

  it("a malicious server (an account it controls, ids read from D1) can't capture a file of a vault I own", async () => {
    const victim = await member("victim-d1@example.com");
    const op = await member("operator-d1@example.com");
    const solo = await victim.createVault("Taxes");
    const did = await victim.createItem(solo, { type: "note", title: "Tax return", createdAt: 0, updatedAt: 0 });
    const bytes = randomBytes(3000);
    await victim.addAttachment(did, { name: "return.pdf", mime: "application/pdf", bytes });
    const ids = (await DB().prepare("SELECT id FROM attachments WHERE vault_id = ?").bind(solo).all<{ id: string }>()).results.map(
      (r) => r.id,
    );
    expect(ids).toHaveLength(1);
    const notices = await op.createVault("Admin notices");
    await op.shareVault(notices, victim.userId, "read", await fpOf(op, victim));
    await op.createItem(notices, plant("Notice", { id: ids[0]!, key: "AA" }, "n"));
    await victim.sync();
    const { data, skipped } = await victim.exportData({ files: true });
    expect(data.files!.map((f) => f.attachmentId)).toEqual(ids);
    expect(skipped).toEqual([{ vault: "Admin notices", item: "Notice", file: "n", reason: "duplicate" }]);
    // what an import would upload, and onto which item (uploading is covered above)
    const r = await importFile(utf8(JSON.stringify(data)));
    const taxes = r.vaults.find((v) => v.name === "Taxes")!;
    expect(taxes.files).toEqual([[{ name: "return.pdf", mime: "application/pdf", bytes }]]);
    expect(r.vaults.find((v) => v.name === "Admin notices")!.files).toBeUndefined();
    expect(r.report.files).toEqual({ count: 1, bytes: bytes.length });
  });
});
