#!/usr/bin/env node
// Refuses to release when the committed security report doesn't describe this code:
//
//   pnpm run check-report
//
// The report and the README badges must come from one clean `pnpm run ci:full` run at a commit in
// this branch's history, and only documentation may have changed since.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { reportProblems } from "./lib/report-freshness.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const git = (...a) => execFileSync("git", a, { cwd: root, encoding: "utf8" });
const problems = reportProblems({
  report: readFileSync(join(root, "docs/security/report.md"), "utf8"),
  readme: readFileSync(join(root, "README.md"), "utf8"),
  isAncestor: (sha) => spawnSync("git", ["merge-base", "--is-ancestor", sha, "HEAD"], { cwd: root }).status === 0,
  // Against the working tree, so uncommitted changes count too.
  codeChangedSince: (sha) => git("diff", "--name-only", sha).split("\n").filter(Boolean),
});
for (const p of problems) console.log(p);
if (problems.length) process.exit(1);
console.log("check-report: ok");
