/**
 * Hostile import files: archives built to exhaust memory or CPU, JSON with prototype keys,
 * wrong types, absurd nesting and numbers, malformed CSV. An import must either produce
 * well-formed items or fail with an ImportError, quickly.
 */
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { strToU8, zipSync } from "fflate";
import { ImportError, importFile } from "../src/import/index.ts";
import { decryptExport } from "../src/import/paopass.ts";
import { parseCsv } from "../src/import/csv.ts";
import { ITEM_TYPES, searchableText, type ItemPayload } from "../src/items/model.ts";
import { loginMatches } from "../src/items/match.ts";
import { sanitizePayload } from "../src/items/sanitize.ts";
import { protonExport } from "./fixtures/protonpass-export.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const zip = (files: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
const u32 = (d: Uint8Array, at: number) => new DataView(d.buffer, d.byteOffset).getUint32(at, true);
const setU32 = (d: Uint8Array, at: number, v: number) => new DataView(d.buffer, d.byteOffset).setUint32(at, v, true);

/** Offsets of the central directory headers of a ZIP made by zipSync (no comment). */
function centralHeaders(z: Uint8Array): number[] {
  const eocd = z.length - 22;
  const count = new DataView(z.buffer, z.byteOffset).getUint16(eocd + 10, true);
  let o = u32(z, eocd + 16);
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    out.push(o);
    const dv = new DataView(z.buffer, z.byteOffset);
    o += 46 + dv.getUint16(o + 28, true) + dv.getUint16(o + 30, true) + dv.getUint16(o + 32, true);
  }
  return out;
}

/** Every invariant the apps rely on when they read an item. */
function wellFormed(p: ItemPayload) {
  expect(Object.getPrototypeOf(p)).toBe(Object.prototype);
  expect(ITEM_TYPES).toContain(p.type);
  expect(typeof p.title).toBe("string");
  expect(Number.isFinite(new Date(p.createdAt).getTime())).toBe(true);
  expect(Number.isFinite(new Date(p.updatedAt).getTime())).toBe(true);
  expect(Object.hasOwn(p, "__proto__")).toBe(false);
  expect(() => searchableText(p)).not.toThrow();
  if (p.type === "login") {
    expect(() => loginMatches(p, "https://example.com/")).not.toThrow();
    for (const u of p.urls ?? []) expect(typeof u.url).toBe("string");
  }
  for (const f of p.fields ?? []) expect([typeof f.name, typeof f.value]).toEqual(["string", "string"]);
  for (const t of p.tags ?? []) expect(typeof t).toBe("string");
  expect(p.attachments ?? []).toEqual([]);
}

async function importsCleanly(bytes: Uint8Array) {
  try {
    const r = await importFile(bytes);
    for (const v of r.vaults) {
      expect(typeof v.name).toBe("string");
      for (const p of v.items) wellFormed(p);
    }
  } catch (e) {
    expect(e).toBeInstanceOf(ImportError);
  }
}

describe("ZIP bombs", () => {
  it("decompresses a single data file, so the size cap can't be multiplied by repeating it", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 3; i++) files[`Proton Pass ${i}/data.json`] = JSON.stringify(protonExport);
    const z = zip(files);
    // each entry claims 200 MB (under the 256 MB cap): fflate allocates what is declared, so
    // N such entries cost N × 200 MB. Entries after the first are made undecodable (unknown
    // compression method): the import only succeeds if they are never decompressed.
    const hs = centralHeaders(z);
    for (const h of hs) setU32(z, h + 24, 200 * 1024 * 1024);
    for (const h of hs.slice(1)) new DataView(z.buffer).setUint16(h + 10, 99, true);
    const r = await importFile(z);
    expect(r.report.items).toBe(8);
  });

  it("refuses a data file declared larger than the cap before allocating it", async () => {
    const z = zip({ "Proton Pass/data.json": JSON.stringify(protonExport) });
    setU32(z, centralHeaders(z)[0]! + 24, 0xfffffff0);
    await expect(importFile(z)).rejects.toMatchObject({ code: "corrupt", message: expect.stringMatching(/256 MB/) });
  });

  it("can't inflate past the declared size", async () => {
    const z = zipSync({ "Proton Pass/data.json": strToU8(JSON.stringify({ vaults: {}, pad: "x".repeat(1_000_000) })) });
    setU32(z, centralHeaders(z)[0]! + 24, 64);
    await expect(importFile(z)).rejects.toBeInstanceOf(ImportError);
  });

  it("refuses a ZIP64 directory that claims millions of entries in a few bytes", async () => {
    const base = zip({ "Proton Pass/data.json": JSON.stringify(protonExport) });
    const eocd = base.length - 22;
    const cdOffset = u32(base, eocd + 16);
    const cdSize = u32(base, eocd + 12);
    const body = base.subarray(0, eocd);
    const rec = new Uint8Array(56);
    const r = new DataView(rec.buffer);
    r.setUint32(0, 0x06064b50, true);
    r.setUint32(4, 44, true);
    r.setUint32(24, 3_000_000, true); // entries on this disk
    r.setUint32(32, 3_000_000, true); // total entries
    r.setUint32(40, cdSize, true);
    r.setUint32(48, cdOffset, true);
    const loc = new Uint8Array(20);
    const l = new DataView(loc.buffer);
    l.setUint32(0, 0x07064b50, true);
    l.setUint32(8, body.length, true);
    l.setUint32(16, 1, true);
    const end = base.slice(eocd);
    new DataView(end.buffer).setUint16(8, 0xffff, true);
    new DataView(end.buffer).setUint16(10, 0xffff, true);
    const z = new Uint8Array([...body, ...rec, ...loc, ...end]);
    const t = Date.now();
    await expect(importFile(z)).rejects.toMatchObject({ code: "corrupt", message: expect.stringMatching(/too many files/) });
    expect(Date.now() - t).toBeLessThan(5_000);
  });

  it("path-like entry names are only names (nothing is written to disk)", async () => {
    const r = await importFile(zip({ "../../../Proton Pass/data.json": JSON.stringify(protonExport), "/etc/files/x": "x" }));
    expect(r.report.items).toBe(8);
  });
});

describe("hostile JSON", () => {
  const paopass = (items: unknown[]) =>
    enc(JSON.stringify({ format: "paopass-export", version: 1, exportedAt: 0, vaults: [{ name: "V", items }] }));

  it("PaoPass export: wrong types are normalised, unknown types skipped, attachment references dropped", async () => {
    const r = await importFile(
      paopass([
        {
          type: "login",
          title: { a: 1 },
          urls: [{ url: 7 }, "https://x.example", { url: "https://ok.example", match: "evil" }],
          createdAt: 1e308,
        },
        { type: "teleporter", title: "?" },
        null,
        "string",
        {
          type: "note",
          title: "n",
          attachments: [
            { id: "../../../aliases/x", key: "k" },
            { id: "0f8fad5b-d9cb-469f-a165-70867728950e", key: "k" },
          ],
          tags: "abc",
        },
      ]),
    );
    expect(r.report.items).toBe(2);
    for (const p of r.vaults[0]!.items) wellFormed(p);
    const login = r.vaults[0]!.items[0]!;
    expect(login).toMatchObject({ title: "Untitled", urls: [{ url: "https://ok.example" }] });
    expect(r.report.warnings.join(" ")).toMatch(/3 item\(s\) could not be read/);
    expect(r.report.warnings.join(" ")).toMatch(/attachment/);
  });

  it("__proto__ / constructor keys never reach a prototype", async () => {
    const evil = '{"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}}}';
    const files = [
      `{"format":"paopass-export","version":1,"exportedAt":0,"vaults":[{"name":"V","items":[{"type":"note","title":"t","createdAt":0,"updatedAt":0,"__proto__":{"polluted":1},"x":${evil}}]}]}`,
      `{"items":[{"type":1,"name":"n","__proto__":{"polluted":1},"login":${evil},"fields":[${evil}]}],"folders":[${evil}]}`,
      JSON.stringify(protonExport).replace('"vaults":{', `"vaults":{"__proto__":{"items":[{"data":{"type":"note","metadata":${evil}}}]},`),
    ];
    for (const f of files) await importsCleanly(enc(f));
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("deep nesting and huge numbers don't crash the import", async () => {
    const deep = "[".repeat(200_000) + "]".repeat(200_000);
    await importsCleanly(
      enc(
        `{"format":"paopass-export","version":1,"exportedAt":0,"vaults":[{"name":"V","items":[{"type":"note","title":"t","x":${deep}}]}]}`,
      ),
    );
    await importsCleanly(enc(`{"items":[{"type":1,"name":"n","fields":${deep}}]}`));
    await importsCleanly(
      enc(`{"vaults":{"a":{"items":[{"createTime":1e308,"modifyTime":-1e308,"data":{"type":"note","metadata":{"name":1e308}}}]}}}`),
    );
  });

  it("fuzz: any JSON shaped like a supported export imports cleanly or fails with an ImportError", async () => {
    const anyJson = fc.jsonValue({ maxDepth: 4 });
    const loose = fc.dictionary(
      fc.constantFrom(
        "type",
        "title",
        "name",
        "urls",
        "uris",
        "fields",
        "tags",
        "login",
        "data",
        "metadata",
        "content",
        "createdAt",
        "note",
        "attachments",
        "__proto__",
      ),
      anyJson,
    );
    const shapes = fc.oneof(
      fc.array(loose).map((items) => ({ format: "paopass-export", version: 1, exportedAt: 0, vaults: [{ name: "V", items }] })),
      fc
        .array(fc.record({ type: fc.integer({ min: 0, max: 6 }), name: anyJson, login: loose, fields: anyJson, notes: anyJson }))
        .map((items) => ({ items })),
      fc
        .array(
          fc.record({
            state: anyJson,
            data: fc.record({
              type: fc.constantFrom(...ITEM_TYPES, "creditCard", "x"),
              metadata: loose,
              content: loose,
              extraFields: anyJson,
            }),
          }),
        )
        .map((items) => ({ vaults: { a: { name: "A", items } } })),
    );
    await fc.assert(
      fc.asyncProperty(shapes, async (j) => importsCleanly(enc(JSON.stringify(j)))),
      { numRuns: 300 },
    );
  });

  it("fuzz: arbitrary bytes never escape as an internal error", async () => {
    await fc.assert(
      fc.asyncProperty(fc.oneof(fc.uint8Array({ maxLength: 512 }), fc.string().map(enc), fc.json().map(enc)), async (b) =>
        importsCleanly(b),
      ),
      { numRuns: 500 },
    );
  });
});

describe("CSV", () => {
  const cell = fc.string({ unit: fc.constantFrom("a", "b", ",", '"', "\n", "\r\n", " ", "é", "=") });
  const quote = (s: string) => `"${s.replace(/"/g, '""')}"`;

  it("fuzz: RFC 4180 round trip (quotes, commas, CRLF and newlines inside cells, BOM)", () => {
    fc.assert(
      fc.property(
        fc.array(fc.array(cell, { minLength: 2, maxLength: 4 }), { minLength: 1, maxLength: 6 }),
        fc.boolean(),
        fc.constantFrom("\n", "\r\n"),
        (rows, bom, eol) => {
          const text = (bom ? "﻿" : "") + rows.map((r) => r.map(quote).join(",")).join(eol) + eol;
          expect(parseCsv(text)).toEqual(rows);
        },
      ),
    );
  });

  it("fuzz: malformed CSV (stray and unterminated quotes) never throws", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(cell, { maxLength: 30 }), async (parts) => {
        const text = "name,url,username,password\n" + parts.join(",");
        expect(() => parseCsv(text)).not.toThrow();
        await importsCleanly(enc(text));
      }),
    );
  });

  it("Firefox CSV timestamps are milliseconds", async () => {
    const csv =
      '"url","username","password","httpRealm","formActionOrigin","guid","timeCreated","timeLastUsed","timePasswordChanged"\n' +
      '"https://a.example","u","p",,"https://a.example","{x}","1700000000000","1700000000000","1700000000001"\n';
    const r = await importFile(enc(csv));
    expect(r.vaults[0]!.items[0]).toMatchObject({ createdAt: 1700000000000, updatedAt: 1700000000001 });
  });
});

describe("sanitizePayload", () => {
  it("rejects what is not an item of a known type", () => {
    for (const v of [null, 1, "x", [], { title: "no type" }, { type: "teleporter" }, { type: "__proto__" }])
      expect(() => sanitizePayload(v)).toThrow(TypeError);
  });

  it("keeps a well-formed item as it is, including unknown future fields", () => {
    const p = {
      type: "login",
      title: "t",
      username: "u",
      urls: [{ url: "https://a.example", match: "host" }],
      fields: [{ name: "n", kind: "hidden", value: "v" }],
      passkeys: [{ credentialId: "c", rpId: "a.example", userHandle: "h", userName: "u", algorithm: -8, signCount: 3, createdAt: 5 }],
      attachments: [{ id: "0f8fad5b-d9cb-469f-a165-70867728950e", name: "f", size: 1, mime: "text/plain", key: "k", chunks: 1 }],
      createdAt: 1,
      updatedAt: 2,
      futureField: { nested: [1, 2] },
    };
    expect(sanitizePayload(structuredClone(p))).toEqual(p);
  });

  it("fuzz: output is always well-formed", () => {
    fc.assert(
      fc.property(
        fc.record({ type: fc.constantFrom(...ITEM_TYPES) }),
        fc.dictionary(fc.string(), fc.jsonValue({ maxDepth: 3 })),
        (t, rest) => {
          const p = sanitizePayload({ ...rest, ...t, attachments: undefined });
          wellFormed(p);
        },
      ),
    );
  });
});

describe("encrypted export header", () => {
  const header = (mem: number, t: number, p: number) => {
    const b = new Uint8Array(64);
    b.set([0x50, 0x50, 0x58, 0x31]); // "PPX1"
    const dv = new DataView(b.buffer);
    dv.setUint32(20, mem);
    dv.setUint32(24, t);
    dv.setUint32(28, p);
    return b;
  };
  it("refuses KDF parameters a hostile file uses to exhaust memory or CPU, before running the KDF", async () => {
    let ran = 0;
    const kdf = async () => {
      ran++;
      return new Uint8Array(32);
    };
    for (const [mem, t, p] of [
      [1 << 20, 3, 4], // 1 GiB
      [65536, 20, 4],
      [65536, 3, 16],
      [65536, 0, 4],
      [65536, 3, 0],
    ] as const)
      await expect(decryptExport(header(mem, t, p), "pw", kdf)).rejects.toMatchObject({ code: "corrupt" });
    expect(ran).toBe(0);
    // what PaoPass writes is accepted (and then fails on the password, not the header)
    await expect(decryptExport(header(65536, 3, 4), "pw", kdf)).rejects.toMatchObject({ code: "bad_password" });
    expect(ran).toBe(1);
  });
});
