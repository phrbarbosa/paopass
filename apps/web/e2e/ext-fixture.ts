// Stand-in for what `pnpm run provision-extension` writes to apps/web/ext/: the e2e build
// (playwright.config.ts) publishes these at /ext/ through PAOPASS_EXT_DIR. The package bytes are
// placeholders; only how the instance serves them is under test.
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const XPI = "PK placeholder firefox package";
const ZIP = "PK placeholder chrome package";
const ID = "{2f1c7c3e-5c1e-4d0a-9e43-1b2c3d4e5f60}";

export const EXT_INDEX = {
  version: "0.2.0.3",
  commit: "0123456789abcdef0123456789abcdef01234567",
  dirty: false,
  builtAt: "2026-11-29T12:00:00.000Z",
  server: "https://pass.example.com",
  geckoId: ID,
  files: [
    { browser: "firefox", name: "paopass-0.2.0.3.xpi", sha256: sha(XPI), size: XPI.length, signed: true },
    { browser: "chrome", name: "paopass-0.2.0.3-chrome.zip", sha256: sha(ZIP), size: ZIP.length },
  ],
};

export const EXT_FILES: Record<string, string> = {
  "index.json": JSON.stringify(EXT_INDEX, null, 2),
  "firefox/updates.json": JSON.stringify({
    addons: {
      [ID]: {
        updates: [
          { version: "0.2.0.3", update_link: "https://pass.example.com/ext/paopass-0.2.0.3.xpi", update_hash: `sha256:${sha(XPI)}` },
        ],
      },
    },
  }),
  "paopass-0.2.0.3.xpi": XPI,
  "paopass-0.2.0.3-chrome.zip": ZIP,
};

export function writeExtFixture(): string {
  const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "paopass-e2e-ext-pkgs-"));
  // Something provision-extension never writes: the web build must not publish it.
  const junk = { "notes.html": "<script>alert(1)</script>" };
  for (const [p, body] of Object.entries({ ...EXT_FILES, ...junk })) {
    mkdirSync(join(dir, p, ".."), { recursive: true });
    writeFileSync(join(dir, p), body);
  }
  return dir;
}
