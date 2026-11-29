/**
 * PaoPass export format (crypto-spec §6).
 *   plaintext: JSON { format: "paopass-export", version: 1, exportedAt, vaults: [{ name, items }] }
 *   encrypted: "PPX1" ‖ salt[16] ‖ u32be(memKiB) ‖ u32be(iterations) ‖ u32be(parallelism)
 *              ‖ enc(Argon2id(password, salt), json, aad("export"))
 */
import { argon2id } from "hash-wasm";
import { aad, decrypt, encrypt, importKey } from "../crypto/aead.ts";
import { concat, fromUtf8, randomBytes, u32be, utf8 } from "../crypto/bytes.ts";
import type { ItemPayload } from "../items/model.ts";
import { ImportError, type ImportResult, finalize } from "./types.ts";
import { TRASHED_TAG } from "./protonpass.ts";

export interface ExportFile {
  format: "paopass-export";
  version: 1;
  exportedAt: number;
  vaults: { name: string; items: (ItemPayload & { trashed?: boolean })[] }[];
}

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

export function fromPaoPassExport(data: ExportFile): ImportResult {
  if (data?.format !== "paopass-export" || data.version !== 1) throw new ImportError("Not a PaoPass export.", "unsupported");
  if (!Array.isArray(data.vaults)) throw new ImportError("Not a PaoPass export.", "corrupt");
  let trashed = 0;
  // The file is untrusted: finalize() normalises every item; only `trashed` is read here.
  const vaults = data.vaults.map((v) => ({
    name: v?.name,
    items: (Array.isArray(v?.items) ? v.items : []).map((it) => {
      if (!it || typeof it !== "object") return it;
      const { trashed: tr, ...p } = it;
      if (tr !== true) return p;
      trashed++;
      return { ...p, tags: [...(Array.isArray(p.tags) ? p.tags : []), TRASHED_TAG] };
    }),
  }));
  return finalize("paopass", vaults, [], trashed);
}
