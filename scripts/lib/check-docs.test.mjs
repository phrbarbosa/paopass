import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { anchorsOf, checkDocs, codeSpans, links, pathCandidate, pnpmScripts, slugger } from "../check-docs.mjs";

describe("GitHub heading slugs", () => {
  it("follows github-slugger: lowercase, punctuation dropped, each space a hyphen, duplicates numbered", () => {
    const slug = slugger();
    assert.equal(slug("5. Pipeline"), "5-pipeline");
    assert.equal(
      slug("9. Branch protection (to configure once the repository is public)"),
      "9-branch-protection-to-configure-once-the-repository-is-public",
    );
    assert.equal(slug("4. Git hooks (`lefthook.yml`, installed by `pnpm install`)"), "4-git-hooks-lefthookyml-installed-by-pnpm-install");
    assert.equal(slug("Rate-limit the auth endpoints — at the edge"), "rate-limit-the-auth-endpoints--at-the-edge");
    assert.equal(slug("TOKEN_KEY rotation"), "token_key-rotation");
    assert.equal(slug("Configuração [inicial](x.md)"), "configuração-inicial");
    assert.equal(slug("5. Pipeline"), "5-pipeline-1");
    assert.equal(slug("5. Pipeline"), "5-pipeline-2");
  });
  it("collects headings outside code blocks plus HTML anchors", () => {
    const md = '# Title\n\n```sh\n# not a heading\n```\n\n## Same\n## Same\n<a id="custom"></a>\nSetext\n------\n';
    assert.deepEqual([...anchorsOf(md)].sort(), ["custom", "same", "same-1", "setext", "title"]);
  });
});

describe("extraction", () => {
  it("finds inline, image, nested-badge and reference links, not those in code", () => {
    const md = [
      "See [a](a.md#x) and ![img](img/p.png 'title').",
      "[![badge](https://img.shields.io/x)](docs/security/report.md)",
      "`[not](a-link.md)` and",
      "```",
      "[also not](b.md)",
      "```",
      "[ref]: ../c.md#y",
      "[^1]: a footnote",
    ].join("\n");
    assert.deepEqual(
      links(md).map((l) => [l.line, l.target]),
      [
        [1, "a.md#x"],
        [1, "img/p.png"],
        [2, "docs/security/report.md"],
        [2, "https://img.shields.io/x"],
        [7, "../c.md#y"],
      ],
    );
  });
  it("lists code spans with their line, outside fences", () => {
    assert.deepEqual(codeSpans("a `x/y.ts` b ``c `d` e``\n```\n`no`\n```"), [
      { line: 1, text: "x/y.ts" },
      { line: 1, text: "c `d` e" },
    ]);
  });
});

describe("pathCandidate", () => {
  it("keeps things that look like repo file paths", () => {
    assert.equal(pathCandidate("scripts/ci/run.mjs"), "scripts/ci/run.mjs");
    assert.equal(pathCandidate("./apps/server/wrangler.jsonc"), "apps/server/wrangler.jsonc");
    assert.equal(pathCandidate(".github/workflows/ci.yml"), ".github/workflows/ci.yml");
    assert.equal(pathCandidate("apps/server/src/maintenance.ts:162"), "apps/server/src/maintenance.ts");
  });
  it("skips placeholders, globs, URLs, hosts, absolute and home paths, package names, commands", () => {
    for (const s of [
      "apps/server/instance-secrets-<host>.json",
      "scripts/lib/*.test.mjs",
      "https://x.dev/a.js",
      "pass.example.com/api.json",
      "/etc/hosts.conf",
      "~/.amo-credentials",
      "@paopass/server",
      "node scripts/ci/run.mjs quick",
      "a/b",
      "file.md",
    ])
      assert.equal(pathCandidate(s), null, s);
  });
});

describe("pnpmScripts", () => {
  it("extracts the three documented forms", () => {
    assert.deepEqual(pnpmScripts("pnpm run backup --decrypt f"), [{ pkg: null, script: "backup" }]);
    assert.deepEqual(pnpmScripts("pnpm --filter @paopass/server run setup"), [{ pkg: "@paopass/server", script: "setup" }]);
    assert.deepEqual(pnpmScripts("pnpm --silent --filter @paopass/server run gen-secrets > x"), [
      { pkg: "@paopass/server", script: "gen-secrets" },
    ]);
    assert.deepEqual(pnpmScripts("pnpm --filter @paopass/extension build"), [{ pkg: "@paopass/extension", script: "build" }]);
    assert.deepEqual(pnpmScripts("pnpm -F @paopass/web test && pnpm run ci:full"), [
      { pkg: "@paopass/web", script: "test" },
      { pkg: null, script: "ci:full" },
    ]);
  });
  it("ignores pnpm's own commands and placeholders", () => {
    assert.deepEqual(pnpmScripts("pnpm --filter @paopass/extension exec wxt zip"), []);
    assert.deepEqual(pnpmScripts("pnpm install --frozen-lockfile"), []);
    assert.deepEqual(pnpmScripts("pnpm run <script>"), []);
    assert.deepEqual(pnpmScripts("pnpm --filter <pkg> run x"), []);
  });
});

describe("checkDocs", () => {
  const files = {
    "README.md": "[ok](docs/a.md#intro) [bad anchor](docs/a.md#nope) [gone](docs/missing.md) [self](#top)\n\n# Top\n",
    "docs/a.md": "# Intro\n\nRun `pnpm run build` and `pnpm run nope`, see `scripts/x.mjs` and `scripts/gone.mjs`.\n",
    "scripts/x.mjs": "",
    "apps/ext/lib/guard.ts": "",
    "docs/b.md": "`lib/guard.ts` is in a package, `reports/osv.json` is generated.\n",
    "package.json": JSON.stringify({ name: "root", scripts: { build: "x" } }),
  };
  it("reports every broken link, anchor, path and script with file:line", () => {
    const problems = checkDocs({ files: Object.keys(files), read: (f) => files[f], allowPaths: {} });
    assert.deepEqual(
      problems.map((p) => `${p.file}:${p.line} ${p.kind}`),
      ["README.md:1 anchor", "README.md:1 link", "docs/a.md:3 script", "docs/a.md:3 path", "docs/b.md:1 path"].sort((a, b) =>
        a.localeCompare(b),
      ),
    );
  });
  it("accepts allowlisted paths and prefixes, and the trailing part of a tracked path", () => {
    const problems = checkDocs({
      files: Object.keys(files),
      read: (f) => files[f],
      allowPaths: { "scripts/gone.mjs": "generated", "reports/": "pipeline output" },
    });
    assert.ok(!problems.some((p) => p.kind === "path"));
  });
});
