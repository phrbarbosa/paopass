#!/usr/bin/env node
// PaoPass local CI/CD pipeline — the same pipeline runs on GitHub Actions (.github/workflows/ci.yml).
//
//   pnpm run ci            # = quick
//   pnpm run ci:quick      # config, docs, format, lint, types, unit tests, secrets, SCA, SAST, Actions
//   pnpm run ci:full       # quick + build, SBOM, licenses, web-ext, e2e + axe, ZAP DAST, mutation
//   node scripts/ci/run.mjs full --only zap,semgrep     # subset
//   node scripts/ci/run.mjs full --skip mutation
//
// Every scanner runs in a container pinned by digest (scripts/ci/tools.json). Raw results land in
// reports/ (gitignored); reports/summary.json feeds scripts/ci/report.mjs, which writes
// docs/security/report.md and the README badges. Gate: any critical/high finding, failing test or
// lint error fails the run. Medium/low findings are reported as warnings.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
// The pipeline tests the PaoPass engine as shipped: an operator's own brand (branding/custom,
// gitignored) must not change what the tests, the reproducibility check or the report see.
process.env.PAOPASS_BRAND_DIR ??= join(root, "branding/default");
const out = join(root, "reports");
const logs = join(out, "logs");
const tools = JSON.parse(readFileSync(join(root, "scripts/ci/tools.json"), "utf8"));
const argv = process.argv.slice(2);
const mode = argv.find((a) => a === "quick" || a === "full") ?? "quick";
const listArg = (flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1].split(",") : null);
const only = listArg("--only");
const skip = listArg("--skip") ?? [];
const uid = `${process.getuid()}:${process.getgid()}`;
const ZAP_PORT = 8790;

mkdirSync(logs, { recursive: true });

// ---------------------------------------------------------------- helpers
const zero = () => ({ critical: 0, high: 0, medium: 0, low: 0, info: 0 });
const sevOf = (s) => {
  const v = String(s ?? "").toLowerCase();
  if (v.startsWith("crit")) return "critical";
  if (v === "high" || v === "error") return "high";
  if (v === "medium" || v === "moderate" || v === "warning") return "medium";
  if (v === "low") return "low";
  return "info";
};
// No score (NaN/0) fails closed: an unscored advisory blocks until it is reviewed.
const cvssSev = (score) => (!(score > 0) ? "high" : score >= 9 ? "critical" : score >= 7 ? "high" : score >= 4 ? "medium" : "low");

function sh(cmd, args, { id, cwd = root, env = {}, allowFail = true, input } = {}) {
  const r = spawnSync(cmd, args, { cwd, env: { ...process.env, ...env, FORCE_COLOR: "0" }, encoding: "utf8", maxBuffer: 1 << 28, input });
  const text = `$ ${cmd} ${args.join(" ")}\n${r.stdout ?? ""}\n${r.stderr ?? ""}\n[exit ${r.status}]\n`;
  if (id) writeFileSync(join(logs, `${id}.log`), text, { flag: "a" });
  if (r.error) throw r.error;
  if (!allowFail && r.status !== 0) throw new Error(`${cmd} exited ${r.status}`);
  // eslint-disable-next-line no-control-regex -- strip ANSI colour codes from tool output
  const strip = (x) => (x ?? "").replace(/\x1b\[[0-9;]*m/g, "");
  return { code: r.status ?? 1, stdout: strip(r.stdout), stderr: strip(r.stderr) };
}

const hasDocker = () => spawnSync("docker", ["info"], { stdio: "ignore" }).status === 0;
const ref = (name) => `${tools[name].image}@${tools[name].digest}`;

function docker(name, args, { id, mounts = [], user = uid, network, repoAt = "/repo", workdir = repoAt, env = {}, ro = true } = {}) {
  const a = ["run", "--rm", "-v", `${root}:${repoAt}${ro ? ":ro" : ""}`, "-v", `${out}:/out`, "-w", workdir];
  if (user) a.push("-u", user);
  if (network) a.push("--network", network);
  for (const m of mounts) a.push("-v", m);
  for (const [k, v] of Object.entries(env)) a.push("-e", `${k}=${v}`);
  return sh("docker", [...a, ref(name), ...args], { id });
}

const readJson = (p, fallback = null) => {
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return fallback;
  }
};

const parseJson = (s, fallback = null) => {
  try {
    return JSON.parse(s);
  } catch {
    return fallback;
  }
};

const result = (findings, extra = {}) => {
  const blocking = findings.critical + findings.high;
  const nonBlocking = findings.medium + findings.low;
  return { status: blocking ? "fail" : nonBlocking ? "warn" : "pass", findings, ...extra };
};
const exitResult = (r, extra = {}) => ({ status: r.code === 0 ? "pass" : "fail", findings: zero(), ...extra });

// ---------------------------------------------------------------- steps
/** @type {{id:string,title:string,category:string,tool:string,stage:"quick"|"full",docker?:boolean,run:()=>Promise<object>|object}[]} */
const steps = [
  {
    id: "config",
    title: "Repository configuration guard",
    category: "Configuration",
    tool: "check-config",
    stage: "quick",
    run: () => exitResult(sh("node", ["scripts/check-config.mjs"], { id: "config" })),
  },
  {
    id: "docs",
    title: "Docs guard: links, anchors, repo paths and pnpm scripts resolve",
    category: "Configuration",
    tool: "check-docs",
    stage: "quick",
    run: () => {
      const r = sh("node", ["scripts/check-docs.mjs"], { id: "docs" });
      return exitResult(r, { metric: r.stdout.match(/check-docs: (.*)/)?.[1] });
    },
  },
  {
    id: "format",
    title: "Formatting",
    category: "Code quality",
    tool: "Prettier",
    stage: "quick",
    run: () => exitResult(sh("npx", ["prettier", "--check", "."], { id: "format" })),
  },
  {
    id: "lint",
    title: "Lint + security lint (typescript-eslint, eslint-plugin-security, no-unsanitized, svelte)",
    category: "SAST",
    tool: "ESLint",
    stage: "quick",
    run: () => {
      // Type-aware rules need the Workers' generated types, which a fresh checkout doesn't have yet.
      for (const app of ["@paopass/server", "@paopass/challenge"]) sh("pnpm", ["--filter", app, "run", "types"], { id: "lint" });
      const r = sh("npx", ["eslint", ".", "--max-warnings", "0", "-f", "json", "-o", join(out, "eslint.json")], { id: "lint" });
      const f = zero();
      for (const file of readJson(join(out, "eslint.json"), [])) for (const m of file.messages) f[m.severity === 2 ? "high" : "medium"]++;
      return { ...result(f), status: r.code === 0 ? "pass" : "fail", metric: `${f.high} errors, ${f.medium} warnings` };
    },
  },
  {
    id: "i18n",
    title: "Every UI string translated (pt-BR / en)",
    category: "Code quality",
    tool: "i18n-check",
    stage: "quick",
    run: () => {
      const r = sh("node", ["scripts/i18n-check.mjs"], { id: "i18n" });
      return exitResult(r, {
        metric: r.stdout.match(/\((\d+) strings\)/)?.[1] ? `${r.stdout.match(/\((\d+) strings\)/)[1]} strings` : "missing translations",
      });
    },
  },
  {
    id: "typecheck",
    title: "Type check (tsc / tsgo / svelte-check)",
    category: "Code quality",
    tool: "TypeScript",
    stage: "quick",
    run: () => exitResult(sh("pnpm", ["-r", "typecheck"], { id: "typecheck" })),
  },
  {
    id: "unit",
    title: "Unit + Workers integration tests, crypto coverage thresholds",
    category: "Tests",
    tool: "Vitest",
    stage: "quick",
    run: () => {
      const core = sh("pnpm", ["--filter", "@paopass/core", "run", "coverage"], { id: "unit" });
      const server = sh("pnpm", ["--filter", "@paopass/server", "run", "test"], { id: "unit" });
      const ui = sh("pnpm", ["--filter", "@paopass/ui", "run", "test"], { id: "unit" });
      const web = sh("pnpm", ["--filter", "@paopass/web", "run", "test"], { id: "unit" });
      const ext = sh("pnpm", ["--filter", "@paopass/extension", "run", "test"], { id: "unit" });
      const challenge = sh("pnpm", ["--filter", "@paopass/challenge", "run", "test"], { id: "unit" });
      // Operator scripts (backup, docs guard, ...): node:test, which reports "ℹ pass <n>".
      const scripts = sh("pnpm", ["run", "test:scripts"], { id: "unit" });
      const count = (s) => Number(s.match(/Tests\s+(\d+) passed/)?.[1] ?? s.match(/^ℹ pass (\d+)$/m)?.[1] ?? 0);
      const cov = readJson(join(root, "packages/core/coverage/coverage-summary.json"));
      const crypto = Object.entries(cov ?? {}).filter(([k]) => k.includes("/src/crypto/"));
      const sum = (key) => {
        const t = crypto.reduce((a, [, v]) => [a[0] + v[key].covered, a[1] + v[key].total], [0, 0]);
        return t[1] ? (100 * t[0]) / t[1] : 0;
      };
      const tests = [core, server, ui, web, ext, challenge, scripts].reduce((n, r) => n + count(r.stdout), 0);
      return {
        status: [core, server, ui, web, ext, challenge, scripts].every((r) => r.code === 0) ? "pass" : "fail",
        findings: zero(),
        metric: `${tests} tests; crypto coverage ${sum("lines").toFixed(1)}% lines / ${sum("branches").toFixed(1)}% branches`,
        data: { tests, cryptoLines: sum("lines"), cryptoBranches: sum("branches"), coreLines: cov?.total?.lines?.pct },
      };
    },
  },
  {
    id: "gitleaks",
    title: "Secrets in git history and working tree",
    category: "Secrets",
    tool: "gitleaks",
    stage: "quick",
    docker: true,
    run: () => {
      const common = ["--no-banner", "--redact", "-c", "/repo/.gitleaks.toml", "-f", "json", "--exit-code", "0"];
      docker("gitleaks", ["git", ...common, "-r", "/out/gitleaks-history.json", "/repo"], { id: "gitleaks", ro: false });
      docker("gitleaks", ["git", "--pre-commit", ...common, "-r", "/out/gitleaks-worktree.json", "/repo"], { id: "gitleaks", ro: false });
      const n = readJson(join(out, "gitleaks-history.json"), []).length + readJson(join(out, "gitleaks-worktree.json"), []).length;
      const commits = sh("git", ["rev-list", "--count", "HEAD"]).stdout.trim();
      return result({ ...zero(), critical: n }, { metric: `${n} leaks in ${commits} commits + working tree` });
    },
  },
  {
    id: "trufflehog",
    title: "Secrets (800+ detectors, history)",
    category: "Secrets",
    tool: "TruffleHog",
    stage: "quick",
    docker: true,
    run: () => {
      const r = docker("trufflehog", ["git", "file:///repo", "--no-verification", "--no-update", "--json"], {
        id: "trufflehog",
        user: null,
      });
      const hits = r.stdout.split("\n").filter((l) => l.includes('"DetectorName"'));
      writeFileSync(join(out, "trufflehog.jsonl"), hits.join("\n"));
      return result({ ...zero(), critical: hits.length }, { metric: `${hits.length} secrets` });
    },
  },
  {
    id: "osv",
    title: "Known vulnerabilities in dependencies (OSV.dev: GHSA, NVD, npm)",
    category: "SCA",
    tool: "OSV-Scanner",
    stage: "quick",
    docker: true,
    run: () => {
      docker("osv-scanner", ["scan", "source", "-r", "--format", "json", "--output-file", "/out/osv.json", "/repo"], { id: "osv" });
      const d = readJson(join(out, "osv.json"), { results: [] });
      const f = zero();
      for (const r of d.results ?? [])
        for (const p of r.packages ?? []) {
          for (const g of p.groups ?? []) f[cvssSev(Number(g.max_severity))]++;
        }
      const scanned = readFileSync(join(logs, "osv.log"), "utf8").match(/found (\d+) packages/)?.[1];
      return result(f, { metric: `${f.critical + f.high + f.medium + f.low} vulns in ${scanned ?? "?"} packages` });
    },
  },
  {
    id: "pnpm-audit",
    title: "npm advisory database",
    category: "SCA",
    tool: "pnpm audit",
    stage: "quick",
    run: () => {
      const r = sh("pnpm", ["audit", "--json"], { id: "pnpm-audit" });
      writeFileSync(join(out, "pnpm-audit.json"), r.stdout);
      const v = readJson(join(out, "pnpm-audit.json"), {})?.metadata?.vulnerabilities ?? {};
      const f = { critical: v.critical ?? 0, high: v.high ?? 0, medium: v.moderate ?? 0, low: v.low ?? 0, info: v.info ?? 0 };
      return result(f, { metric: `${f.critical + f.high + f.medium + f.low} advisories` });
    },
  },
  {
    id: "trivy",
    title: "Vulnerabilities, secrets and misconfigurations (filesystem)",
    category: "SCA",
    tool: "Trivy",
    stage: "quick",
    docker: true,
    run: () => {
      docker(
        "trivy",
        [
          "fs",
          "--quiet",
          "--scanners",
          "vuln,secret,misconfig",
          "--skip-dirs",
          "**/node_modules",
          "--skip-dirs",
          "**/.wrangler",
          "--skip-dirs",
          "reports",
          "--skip-dirs",
          ".claude",
          "--ignorefile",
          "/repo/.trivyignore.yaml",
          "--format",
          "json",
          "--output",
          "/out/trivy.json",
          "/repo",
        ],
        { id: "trivy", user: null, mounts: ["paopass-ci-trivy:/root/.cache"] },
      );
      const d = readJson(join(out, "trivy.json"), { Results: [] });
      const f = zero();
      for (const r of d.Results ?? [])
        for (const x of [...(r.Vulnerabilities ?? []), ...(r.Secrets ?? []), ...(r.Misconfigurations ?? [])]) f[sevOf(x.Severity)]++;
      return result(f, { metric: `${f.critical + f.high + f.medium + f.low} findings` });
    },
  },
  {
    id: "semgrep",
    title: "SAST: OWASP Top 10, TypeScript/JS, secrets + 11 PaoPass invariant rules",
    category: "SAST",
    tool: "Semgrep",
    stage: "quick",
    docker: true,
    run: () => {
      const t = docker("semgrep", ["semgrep", "--test", "--metrics=off", "security/semgrep"], {
        id: "semgrep",
        user: null,
        repoAt: "/src",
      });
      const packs = ["p/owasp-top-ten", "p/typescript", "p/javascript", "p/secrets", "p/nodejsscan", "p/supply-chain", "security/semgrep"];
      docker(
        "semgrep",
        [
          "semgrep",
          "scan",
          ...packs.flatMap((p) => ["--config", p]),
          "--metrics=off",
          "--json",
          "-o",
          "/out/semgrep.json",
          "--sarif-output=/out/semgrep.sarif",
          "-q",
        ],
        { id: "semgrep", user: null, repoAt: "/src" },
      );
      const d = readJson(join(out, "semgrep.json"), { results: [], errors: [] });
      const f = zero();
      for (const x of d.results ?? []) f[sevOf(x.extra?.severity)]++;
      const rules = readFileSync(join(logs, "semgrep.log"), "utf8").match(/(\d+)\/\1: ✓ All tests passed/);
      return {
        ...result(f),
        ...(t.code !== 0 || !rules ? { status: "fail" } : {}),
        metric: `${d.results?.length ?? 0} findings (${packs.length - 1} rule packs + custom rules, rule self-tests ${rules ? "passed" : "FAILED"})`,
      };
    },
  },
  {
    id: "actionlint",
    title: "GitHub Actions workflow lint",
    category: "CI/CD",
    tool: "actionlint",
    stage: "quick",
    docker: true,
    run: () => {
      const r = docker("actionlint", ["-color=false"], { id: "actionlint" });
      const n = r.stdout.split("\n").filter((l) => /:\d+:\d+:/.test(l)).length;
      return result({ ...zero(), high: n }, { metric: `${n} issues` });
    },
  },
  {
    id: "zizmor",
    title: "GitHub Actions security audit (injection, permissions, pinning)",
    category: "CI/CD",
    tool: "zizmor",
    stage: "quick",
    docker: true,
    run: () => {
      const r = docker("zizmor", ["--offline", "--format", "json", "/repo/.github/workflows"], { id: "zizmor" });
      writeFileSync(join(out, "zizmor.json"), r.stdout);
      const f = zero();
      for (const x of readJson(join(out, "zizmor.json"), [])) f[sevOf(x.determinations?.severity)]++;
      return result(f, { metric: `${f.critical + f.high + f.medium + f.low} findings` });
    },
  },
  // ------------------------------------------------------------- full
  {
    id: "build",
    title: "Production build (web vault + extension Chrome/Firefox + challenge Worker bundle)",
    category: "Build",
    tool: "Vite / WXT",
    stage: "full",
    run: () => {
      const a = sh("pnpm", ["--filter", "@paopass/web", "run", "build"], { id: "build" });
      const b = sh("pnpm", ["--filter", "@paopass/extension", "run", "build"], { id: "build" });
      // The vault with bot protection on: the CSP gains exactly one frame-src (vite/challenge.ts).
      const c = sh("pnpm", ["--filter", "@paopass/web", "exec", "vite", "build", "--outDir", join(out, "web-challenge"), "--emptyOutDir"], {
        id: "build",
        env: { PAOPASS_CHALLENGE_ORIGIN: "https://verify.example.com" },
      });
      let csp = false;
      try {
        csp = readFileSync(join(out, "web-challenge/_headers"), "utf8").includes(
          "frame-src https://verify.example.com; frame-ancestors 'none'",
        );
      } catch {
        /* build failed */
      }
      // Bundle the challenge Worker without deploying (checks the Text rule for its page script).
      const d = sh(
        "pnpm",
        ["--filter", "@paopass/challenge", "exec", "wrangler", "deploy", "--dry-run", "--outdir", join(out, "challenge-build")],
        {
          id: "build",
        },
      );
      return { status: [a, b, c, d].every((r) => r.code === 0) && csp ? "pass" : "fail", findings: zero() };
    },
  },
  {
    id: "brand",
    title: "White-label build with a sample brand (validation, sanitized SVG, manifest, theme)",
    category: "Build",
    tool: "Vite",
    stage: "full",
    run: () => {
      const outDir = join(out, "brand-build");
      rmSync(outDir, { recursive: true, force: true });
      const r = sh("pnpm", ["--filter", "@paopass/web", "exec", "vite", "build", "--outDir", outDir, "--emptyOutDir"], {
        id: "brand",
        env: { PAOPASS_BRAND_DIR: join(root, "branding/example") },
      });
      const problems = [];
      const manifest = readJson(join(outDir, "manifest.webmanifest"), {});
      if (manifest.name !== "Cofre Exemplo") problems.push("manifest name");
      const html = existsSync(join(outDir, "index.html")) ? readFileSync(join(outDir, "index.html"), "utf8") : "";
      if (!html.includes("<title>Cofre Exemplo</title>")) problems.push("page title");
      const boot = existsSync(join(outDir, "theme-boot.js")) ? readFileSync(join(outDir, "theme-boot.js"), "utf8") : "";
      if (!boot.includes('"def":"brand"')) problems.push("default brand theme");
      const js = sh("grep", ["-rl", "Powered by PaoPass", join(outDir, "assets")]).stdout.trim();
      if (!js) problems.push("'Powered by PaoPass' attribution");
      writeFileSync(join(logs, "brand.log"), `\nchecks: ${problems.length ? problems.join(", ") + " FAILED" : "all passed"}\n`, {
        flag: "a",
      });
      return {
        status: r.code === 0 && !problems.length ? "pass" : "fail",
        findings: zero(),
        metric: problems.length ? `failed: ${problems.join(", ")}` : "name, title, theme, attribution ok",
      };
    },
  },
  {
    id: "repro",
    title: "Reproducible build (two clean builds must be byte-identical)",
    category: "Build",
    tool: "repro.mjs",
    stage: "full",
    run: () => {
      const r = sh("node", ["scripts/repro.mjs"], { id: "repro" });
      return exitResult(r, { metric: r.stdout.match(/(\d+) files identical/)?.[0] ?? "builds differ" });
    },
  },
  {
    id: "sbom",
    title: "SBOM (CycloneDX + SPDX) scanned for vulnerabilities",
    category: "SCA",
    tool: "Syft + Grype",
    stage: "full",
    docker: true,
    run: () => {
      docker(
        "syft",
        [
          "scan",
          "dir:/repo",
          "--exclude",
          "./**/node_modules/**",
          "--exclude",
          "./.claude/**",
          "--exclude",
          "./reports/**",
          "-o",
          "cyclonedx-json=/out/sbom.cdx.json",
          "-o",
          "spdx-json=/out/sbom.spdx.json",
        ],
        { id: "sbom" },
      );
      docker("grype", ["sbom:/out/sbom.cdx.json", "-o", "json", "--file", "/out/grype.json"], {
        id: "sbom",
        user: null,
        mounts: ["paopass-ci-grype:/root/.cache"],
      });
      const sbom = readJson(join(out, "sbom.cdx.json"), { components: [] });
      const f = zero();
      for (const m of readJson(join(out, "grype.json"), { matches: [] }).matches ?? []) f[sevOf(m.vulnerability?.severity)]++;
      return result(f, { metric: `${sbom.components?.length ?? 0} components, ${f.critical + f.high + f.medium + f.low} vulns` });
    },
  },
  {
    id: "licenses",
    title: "Dependency licenses compatible with AGPL-3.0",
    category: "Compliance",
    tool: "pnpm licenses",
    stage: "full",
    run: () => {
      const r = sh("pnpm", ["-r", "licenses", "list", "--prod", "--json"], { id: "licenses" });
      const d = parseJson(r.stdout, {});
      const allowed =
        /^(MIT|ISC|0BSD|BSD-2-Clause|BSD-3-Clause|Apache-2\.0|MPL-2\.0|CC0-1\.0|CC-BY-4\.0|Unlicense|BlueOak-1\.0\.0|Python-2\.0|LGPL-[23]\.\d(\+|-or-later|-only)?|AGPL-3\.0(-or-later|-only)?|GPL-3\.0(-or-later|-only)?|\(MIT OR .+\)|\(.+ OR MIT\)|\(.+ OR Apache-2\.0\))$/;
      const bad = [];
      let n = 0;
      for (const [license, pkgs] of Object.entries(d))
        for (const p of pkgs) {
          n++;
          if (!allowed.test(license)) bad.push(`${p.name}@${p.versions?.join(",") ?? p.version}: ${license}`);
        }
      writeFileSync(join(out, "licenses.json"), JSON.stringify({ total: n, disallowed: bad }, null, 2));
      return result({ ...zero(), high: bad.length }, { metric: `${n} production packages, ${bad.length} incompatible` });
    },
  },
  {
    id: "web-ext",
    title: "Mozilla add-ons linter (Firefox build)",
    category: "Extension",
    tool: "web-ext lint",
    stage: "full",
    run: () => {
      const r = sh(
        "npx",
        [
          "web-ext",
          "lint",
          "--source-dir",
          join(root, "apps/extension/.output/firefox-mv3"),
          "--output",
          "json",
          "--no-config-discovery",
          "--self-hosted",
        ],
        { id: "web-ext", cwd: join(root, "apps/extension") },
      );
      const j = parseJson(r.stdout.slice(Math.max(0, r.stdout.indexOf("{"))), {});
      writeFileSync(join(out, "web-ext.json"), JSON.stringify(j, null, 2));
      const f = { ...zero(), high: j.errors?.length ?? (r.code ? 1 : 0), medium: j.warnings?.length ?? 0, info: j.notices?.length ?? 0 };
      return result(f, { metric: `${f.high} errors, ${f.medium} warnings` });
    },
  },
  {
    id: "e2e",
    title: "End-to-end (web vault in Chrome) + WCAG 2.2 AA audit on every screen",
    category: "Tests",
    tool: "Playwright + axe-core",
    stage: "full",
    run: () => {
      rmSync(join(out, "axe"), { recursive: true, force: true });
      mkdirSync(join(out, "axe"), { recursive: true });
      const r = sh("pnpm", ["--filter", "@paopass/web", "run", "e2e"], { id: "e2e", env: { AXE_OUT: join(out, "axe") } });
      const passed = Number(r.stdout.match(/(\d+) passed/)?.[1] ?? 0);
      const f = zero();
      let pages = 0;
      for (const file of sh("ls", [join(out, "axe")])
        .stdout.split("\n")
        .filter(Boolean)) {
        pages++;
        for (const v of readJson(join(out, "axe", file), { violations: [] }).violations)
          f[{ critical: "critical", serious: "high", moderate: "medium", minor: "low" }[v.impact] ?? "info"]++;
      }
      return {
        ...result(f),
        ...(r.code !== 0 ? { status: "fail" } : {}),
        metric: `${passed} scenarios; ${pages} screens audited, ${f.critical + f.high + f.medium + f.low} WCAG violations`,
        data: { scenarios: passed, axePages: pages, axeViolations: f.critical + f.high + f.medium + f.low },
      };
    },
  },
  {
    id: "e2e-ext",
    title: "End-to-end (extension autofill in Chromium)",
    category: "Tests",
    tool: "Playwright",
    stage: "full",
    run: () => {
      const r = sh("pnpm", ["--filter", "@paopass/web", "exec", "playwright", "test", "-c", "playwright.ext.config.ts"], { id: "e2e-ext" });
      return exitResult(r, { metric: `${r.stdout.match(/(\d+) passed/)?.[1] ?? 0} scenarios` });
    },
  },
  {
    id: "e2e-turnstile",
    title: "End-to-end bot protection: real Turnstile widget (test keys) in vault, Send page and popup",
    category: "Tests",
    tool: "Playwright",
    stage: "full",
    // Needs internet access to challenges.cloudflare.com (and Playwright's Firefox): opt in.
    run: () => {
      if (process.env.PW_TURNSTILE !== "1") return { status: "skip", findings: zero(), metric: "set PW_TURNSTILE=1 to run" };
      const r = sh("pnpm", ["--filter", "@paopass/web", "exec", "playwright", "test", "-c", "playwright.turnstile.config.ts"], {
        id: "e2e-turnstile",
      });
      return exitResult(r, { metric: `${r.stdout.match(/(\d+) passed/)?.[1] ?? 0} scenarios` });
    },
  },
  {
    id: "zap",
    title: "DAST: OWASP ZAP baseline (web vault) + API scan (all API routes)",
    category: "DAST",
    tool: "OWASP ZAP",
    stage: "full",
    docker: true,
    run: async () => {
      const server = await startDevServer(ZAP_PORT);
      try {
        writeFileSync(join(out, "openapi.json"), sh("node", ["scripts/ci/openapi.mjs", `http://localhost:${ZAP_PORT}`]).stdout);
        const zap = (script, args) =>
          docker("zap", [script, ...args], {
            id: "zap",
            user: null,
            network: "host",
            mounts: [`${out}:/zap/wrk:rw`, `${join(root, ".zap")}:/zap/cfg:ro`],
            workdir: "/zap",
          });
        zap("zap-baseline.py", ["-t", `http://localhost:${ZAP_PORT}/`, "-c", "/zap/cfg/rules.tsv", "-J", "zap-baseline.json", "-I", "-j"]);
        zap("zap-api-scan.py", ["-t", "/zap/wrk/openapi.json", "-f", "openapi", "-c", "/zap/cfg/rules.tsv", "-J", "zap-api.json", "-I"]);
      } finally {
        server.kill("SIGTERM");
      }
      const f = zero();
      const ignored = new Set(
        readFileSync(join(root, ".zap/rules.tsv"), "utf8")
          .split("\n")
          .filter((l) => /\tIGNORE\b/.test(l))
          .map((l) => l.split("\t")[0]),
      );
      for (const file of ["zap-baseline.json", "zap-api.json"])
        for (const site of readJson(join(out, file), { site: [] }).site ?? [])
          for (const a of site.alerts ?? [])
            if (!ignored.has(String(a.pluginid))) f[["info", "low", "medium", "high"][Number(a.riskcode)] ?? "info"]++;
      return result(f, { metric: `${f.high} high, ${f.medium} medium, ${f.low} low alerts` });
    },
  },
  {
    id: "mutation",
    title: "Mutation testing of the crypto core (are the tests able to catch bugs?)",
    category: "Tests",
    tool: "StrykerJS",
    stage: "full",
    run: () => {
      const r = sh("pnpm", ["--filter", "@paopass/core", "run", "mutation"], { id: "mutation" });
      const d = readJson(join(out, "stryker.json"));
      let killed = 0;
      let total = 0;
      for (const file of Object.values(d?.files ?? {}))
        for (const m of file.mutants) {
          if (m.status === "Ignored" || m.status === "CompileError") continue;
          total++;
          if (m.status === "Killed" || m.status === "Timeout") killed++;
        }
      const score = total ? (100 * killed) / total : 0;
      return {
        status: r.code === 0 ? "pass" : "fail",
        findings: zero(),
        metric: `mutation score ${score.toFixed(1)}% (${killed}/${total} mutants killed)`,
        data: { score },
      };
    },
  },
];

// ---------------------------------------------------------------- dev server for DAST
async function startDevServer(port) {
  const persist = join(out, ".zap-state");
  rmSync(persist, { recursive: true, force: true });
  const server = join(root, "apps/server");
  sh("node", ["scripts/vendor-opaque.mjs"], { id: "zap", cwd: server });
  sh("npx", ["wrangler", "d1", "migrations", "apply", "paopass", "--local", "--persist-to", persist], { id: "zap", cwd: server });
  const p = spawn(
    "npx",
    [
      "wrangler",
      "dev",
      "--port",
      String(port),
      "--persist-to",
      persist,
      "--var",
      `INSTANCE_ORIGIN:http://localhost:${port}`,
      "--var",
      "BOOTSTRAP_TOKEN:zap-only",
    ],
    {
      cwd: server,
      stdio: ["ignore", openSync(join(logs, "zap-server.log"), "w"), openSync(join(logs, "zap-server.log"), "a")],
      detached: false,
    },
  );
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`http://localhost:${port}/api/v1/health`)).ok) return p;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  p.kill("SIGTERM");
  throw new Error("wrangler dev did not start");
}

/** Versions of the locally installed (lockfile-pinned) tools. */
function localVersion(id) {
  const pkg = {
    lint: "eslint",
    format: "prettier",
    typecheck: "typescript",
    unit: "vitest",
    e2e: "@playwright/test",
    "e2e-ext": "@playwright/test",
    "e2e-turnstile": "@playwright/test",
    "web-ext": "web-ext",
    mutation: "@stryker-mutator/core",
    build: "vite",
  }[id];
  if (!pkg) return id === "pnpm-audit" || id === "licenses" ? sh("pnpm", ["--version"]).stdout.trim() : undefined;
  for (const dir of ["", "packages/core", "apps/web", "apps/extension", "apps/server"]) {
    const v = readJson(join(root, dir, "node_modules", pkg, "package.json"))?.version;
    if (v) return v;
  }
  return undefined;
}

// ---------------------------------------------------------------- main
const selected = steps.filter((s) => (mode === "full" || s.stage === "quick") && (!only || only.includes(s.id)) && !skip.includes(s.id));
const docked = hasDocker();
const results = [];
const t0 = Date.now();
for (const s of selected) {
  rmSync(join(logs, `${s.id}.log`), { force: true });
  process.stdout.write(`▶ ${s.id.padEnd(11)} ${s.title}\n`);
  const started = Date.now();
  let r;
  if (s.docker && !docked) r = { status: "skip", findings: zero(), metric: "docker not available" };
  else
    try {
      r = await s.run();
    } catch (e) {
      r = { status: "fail", findings: zero(), metric: `error: ${e.message}` };
    }
  const ms = Date.now() - started;
  const img = s.docker ? ({ osv: "osv-scanner", sbom: "syft" }[s.id] ?? s.id) : null;
  const version = img ? tools[img].version + (s.id === "sbom" ? ` + grype ${tools.grype.version}` : "") : localVersion(s.id);
  results.push({ id: s.id, title: s.title, category: s.category, tool: s.tool, version, image: img ? ref(img) : undefined, ms, ...r });
  const icon = { pass: "✔", warn: "⚠", fail: "✖", skip: "○" }[r.status];
  process.stdout.write(
    `  ${icon} ${r.status.toUpperCase()} ${r.metric ?? ""} (${(ms / 1000).toFixed(1)}s)${r.status === "fail" ? `  → reports/logs/${s.id}.log` : ""}\n`,
  );
}

const git = (...a) => sh("git", a).stdout.trim();
const summary = {
  generatedAt: new Date().toISOString(),
  mode,
  partial: Boolean(only || skip.length),
  commit: git("rev-parse", "HEAD"),
  dirty: git("status", "--porcelain").length > 0,
  node: process.version,
  pnpm: sh("pnpm", ["--version"]).stdout.trim(),
  durationMs: Date.now() - t0,
  steps: results,
};
// Merge into an existing summary when running a subset, so the report keeps the other steps.
const prev = summary.partial ? readJson(join(out, "summary.json")) : null;
if (prev && prev.commit === summary.commit) {
  const ids = new Set(results.map((r) => r.id));
  summary.steps = [...prev.steps.filter((s) => !ids.has(s.id)), ...results];
  summary.mode = prev.mode;
}
writeFileSync(join(out, "summary.json"), JSON.stringify(summary, null, 2));

const failed = results.filter((r) => r.status === "fail" || (r.status === "skip" && !argv.includes("--allow-skip")));
console.log(
  `\n${results.length - failed.length}/${results.length} steps ok in ${((Date.now() - t0) / 1000).toFixed(0)}s → reports/summary.json`,
);
if (failed.length) {
  console.log(`failed: ${failed.map((f) => f.id).join(", ")}`);
  process.exit(1);
}
if (existsSync(join(root, "scripts/ci/report.mjs")) && argv.includes("--report"))
  sh("node", ["scripts/ci/report.mjs"], { allowFail: false });
