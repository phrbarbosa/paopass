#!/usr/bin/env node
// Conventional Commits check (https://www.conventionalcommits.org/). Used by lefthook commit-msg.
import { readFileSync } from "node:fs";

const msg = readFileSync(process.argv[2], "utf8").split("\n")[0];
const ok = /^(Merge |Revert )|^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|security|revert)(\([\w./, -]+\))?!?: .{3,}/.test(msg);
if (!ok) {
  console.error(
    `commit-msg: "${msg}"\n  expected "<type>(<scope>)?: <summary>", type one of feat|fix|docs|style|refactor|perf|test|build|ci|chore|security`,
  );
  process.exit(1);
}
