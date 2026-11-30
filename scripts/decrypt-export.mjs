#!/usr/bin/env node
// Offline decryptor for PaoPass exports (docs/crypto-spec.md §6). No network, no PaoPass server,
// no dependency on the PaoPass code: it re-implements the published format with node:crypto, so
// an export stays readable if the server, its domain or this project disappear.
//
//   pnpm decrypt-export <file.ppx> [--out file.json | --out -] [--files dir]
//   node scripts/decrypt-export.mjs <file.ppx|file.json> ...
//
// The password is read from the terminal without echo, or from stdin when it is piped
// (first line). The JSON is written with mode 0600 to --out (default: next to the input, .json)
// and an existing file is never overwritten. --files extracts the attachment files into
// <dir>/<vault>/<item>/<name>; a file that more than one item claims (its attachment id appears in
// several items, as a hostile member of a shared vault can arrange) goes to
// <dir>/_ambiguous/<attachmentId>/<name> instead, and one no item claims to <dir>/_unlinked/.
// A plaintext .json export is accepted too (for --files).
//
// Needs Node >= 24.7 (crypto.argon2). On older Node it falls back to hash-wasm when the
// repository's dependencies are installed.
import * as nodeCrypto from "node:crypto";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MAGIC = "PPX1";
const HEADER = 32; // "PPX1" ‖ salt[16] ‖ u32be memKiB ‖ u32be t ‖ u32be p
const BOX_MIN = 1 + 12 + 16; // version ‖ nonce ‖ tag
const DOMAIN = "paopass/v1";

class UsageError extends Error {}

/** aad(purpose, ...fields) = "paopass/v1" ‖ lp(purpose) ‖ lp(f)…, lp(x) = u32be(len) ‖ utf8(x) (crypto-spec §2.1). */
export function aad(purpose, ...fields) {
  const lp = (s) => {
    const b = Buffer.from(s, "utf8");
    const n = Buffer.alloc(4);
    n.writeUInt32BE(b.length);
    return Buffer.concat([n, b]);
  };
  return Buffer.concat([Buffer.from(DOMAIN, "utf8"), lp(purpose), ...fields.map(lp)]);
}

/** Parses the PPX1 header, refusing parameters PaoPass would never write (hostile files). */
export function parseHeader(buf) {
  if (buf.length < HEADER + BOX_MIN || buf.subarray(0, 4).toString("latin1") !== MAGIC)
    throw new UsageError("not a PaoPass encrypted export (no PPX1 header)");
  const params = { memKiB: buf.readUInt32BE(20), t: buf.readUInt32BE(24), p: buf.readUInt32BE(28) };
  const { memKiB, t, p } = params;
  if (memKiB > 1 << 18 || t > 10 || p > 8 || t < 1 || p < 1 || memKiB < 8 * p) throw new UsageError("unsupported export parameters");
  return { salt: buf.subarray(4, 20), ...params, box: buf.subarray(HEADER) };
}

async function argon2id(password, salt, { memKiB, t, p }) {
  const message = Buffer.from(password.normalize("NFKC"), "utf8");
  if (typeof nodeCrypto.argon2 === "function") {
    return new Promise((ok, fail) =>
      nodeCrypto.argon2("argon2id", { message, nonce: salt, parallelism: p, tagLength: 32, memory: memKiB, passes: t }, (e, k) =>
        e ? fail(e) : ok(Buffer.from(k)),
      ),
    );
  }
  let hw;
  try {
    const req = createRequire(new URL("../packages/core/package.json", import.meta.url));
    hw = req("hash-wasm");
  } catch {
    throw new UsageError("this Node has no crypto.argon2: use Node >= 24.7, or run `pnpm install` in the repository");
  }
  const out = await hw.argon2id({
    password: message,
    salt,
    memorySize: memKiB,
    iterations: t,
    parallelism: p,
    hashLength: 32,
    outputType: "binary",
  });
  return Buffer.from(out);
}

/** PPX1 → the export JSON object. Throws on a wrong password or a modified file (one message for both). */
export async function decryptPpx(buf, password) {
  const h = parseHeader(buf);
  const key = await argon2id(password, h.salt, h);
  const { box } = h;
  if (box[0] !== 0x01) throw new UsageError("unknown encryption version");
  const d = nodeCrypto.createDecipheriv("aes-256-gcm", key, box.subarray(1, 13), { authTagLength: 16 });
  d.setAAD(aad("export"));
  d.setAuthTag(box.subarray(box.length - 16));
  let pt;
  try {
    pt = Buffer.concat([d.update(box.subarray(13, box.length - 16)), d.final()]);
  } catch {
    throw new UsageError("could not decrypt: wrong password, or the file was modified");
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(pt));
}

const safe = (s, fallback) => {
  const clean = String(s ?? "")
    // eslint-disable-next-line no-control-regex -- strip control characters from file names
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, "_")
    .replace(/^[.\s]+/, "")
    .trim()
    .slice(0, 120);
  return clean || fallback;
};

/**
 * Writes every `files[]` entry under dir/<vault>/<item>/<name>, or dir/_ambiguous/<id>/<name> when
 * more than one item claims it (no item is guessed). Returns the paths written and how many files
 * were ambiguous.
 */
export function extractFiles(data, dir) {
  const claims = new Map(); // attachment id → the items that reference it
  for (const v of data.vaults ?? [])
    for (const it of v.items ?? [])
      for (const a of it.attachments ?? []) {
        if (!claims.has(a?.id)) claims.set(a?.id, new Map());
        claims.get(a?.id).set(it, { vault: v.name, item: it.title });
      }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (readdirSync(dir).length) throw new UsageError(`${dir} is not empty`);
  const written = [];
  let ambiguous = 0;
  for (const f of data.files ?? []) {
    const by = [...(claims.get(f.attachmentId)?.values() ?? [])];
    if (by.length > 1) ambiguous++;
    const o = by.length === 1 ? by[0] : { vault: by.length ? "_ambiguous" : "_unlinked", item: String(f.attachmentId) };
    const folder = join(dir, safe(o.vault, "vault"), safe(o.item, "item"));
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const name = safe(f.name, "file");
    const bytes = Buffer.from(String(f.data), "base64");
    if (typeof f.size === "number" && bytes.length !== f.size) throw new UsageError(`"${f.name}" is damaged (size mismatch)`);
    // Exclusive create, renaming on a clash: never overwrites, with no exists-then-write window.
    for (let i = 1; ; i++) {
      const path = join(folder, i === 1 ? name : `${i} ${name}`);
      try {
        writeFileSync(path, bytes, { mode: 0o600, flag: "wx" });
        written.push(path);
        break;
      } catch (e) {
        if (e?.code !== "EEXIST") throw e;
      }
    }
  }
  return { written, ambiguous };
}

async function readPassword(prompt) {
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    const chunks = [];
    for await (const c of stdin) chunks.push(c);
    return Buffer.concat(chunks).toString("utf8").split(/\r?\n/)[0];
  }
  process.stderr.write(prompt);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");
  return new Promise((ok, fail) => {
    let pw = "";
    const onData = (s) => {
      for (const ch of s) {
        if (ch === "\r" || ch === "\n" || ch === "\u0004") {
          done();
          return ok(pw);
        }
        if (ch === "\u0003") {
          done();
          return fail(new UsageError("cancelled"));
        }
        if (ch === "\u007f" || ch === "\b") pw = pw.slice(0, -1);
        else pw += ch;
      }
    };
    const done = () => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      process.stderr.write("\n");
    };
    stdin.on("data", onData);
  });
}

function parseArgs(argv) {
  const a = { input: undefined, out: undefined, files: undefined };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === "--out" || x === "--files") {
      if (!argv[i + 1]) throw new UsageError(`${x} needs a value`);
      a[x.slice(2)] = argv[++i];
    } else if (x === "-h" || x === "--help") a.help = true;
    else if (x.startsWith("-") && x !== "-") throw new UsageError(`unknown option ${x}`);
    else if (!a.input) a.input = x;
    else throw new UsageError("only one input file");
  }
  return a;
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  if (a.help || !a.input) {
    process.stderr.write("usage: pnpm decrypt-export <file.ppx> [--out file.json | --out -] [--files dir]\n");
    process.exit(a.help ? 0 : 2);
  }
  // pnpm runs root scripts from the repository root: resolve relative paths against the caller's directory.
  const cwd = process.env.INIT_CWD ?? process.cwd();
  const input = resolve(cwd, a.input);
  const buf = readFileSync(input);
  let data;
  if (buf.subarray(0, 4).toString("latin1") === MAGIC) data = await decryptPpx(buf, await readPassword("Export password: "));
  else data = JSON.parse(buf.toString("utf8"));
  if (data?.format !== "paopass-export") throw new UsageError("not a PaoPass export");

  const json = JSON.stringify(data, null, 2) + "\n";
  const isPpx = buf.subarray(0, 4).toString("latin1") === MAGIC;
  if (a.out === "-") process.stdout.write(json);
  else if (a.out || isPpx) {
    const out = a.out ? resolve(cwd, a.out) : join(dirname(input), basename(input).replace(/\.ppx$/i, "") + ".json");
    try {
      writeFileSync(out, json, { mode: 0o600, flag: "wx" });
    } catch (e) {
      if (e.code === "EEXIST") throw new UsageError(`${out} already exists; not overwriting it`);
      throw e;
    }
    process.stderr.write(`wrote ${out} (plain text: delete it when you're done)\n`);
  }
  if (a.files) {
    const { written, ambiguous } = extractFiles(data, resolve(cwd, a.files));
    process.stderr.write(`extracted ${written.length} attachment file(s) to ${resolve(cwd, a.files)}\n`);
    if (ambiguous)
      process.stderr.write(
        `${ambiguous} file(s) are claimed by more than one item, so no item folder was chosen for them: they are in ${join(resolve(cwd, a.files), "_ambiguous")}/<attachmentId>/ (check which item each belongs to)\n`,
      );
  } else if (data.files?.length)
    process.stderr.write(`the export holds ${data.files.length} attachment file(s); add --files <dir> to extract them\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    process.stderr.write(`decrypt-export: ${e instanceof UsageError ? e.message : e.stack}\n`);
    process.exit(1);
  });
}
