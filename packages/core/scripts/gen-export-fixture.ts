/**
 * Generates scripts/test/fixtures/export-v1-files.ppx ONCE: a PPX1 export (real Argon2id
 * parameters) with the additive `files` field, made by the PaoPass code. The offline decryptor
 * test (scripts/test/decrypt-export.test.mjs) decrypts this frozen file, so the published spec,
 * the independent decryptor and what PaoPass writes are checked against the same bytes.
 *
 *   node --experimental-transform-types packages/core/scripts/gen-export-fixture.ts
 *
 * Synthetic data only. Refuses to overwrite the fixture.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { b64 } from "../src/crypto/bytes.ts";
import { encryptExport, type ExportFile } from "../src/import/paopass.ts";

const OUT = new URL("../../../scripts/test/fixtures/export-v1-files.ppx", import.meta.url);
if (existsSync(OUT)) {
  console.error(`${OUT.pathname} exists; refusing to overwrite a frozen fixture.`);
  process.exit(1);
}
const AID1 = "6f9619ff-8b86-4011-b42d-00c04fc964ff";
const AID2 = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const pdf = Uint8Array.from({ length: 70_000 }, (_, i) => (i * 13 + 5) & 0xff);
const txt = new TextEncoder().encode("synthetic recovery codes\n1111-2222\n");
const att = (id: string, name: string, size: number, mime: string) => ({
  id,
  name,
  size,
  mime,
  key: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  chunks: 0,
});
const data: ExportFile = {
  format: "paopass-export",
  version: 1,
  exportedAt: 1_700_000_000_000,
  vaults: [
    {
      name: "Personal",
      items: [
        {
          type: "login",
          title: "Example login",
          username: "fixture-user",
          password: "fixture-password",
          urls: [{ url: "https://login.example" }],
          attachments: [att(AID1, "scan.pdf", pdf.length, "application/pdf")],
          createdAt: 1,
          updatedAt: 2,
        },
      ],
    },
    {
      name: "Família",
      items: [
        {
          type: "note",
          title: "Notes/with slash",
          note: "n",
          attachments: [att(AID2, "codes.txt", txt.length, "text/plain")],
          createdAt: 1,
          updatedAt: 2,
          trashed: true,
        },
      ],
    },
  ],
  files: [
    { attachmentId: AID1, name: "scan.pdf", mime: "application/pdf", size: pdf.length, data: b64(pdf) },
    { attachmentId: AID2, name: "codes.txt", mime: "text/plain", size: txt.length, data: b64(txt) },
  ],
};
mkdirSync(new URL(".", OUT), { recursive: true });
// NFKC: "ﬁ" (U+FB01) must be read as "fi" by every decryptor.
writeFileSync(OUT, await encryptExport(data, "ﬁxture export password"));
console.log(`wrote ${OUT.pathname}`);
