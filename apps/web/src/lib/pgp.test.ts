import { describe, expect, it } from "vitest";
import * as pgp from "openpgp";
import { MAX_PGP_PLAINTEXT, decryptPgp } from "./pgp.ts";

/** A password-encrypted, zlib-compressed message, like a hostile "data.pgp". */
async function compressed(text: string, password: string, armored: boolean): Promise<Uint8Array> {
  const message = await pgp.createMessage({ text });
  const config = { preferredCompressionAlgorithm: pgp.enums.compression.zlib };
  if (armored) return new TextEncoder().encode(await pgp.encrypt({ message, passwords: [password], config, format: "armored" }));
  return pgp.encrypt({ message, passwords: [password], config, format: "binary" });
}

describe("decryptPgp (Proton data.pgp)", () => {
  it("decrypts armored and binary exports", async () => {
    for (const armored of [true, false]) {
      const m = await compressed('{"vaults":{}}', "export passphrase", armored);
      expect(await decryptPgp(m, "export passphrase")).toBe('{"vaults":{}}');
      await expect(decryptPgp(m, "wrong")).rejects.toThrow();
    }
  });

  it("caps decompression: a few KB can't expand into gigabytes", async () => {
    expect(MAX_PGP_PLAINTEXT).toBeLessThanOrEqual(256 * 1024 * 1024);
    // 4 MB of one character compresses to a few KB; the cap is lowered so the test stays small.
    const bomb = await compressed("a".repeat(4 * 1024 * 1024), "pw", false);
    expect(bomb.length).toBeLessThan(64 * 1024);
    await expect(decryptPgp(bomb, "pw", 1024 * 1024)).rejects.toThrow(/decompressed message size/i);
    expect((await decryptPgp(bomb, "pw", 8 * 1024 * 1024)).length).toBe(4 * 1024 * 1024);
  });
});
