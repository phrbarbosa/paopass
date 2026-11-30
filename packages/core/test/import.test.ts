import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { ImportError, TRASHED_TAG, importBitwardenJson, importBrowserCsv, importFile } from "../src/import/index.ts";
import { parseCsv } from "../src/import/csv.ts";
import type { CardItem, IdentityItem, ItemPayload, LoginItem, WifiItem } from "../src/items/model.ts";
import { protonExport } from "./fixtures/protonpass-export.ts";
import { b64, utf8 } from "../src/crypto/bytes.ts";

const zip = (files: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));

describe("Proton Pass import", () => {
  it("imports the ZIP export with every item type", async () => {
    const bytes = zip({ "Proton Pass/data.json": JSON.stringify(protonExport), "Proton Pass/files/a1/scan.pdf": "%PDF" });
    const r = await importFile(bytes);
    expect(r.report).toMatchObject({ source: "protonpass", vaults: 2, items: 8, trashed: 1 });
    expect(r.report.byType).toEqual({ login: 1, note: 1, alias: 1, card: 1, identity: 1, wifi: 1, sshKey: 1, custom: 1 });
    expect(r.vaults.map((v) => v.name)).toEqual(["Personal", "Família"]);

    const login = r.vaults[0]!.items[0] as LoginItem;
    expect(login).toMatchObject({
      type: "login",
      title: "Example Forum",
      username: "user123",
      email: "user@example.org",
      password: "correct-horse-battery-staple",
      favorite: true,
      note: "old account",
      createdAt: 1700000000000,
    });
    expect(login.urls?.map((u) => u.url)).toEqual(["https://forum.example.org/login", "https://m.example.org"]);
    expect(login.totp).toContain("JBSWY3DPEHPK3PXP");
    expect(login.fields?.map((f) => f.kind)).toEqual(["hidden", "totp", "date"]);
    expect(login.fields?.[2]?.value).toBe("2023-07-22");
    expect(login.passkeys?.[0]).toMatchObject({ rpId: "example.org", userName: "user123" });
    expect(login.passkeys?.[0]?.privateKey).toBeUndefined();

    expect(r.vaults[0]!.items[1]!.tags).toContain(TRASHED_TAG);
    expect(r.vaults[0]!.items[2]).toMatchObject({ type: "alias", address: "shopping.abc123@passmail.example" });
    expect(r.vaults[0]!.items[3] as CardItem).toMatchObject({
      number: "4111111111111111",
      cvv: "123",
      expMonth: "07",
      expYear: "2029",
      pin: "0000",
    });
    const id = r.vaults[1]!.items[0] as IdentityItem;
    expect(id.fields?.find((f) => f.name === "Docs · CPF")).toMatchObject({ kind: "hidden", value: "000.000.000-00" });
    expect(id.fields?.find((f) => f.name === "Passport number")?.kind).toBe("hidden");
    expect((r.vaults[1]!.items[1] as WifiItem).security).toBe("wpa2");
    expect(r.report.warnings.join(" ")).toMatch(/passkey/);
    expect(r.report.warnings.join(" ")).toMatch(/attachment/);
  });

  it("can skip trashed items", async () => {
    const r = await importFile(new TextEncoder().encode(JSON.stringify(protonExport)), "auto", { includeTrashed: false });
    expect(r.report.items).toBe(7);
  });

  it("asks for a passphrase for the PGP export and uses the injected decryptor", async () => {
    const bytes = zip({ "Proton Pass/data.pgp": "-----BEGIN PGP MESSAGE-----\nfake\n-----END PGP MESSAGE-----" });
    await expect(importFile(bytes)).rejects.toMatchObject({ code: "encrypted" });
    const decryptPgp = async (_d: Uint8Array, pass: string) => {
      // eslint-disable-next-line security/detect-possible-timing-attacks -- test stub
      if (pass !== "export-pass") throw new Error("bad"); // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack
      return JSON.stringify(protonExport);
    };
    await expect(importFile(bytes, "auto", { decryptPgp, passphrase: "nope" })).rejects.toMatchObject({ code: "bad_password" });
    const r = await importFile(bytes, "auto", { decryptPgp, passphrase: "export-pass" });
    expect(r.report.items).toBe(8);
  });

  it("imports the CSV export", async () => {
    const csv =
      "type,name,url,email,username,password,note,totp,createTime,modifyTime,vault\n" +
      'login,Site,"https://a.example, https://b.example",me@example.org,me,"p,w""d","multi\nline",,1700000000,1700000000,Personal\n' +
      "alias,shop,,shop@alias.example,,,,,1700000000,1700000000,Personal\n";
    const r = await importFile(new TextEncoder().encode(csv));
    expect(r.report.items).toBe(2);
    const l = r.vaults[0]!.items[0] as LoginItem;
    expect(l.password).toBe('p,w"d');
    expect(l.note).toBe("multi\nline");
    expect(l.urls).toHaveLength(2);
  });

  it("rejects unrelated files with a clear error", async () => {
    await expect(importFile(zip({ "readme.txt": "hi" }))).rejects.toBeInstanceOf(ImportError);
    await expect(importFile(new TextEncoder().encode('{"foo":1}'))).rejects.toBeInstanceOf(ImportError);
    await expect(importFile(new TextEncoder().encode(JSON.stringify({ ...protonExport, encrypted: true })))).rejects.toMatchObject({
      code: "encrypted",
    });
  });
});

describe("other importers", () => {
  it("Bitwarden JSON", () => {
    const r = importBitwardenJson(
      JSON.stringify({
        encrypted: false,
        folders: [{ id: "f", name: "Work" }],
        items: [
          {
            type: 1,
            name: "Git",
            folderId: "f",
            login: { username: "u", password: "p", uris: [{ uri: "https://git.example" }], totp: "JBSWY3DPEHPK3PXP" },
            fields: [{ name: "x", value: "y", type: 1 }],
          },
          { type: 2, name: "Note", notes: "n" },
        ],
      }),
    );
    expect(r.report.byType).toEqual({ login: 1, note: 1 });
    expect(r.vaults[0]!.items[0]).toMatchObject({ folder: "Work", username: "u", fields: [{ kind: "hidden" }] });
  });

  it("browser CSV", () => {
    const r = importBrowserCsv("name,url,username,password,note\nGit,https://git.example,u,p,\n");
    expect(r.vaults[0]!.items[0]).toMatchObject({ title: "Git", username: "u", password: "p" });
  });

  it("CSV parser handles quotes and CRLF", () => {
    expect(parseCsv('a,"b ""c""",d\r\n1,2,3\r\n')).toEqual([
      ["a", 'b "c"', "d"],
      ["1", "2", "3"],
    ]);
  });
});

import { decryptExport, encryptExport, type ExportFile } from "../src/import/paopass.ts";
import { hkdf } from "../src/crypto/kdf.ts";

describe("PaoPass export", () => {
  const fastKdf = async (pw: string, salt: Uint8Array) => hkdf(new TextEncoder().encode(pw), salt, "test");
  const data: ExportFile = {
    format: "paopass-export",
    version: 1,
    exportedAt: 1,
    vaults: [{ name: "Personal", items: [{ type: "note", title: "n", createdAt: 0, updatedAt: 0, trashed: true }] }],
  };

  it("round-trips plaintext JSON through importFile, keeping trash state", async () => {
    const r = await importFile(new TextEncoder().encode(JSON.stringify(data)));
    expect(r.report).toMatchObject({ source: "paopass", items: 1, trashed: 1 });
    expect(r.vaults[0]!.items[0]!.tags).toContain(TRASHED_TAG);
  });

  it("encrypts with a password and rejects a wrong one", async () => {
    const enc = await encryptExport(data, "export password", fastKdf);
    expect(new TextDecoder().decode(enc.subarray(0, 4))).toBe("PPX1");
    expect(await decryptExport(enc, "export password", fastKdf)).toEqual(data);
    await expect(decryptExport(enc, "wrong password", fastKdf)).rejects.toMatchObject({ code: "bad_password" });
  });

  it("refuses hostile KDF parameters", async () => {
    const enc = await encryptExport(data, "export password", fastKdf);
    new DataView(enc.buffer).setUint32(20, 0xffffffff);
    await expect(decryptExport(enc, "export password", fastKdf)).rejects.toMatchObject({ code: "corrupt" });
  });
});

describe("PaoPass export with attachment files (additive `files` field)", () => {
  const fastKdf = async (pw: string, salt: Uint8Array) => hkdf(new TextEncoder().encode(pw), salt, "test");
  const AID = "0f8fad5b-d9cb-469f-a165-70867728950e";
  const AID2 = "1b4e28ba-2fa1-41d2-883f-0016d3cca427";
  const bytes = Uint8Array.from({ length: 70_000 }, (_, i) => (i * 13) & 0xff);
  const att = (id: string, name: string, size: number) => ({ id, name, size, mime: "application/pdf", key: "AAAA", chunks: 0 });
  const data: ExportFile = {
    format: "paopass-export",
    version: 1,
    exportedAt: 1,
    vaults: [
      {
        name: "Personal",
        items: [
          { type: "note", title: "with file", createdAt: 0, updatedAt: 0, attachments: [att(AID, "scan.pdf", bytes.length)] },
          { type: "note", title: "file missing", createdAt: 0, updatedAt: 0, attachments: [att(AID2, "gone.pdf", 3)] },
          { type: "note", title: "plain", createdAt: 0, updatedAt: 0 },
        ],
      },
    ],
    files: [{ attachmentId: AID, name: "scan.pdf", mime: "application/pdf", size: bytes.length, data: b64(bytes) }],
  };

  it("restores the files next to their items (plaintext and PPX1) and warns about references without a file", async () => {
    for (const file of [utf8(JSON.stringify(data)), await encryptExport(data, "export password", fastKdf)]) {
      const r = await importFile(file, "auto", { passphrase: "export password", exportKdf: fastKdf });
      const v = r.vaults[0]!;
      expect(v.items.map((i) => i.title)).toEqual(["with file", "file missing", "plain"]);
      // attachment references (and their old keys) never survive: the file is re-encrypted on upload
      for (const i of v.items) expect(i.attachments).toBeUndefined();
      expect(v.files).toEqual([[{ name: "scan.pdf", mime: "application/pdf", bytes }], [], []]);
      expect(r.report.files).toEqual({ count: 1, bytes: bytes.length });
      expect(r.report.warnings.join(" ")).toMatch(/1 attachment reference\(s\) were not imported/);
    }
  });

  it("old exports without `files` still import, unchanged", async () => {
    const { files: _omit, ...old } = data;
    const r = await importFile(utf8(JSON.stringify(old)));
    expect(r.vaults[0]!.files).toBeUndefined();
    expect(r.report.files).toBeUndefined();
    expect(r.report.warnings.join(" ")).toMatch(/2 attachment reference\(s\) were not imported/);
  });

  it("keeps files aligned with their items when an item before them is skipped", async () => {
    const hostile = { ...data, vaults: [{ name: "V", items: [{ type: "teleporter" }, ...data.vaults[0]!.items] }] };
    const r = await importFile(utf8(JSON.stringify(hostile)));
    expect(r.vaults[0]!.items[0]!.title).toBe("with file");
    expect(r.vaults[0]!.files![0]![0]!.bytes).toEqual(bytes);
  });

  it("drops hostile file entries (bad base64, unknown id, size mismatch, wrong types) with a warning", async () => {
    const bad = {
      ...data,
      files: [
        { attachmentId: AID, name: "scan.pdf", mime: "application/pdf", size: 3, data: "not base64!" },
        { attachmentId: "../../x", name: "x", mime: "x", size: 1, data: "AA==" },
        { attachmentId: AID2, name: "gone.pdf", mime: "application/pdf", size: 99, data: "AAAA" },
        { attachmentId: AID2, name: 5, mime: null, size: "3", data: 7 },
        null,
      ],
    };
    const r = await importFile(utf8(JSON.stringify(bad)));
    expect(r.vaults[0]!.files).toBeUndefined();
    expect(r.report.files).toBeUndefined();
    expect(r.report.warnings.join(" ")).toMatch(/5 file\(s\) in the export could not be read/);
  });

  it("never attaches a file whose id more than one item claims, and says the file is in the export", async () => {
    // An export made before files were bound to one item: a member of another vault planted the
    // victim's attachment id in items of vaults that sort first (crypto-spec §6.2).
    const decoy: ItemPayload = { type: "note", title: "decoy", createdAt: 0, updatedAt: 0, attachments: [att(AID, "decoy.bin", 1)] };
    const claimed: ExportFile = {
      ...data,
      vaults: [
        { name: "Alpha", items: [decoy] },
        { name: "Beta", unverified: true, items: [{ ...decoy, title: "also decoy" }] },
        ...data.vaults,
      ],
    };
    const r = await importFile(utf8(JSON.stringify(claimed)));
    expect(r.vaults.map((v) => v.files)).toEqual([undefined, undefined, undefined]);
    expect(r.report.files).toBeUndefined();
    expect(r.report.ambiguousFiles).toBe(1);
    const w = r.report.warnings.join(" ");
    expect(w).toMatch(/1 file\(s\) are claimed by more than one item and were not attached; they are in the export/);
    // the claims are not mistaken for files the export lacks: only "gone.pdf" is missing
    expect(w).toMatch(/1 attachment reference\(s\) were not imported: their files are not in the export/);
    expect(w).not.toMatch(/could not be read or belong to no item/);

    // the same id twice in ONE item is one claim: the file still goes to it
    const twice = structuredClone(data);
    twice.vaults[0]!.items[0]!.attachments!.push(att(AID, "scan.pdf", bytes.length));
    const r2 = await importFile(utf8(JSON.stringify(twice)));
    expect(r2.vaults[0]!.files![0]).toEqual([{ name: "scan.pdf", mime: "application/pdf", bytes }]);
    expect(r2.report.ambiguousFiles).toBeUndefined();
  });
});

describe("PaoPass export with unverified shared vaults (additive `unverified` field)", () => {
  const data: ExportFile = {
    format: "paopass-export",
    version: 1,
    exportedAt: 1,
    vaults: [
      { name: "Personal", items: [{ type: "note", title: "mine", createdAt: 0, updatedAt: 0 }] },
      {
        name: "Family",
        unverified: true,
        items: [
          { type: "note", title: "planted?", createdAt: 0, updatedAt: 0 },
          { type: "login", title: "also planted?", createdAt: 0, updatedAt: 0 },
        ],
      },
    ],
  };

  it("keeps the flag on the vault and counts what it holds in the report", async () => {
    const r = await importFile(utf8(JSON.stringify(data)));
    expect(r.vaults.map((v) => [v.name, v.unverified])).toEqual([
      ["Personal", undefined],
      ["Family", true],
    ]);
    expect(r.report.unverified).toEqual({ vaults: 1, items: 2 });
  });

  it("only a literal true marks a vault, and an export without the field has no unverified vaults", async () => {
    const odd = { ...data, vaults: data.vaults.map((v) => ({ ...v, unverified: "no" })) };
    expect((await importFile(utf8(JSON.stringify(odd)))).report.unverified).toBeUndefined();
    const old = { ...data, vaults: data.vaults.map(({ unverified: _u, ...v }) => v) };
    const r = await importFile(utf8(JSON.stringify(old)));
    expect(r.report.unverified).toBeUndefined();
    expect(r.vaults.every((v) => v.unverified === undefined)).toBe(true);
  });
});
