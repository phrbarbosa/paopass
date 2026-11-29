/**
 * Attachments (crypto-spec §4.3): the file is split into 64 KiB segments, each sealed with the
 * per-file key FK and bound to (attachment id, index, last?). Reordering, dropping, truncating
 * or splicing segments from another file all fail authentication.
 */
import { aad, decrypt, DecryptError, encrypt, importKey } from "./aead.ts";
import { type Bytes, concat } from "./bytes.ts";

export const SEGMENT = 64 * 1024;
const OVERHEAD = 1 + 12 + 16;

const segAad = (aid: string, i: number, last: boolean) => aad("attachment", aid, String(i), last ? "1" : "0");

export async function encryptFile(fkRaw: Uint8Array, aid: string, data: Uint8Array): Promise<Bytes> {
  const fk = await importKey(fkRaw);
  const n = Math.max(1, Math.ceil(data.length / SEGMENT));
  const parts: Uint8Array[] = [];
  for (let i = 0; i < n; i++) {
    parts.push(await encrypt(fk, data.subarray(i * SEGMENT, (i + 1) * SEGMENT), segAad(aid, i, i === n - 1)));
  }
  return concat(...parts);
}

export async function decryptFile(fkRaw: Uint8Array, aid: string, blob: Uint8Array): Promise<Bytes> {
  const fk = await importKey(fkRaw);
  const full = SEGMENT + OVERHEAD;
  const n = Math.max(1, Math.ceil(blob.length / full));
  if (blob.length < OVERHEAD) throw new DecryptError();
  const parts: Uint8Array[] = [];
  for (let i = 0; i < n; i++) {
    parts.push(await decrypt(fk, blob.subarray(i * full, (i + 1) * full), segAad(aid, i, i === n - 1)));
  }
  return concat(...parts);
}

export function encryptedSize(plainSize: number): number {
  return Math.max(1, Math.ceil(plainSize / SEGMENT)) * OVERHEAD + plainSize;
}

/** The plaintext size of a well-formed blob of `blobSize` bytes (the inverse of `encryptedSize`). */
export function plaintextSize(blobSize: number): number {
  const n = Math.max(1, Math.ceil(blobSize / (SEGMENT + OVERHEAD)));
  return Math.max(0, blobSize - n * OVERHEAD);
}
