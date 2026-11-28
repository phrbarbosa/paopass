#!/usr/bin/env node
// Re-resolve the digest of every tool tag in tools.json (after you bump a version).
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const file = new URL("./tools.json", import.meta.url);
const tools = JSON.parse(readFileSync(file, "utf8"));
for (const [name, t] of Object.entries(tools)) {
  if (name.startsWith("$")) continue;
  const ref = `${t.image}:${t.version}`;
  execFileSync("docker", ["pull", "-q", ref], { stdio: "ignore" });
  const repoDigest = execFileSync("docker", ["inspect", "--format", "{{index .RepoDigests 0}}", ref], { encoding: "utf8" }).trim();
  t.digest = repoDigest.split("@")[1];
  console.log(`${name.padEnd(12)} ${ref} ${t.digest}`);
}
writeFileSync(file, JSON.stringify(tools, null, 2) + "\n");
