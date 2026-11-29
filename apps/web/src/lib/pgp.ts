import type { DecryptPgp } from "@paopass/core";

/** Same cap as a ZIP's data.json (packages/core/src/import/protonpass.ts). */
export const MAX_PGP_PLAINTEXT = 256 * 1024 * 1024;

/**
 * Decrypt a password-encrypted Proton Pass export (data.pgp). openpgp is large, so it is loaded
 * only when needed. The file is untrusted: a compressed data packet can expand a few kilobytes
 * into gigabytes, and openpgp's default limit is Infinity, so decompression is capped.
 */
export const decryptPgp = (async (data: Uint8Array, passphrase: string, maxBytes = MAX_PGP_PLAINTEXT) => {
  const pgp = await import("openpgp");
  const config = { maxDecompressedMessageSize: maxBytes };
  const text = new TextDecoder().decode(data);
  const message = text.trimStart().startsWith("-----BEGIN PGP")
    ? await pgp.readMessage({ armoredMessage: text, config })
    : await pgp.readMessage({ binaryMessage: data, config });
  const { data: out } = await pgp.decrypt({ message, passwords: [passphrase], format: "utf8", config });
  return out as string;
}) satisfies DecryptPgp;
