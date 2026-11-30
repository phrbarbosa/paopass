/**
 * PaoPass export format (crypto-spec §6).
 *   plaintext: JSON { format: "paopass-export", version: 1, exportedAt, vaults: [{ name, unverified?, items }], files? }
 *   encrypted: "PPX1" ‖ salt[16] ‖ u32be(memKiB) ‖ u32be(iterations) ‖ u32be(parallelism)
 *              ‖ enc(Argon2id(NFKC(password), salt), json, aad("export"))
 * `files` (attachment contents) and `vaults[].unverified` are optional, additive fields: an export
 * without them is the original v1 format and imports unchanged, and a reader that doesn't know
 * them ignores them.
 */
import { argon2id } from "hash-wasm";
import { aad, decrypt, encrypt, importKey } from "../crypto/aead.ts";
import { concat, fromB64, fromUtf8, randomBytes, u32be, utf8 } from "../crypto/bytes.ts";
import type { ItemPayload } from "../items/model.ts";
import { ATTACHMENT_ID } from "../items/sanitize.ts";
import { ImportError, type ImportResult, type ImportedFile, finalize } from "./types.ts";
import { TRASHED_TAG } from "./protonpass.ts";

/** The plaintext of one attachment, linked to the item whose `attachments[].id` equals `attachmentId`. */
export interface ExportedFile {
  attachmentId: string;
  name: string;
  mime: string;
  /** Plaintext size in bytes (the decoded length of `data`). */
  size: number;
  /** File contents, standard padded base64 (RFC 4648 §4). */
  data: string;
}

export interface ExportFile {
  format: "paopass-export";
  version: 1;
  exportedAt: number;
  vaults: {
    name: string;
    /**
     * A vault shared with the exporter whose owner they never confirmed (crypto-spec §4.4), or that
     * failed verification: its contents may have been planted by the server. Absent otherwise.
     */
    unverified?: true;
    items: (ItemPayload & { trashed?: boolean })[];
  }[];
  /** Attachment contents. Absent when exported without files (and in every export made before it existed). */
  files?: ExportedFile[];
}

/** Largest attachment a PaoPass server stores (apps/server/src/routes/attachments.ts MAX_FILE). */
export const MAX_IMPORTED_FILE = 95 * 1024 * 1024;
/**
 * Cap on the attachment bytes put into one export. The whole export is built, base64-encoded,
 * serialised and encrypted in the tab's memory (several copies at once), so a larger one can
 * crash a phone or tablet. Above it, files are downloaded one by one from each item.
 */
export const EXPORT_FILES_LIMIT = 100 * 1024 * 1024;

const MAGIC = utf8("PPX1");
const PARAMS = { mem: 65536, t: 3, p: 4 };

export type ExportKdf = (password: string, salt: Uint8Array, p: { mem: number; t: number; p: number }) => Promise<Uint8Array>;
const argon: ExportKdf = (password, salt, p) =>
  argon2id({ password, salt, memorySize: p.mem, iterations: p.t, parallelism: p.p, hashLength: 32, outputType: "binary" });

export async function encryptExport(data: ExportFile, password: string, kdf: ExportKdf = argon): Promise<Uint8Array> {
  if (password.length < 8) throw new Error("export password too short");
  const salt = randomBytes(16);
  const key = await importKey(await kdf(password.normalize("NFKC"), salt, PARAMS));
  const box = await encrypt(key, utf8(JSON.stringify(data)), aad("export"));
  return concat(MAGIC, salt, u32be(PARAMS.mem), u32be(PARAMS.t), u32be(PARAMS.p), box);
}

export function isEncryptedExport(b: Uint8Array): boolean {
  return b.length > 32 && MAGIC.every((x, i) => b[i] === x);
}

export async function decryptExport(b: Uint8Array, password: string, kdf: ExportKdf = argon): Promise<ExportFile> {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const p = { mem: dv.getUint32(20), t: dv.getUint32(24), p: dv.getUint32(28) };
  // Refuse absurd parameters from a hostile file (memory/CPU exhaustion). PaoPass writes
  // 64 MiB / t=3 / p=4; allow up to 4× that memory for future versions, nothing more.
  if (p.mem > 1 << 18 || p.t > 10 || p.p > 8 || p.t < 1 || p.p < 1 || p.mem < 8 * p.p)
    throw new ImportError("Unsupported export parameters.", "corrupt");
  const key = await importKey(await kdf(password.normalize("NFKC"), b.subarray(4, 20), p));
  try {
    return JSON.parse(fromUtf8(await decrypt(key, b.subarray(32), aad("export"))));
  } catch {
    throw new ImportError("Could not decrypt the export: wrong password?", "bad_password");
  }
}

type Loose = Record<string, unknown>;
const obj = (x: unknown): Loose => (x && typeof x === "object" ? (x as Loose) : {});

/** Untrusted `files` → attachment id → file. A malformed entry is counted and skipped, never thrown. */
function readFiles(list: unknown): { byId: Map<string, ImportedFile>; bad: number } {
  const byId = new Map<string, ImportedFile>();
  if (list === undefined) return { byId, bad: 0 };
  if (!Array.isArray(list)) return { byId, bad: 1 };
  let bad = 0;
  for (const entry of list) {
    const { attachmentId: id, name, mime, size, data } = obj(entry);
    let bytes: Uint8Array | undefined;
    try {
      if (typeof data === "string" && data.length <= Math.ceil(MAX_IMPORTED_FILE / 3) * 4) bytes = fromB64(data);
    } catch {
      bytes = undefined;
    }
    const ok =
      typeof id === "string" &&
      ATTACHMENT_ID.test(id) &&
      !byId.has(id) &&
      typeof name === "string" &&
      bytes &&
      (size === undefined || size === bytes.length);
    if (!ok) {
      bad++;
      continue;
    }
    byId.set(id, {
      name: name.slice(0, 255) || "file",
      mime: typeof mime === "string" && mime ? mime.slice(0, 255) : "application/octet-stream",
      bytes: bytes!,
    });
  }
  return { byId, bad };
}

/** The attachment ids an untrusted item references, each once. */
const refIds = (it: unknown): string[] => {
  const refs = obj(it).attachments;
  return [...new Set((Array.isArray(refs) ? refs : []).map((a) => obj(a).id).filter((id): id is string => typeof id === "string"))];
};

export function fromPaoPassExport(data: ExportFile): ImportResult {
  if (data?.format !== "paopass-export" || data.version !== 1) throw new ImportError("Not a PaoPass export.", "unsupported");
  if (!Array.isArray(data.vaults)) throw new ImportError("Not a PaoPass export.", "corrupt");
  let trashed = 0;
  const warnings: string[] = [];
  const { byId, bad } = readFiles(obj(data).files);
  const rawItems = (v: unknown): unknown[] => {
    const items = obj(v).items;
    return Array.isArray(items) ? items : [];
  };
  // A file goes to the one item that references its id. An id that several items reference can't
  // be told apart (a member of another shared vault can copy any attachment record of a vault they
  // read into an item of their own, crypto-spec §6.2): no item gets the file, and the report says
  // so. Exports since then reference each file from one item only.
  const claims = new Map<string, number>();
  for (const v of data.vaults) for (const it of rawItems(v)) for (const id of refIds(it)) claims.set(id, (claims.get(id) ?? 0) + 1);
  const ambiguous = new Set([...byId.keys()].filter((id) => claims.get(id)! > 1));
  for (const id of ambiguous) byId.delete(id);
  // The file is untrusted: finalize() normalises every item. Only `trashed` and the ids in
  // `attachments` (to find each item's files) are read here.
  const vaults = data.vaults.map((v) => {
    const raw = rawItems(v);
    const files = raw.map((it) =>
      refIds(it).flatMap((id) => {
        const f = byId.get(id);
        if (!f) return [];
        byId.delete(id);
        return [f];
      }),
    );
    const items = raw.map((it) => {
      if (!it || typeof it !== "object") return it;
      const { trashed: tr, ...p } = it as ItemPayload & { trashed?: unknown };
      // Claims on an ambiguous file are reported as such, not as files the export lacks.
      const q = refIds(p).some((id) => ambiguous.has(id))
        ? { ...p, attachments: (p.attachments as unknown[]).filter((a) => !ambiguous.has(obj(a).id as string)) }
        : p;
      if (tr !== true) return q;
      trashed++;
      return { ...q, tags: [...(Array.isArray(q.tags) ? q.tags : []), TRASHED_TAG] };
    });
    return {
      name: v?.name,
      items: items as ItemPayload[],
      ...(files.some((f) => f.length) ? { files } : {}),
      ...(obj(v).unverified === true ? { unverified: true as const } : {}),
    };
  });
  if (ambiguous.size)
    warnings.push(`${ambiguous.size} file(s) are claimed by more than one item and were not attached; they are in the export.`);
  const skipped = bad + byId.size; // what is left in byId belongs to no item
  if (skipped) warnings.push(`${skipped} file(s) in the export could not be read or belong to no item and were skipped.`);
  const r = finalize("paopass", vaults, warnings, trashed);
  if (ambiguous.size) r.report.ambiguousFiles = ambiguous.size;
  return r;
}
