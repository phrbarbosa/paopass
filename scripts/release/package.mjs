#!/usr/bin/env node
// Package release artifacts into release/: web vault tarball, extension zips, SBOM, checksums
// and notes. Called by .github/workflows/release.yml after `pnpm run repro` (which leaves the
// builds in place); provenance is attested by the workflow (actions/attest-build-provenance).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("../..", import.meta.url).pathname;
const rel = join(root, "release");
const version = process.env.GITHUB_REF_NAME ?? JSON.parse(readFileSync(join(root, "apps/web/package.json"), "utf8")).version;
const epoch = execFileSync("git", ["log", "-1", "--format=%ct"], { cwd: root, encoding: "utf8" }).trim();
const sh = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, stdio: "inherit", env: { ...process.env, SOURCE_DATE_EPOCH: epoch } });

rmSync(rel, { recursive: true, force: true });
mkdirSync(rel);
// Deterministic tarball: sorted names, fixed mtime/owner.
sh("tar", [
  "--sort=name",
  `--mtime=@${epoch}`,
  "--owner=0",
  "--group=0",
  "--numeric-owner",
  // An instance's own extension packages (provision-extension) are never part of a release.
  "--exclude=./ext",
  "-czf",
  join(rel, `paopass-web-${version}.tar.gz`),
  "-C",
  join(root, "apps/web/dist"),
  ".",
]);
sh("pnpm", ["--filter", "@paopass/extension", "exec", "wxt", "zip"]);
sh("pnpm", ["--filter", "@paopass/extension", "exec", "wxt", "zip", "-b", "firefox", "--mv3"]);
for (const f of readdirSync(join(root, "apps/extension/.output")).filter((f) => f.endsWith(".zip")))
  sh("cp", [join(root, "apps/extension/.output", f), join(rel, f.replace(/^[^-]+-/, "paopass-extension-"))]);
try {
  const tools = JSON.parse(readFileSync(join(root, "scripts/ci/tools.json"), "utf8"));
  sh("docker", [
    "run",
    "--rm",
    "-v",
    `${root}:/repo:ro`,
    "-v",
    `${rel}:/out`,
    `${tools.syft.image}@${tools.syft.digest}`,
    "scan",
    "dir:/repo",
    "--exclude",
    "./**/node_modules/**",
    "-o",
    `cyclonedx-json=/out/paopass-${version}.cdx.json`,
  ]);
} catch {
  console.warn("SBOM skipped (docker unavailable)");
}
const sums = readdirSync(rel)
  .sort()
  .map(
    (f) =>
      `${createHash("sha256")
        .update(readFileSync(join(rel, f)))
        .digest("hex")}  ${f}`,
  );
writeFileSync(join(rel, "SHA256SUMS"), sums.join("\n") + "\n");
const prev = (() => {
  try {
    return execFileSync("git", ["describe", "--tags", "--abbrev=0", "HEAD^"], { cwd: root, encoding: "utf8" }).trim();
  } catch {
    return "";
  }
})();
const log = execFileSync("git", ["log", "--format=- %s", prev ? `${prev}..HEAD` : "HEAD"], { cwd: root, encoding: "utf8" });
writeFileSync(
  join(rel, "NOTES.md"),
  `## Changes\n\n${log}\n## Verify\n\n- \`sha256sum -c SHA256SUMS\`\n- \`gh attestation verify <file> --repo phrbarbosa/paopass\` (SLSA build provenance)\n- Rebuild from the tag with \`pnpm run repro\` and compare with \`build-info.json\` served by your instance.\n`,
);
console.log(`release/: ${readdirSync(rel).join(", ")}`);
