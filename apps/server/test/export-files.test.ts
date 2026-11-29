import { describe, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import {
  AttachmentExportError,
  MemoryKV,
  encryptExport,
  hkdf,
  importFile,
  randomBytes,
  register,
  utf8,
  type Platform,
} from "@paopass/core";
import * as opaque from "../src/vendor/opaque/index.js";

// hash-wasm (Argon2id) can't compile wasm inside workerd: inject fast KDFs for the local unlock
// and for the PPX1 export (the real Argon2id export is covered by the core golden vectors).
const fast = async (pw: string, salt: Uint8Array) => hkdf(new TextEncoder().encode(pw), salt, "test-kdf");
const exportKdf = (pw: string, salt: Uint8Array) => fast(pw, salt);

function platform(o: { attachments?: boolean } = {}): Platform {
  const worker = (exports as unknown as { default: Fetcher }).default;
  return {
    baseUrl: "https://pass.test/api/v1",
    opaque: opaque,
    kv: new MemoryKV(),
    fetch: async (i: RequestInfo | URL, init?: RequestInit) => {
      const res = await worker.fetch(i, init);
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
async function invited(email: string, o: { attachments?: boolean } = {}) {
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
    expect(await a.exportData()).not.toHaveProperty("files");

    const progress: number[] = [];
    const data = await a.exportData({ files: true, onProgress: (d) => progress.push(d) });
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
    const data = await a.exportData({ files: true });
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
