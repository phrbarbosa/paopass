#!/usr/bin/env node
// Pre-commit secret scan of exactly what is staged (the index), not the working tree.
//
// `gitleaks git --staged` inside a container needs the repository's .git directory; in a git
// worktree `.git` is a file pointing outside the mount, and gitleaks then logs an error, scans
// nothing and still exits 0. Instead, copy the staged blobs into a temporary directory and run
// `gitleaks dir` on it — works the same in clones and worktrees, and fails closed.
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const tools = JSON.parse(readFileSync(new URL("./tools.json", import.meta.url), "utf8"));
const entry = tools.gitleaks ?? tools.tools?.gitleaks;
// Pinned by digest, like every scanner in the pipeline.
const image = `${entry.image}@${entry.digest}`;
if (!/^sha256:[0-9a-f]{64}$/.test(entry.digest ?? "")) throw new Error("gitleaks image digest missing in scripts/ci/tools.json");

const z = execFileSync("git", ["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"], { encoding: "utf8" });
const files = z.split("\0").filter(Boolean);
if (!files.length) process.exit(0);

const dir = mkdtempSync(join(tmpdir(), "paopass-staged-"));
chmodSync(dir, 0o700);
try {
  for (const f of files) {
    const out = join(dir, "src", f);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, execFileSync("git", ["show", `:${f}`], { maxBuffer: 256 * 1024 * 1024 }), { mode: 0o600 });
  }
  writeFileSync(join(dir, "gitleaks.toml"), readFileSync(".gitleaks.toml"));
  chmodSync(join(dir, "src"), 0o755);
  const r = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "--network",
      "none",
      "-v",
      `${dir}:/scan:ro`,
      image,
      "dir",
      "--no-banner",
      "--redact",
      "--exit-code",
      "1",
      "-c",
      "/scan/gitleaks.toml",
      "/scan/src",
    ],
    { stdio: "inherit" },
  );
  if (r.status !== 0) {
    console.error(r.status === 1 ? "gitleaks: secrets found in staged changes" : `gitleaks did not run (status ${r.status ?? r.error})`);
    process.exit(1);
  }
  console.log(`gitleaks: ${files.length} staged file(s), no leaks`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
