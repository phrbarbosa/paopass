# Secure development lifecycle

How PaoPass is designed, written, checked, built and released. Every rule below is enforced by a
file in this repository unless it says otherwise.

## 1. Requirements and threat modelling

- The attacker model is written down before features: [threat-model.md](../threat-model.md)
  assumes a malicious server, hostile web pages, network attackers and other instance members, and
  lists what is out of scope (compromised endpoint, malicious extensions with full page access).
- Every change that alters bytes on the wire or at rest updates [crypto-spec.md](../crypto-spec.md)
  and bumps the relevant version byte or label (rule stated at the top of the spec).
- Security requirements are tracked against [ASVS 5.0](asvs.md) and [OWASP Top 10:2025](owasp-top10-2025.md);
  residual risks go to the [risk register](risk-register.md).

## 2. Design review

- New flows get an adversarial review that tries to break them from the server's and a hostile
  page's point of view; findings become regression tests. Reviews so far are internal (recorded in
  the threat model's review log); they are **not** a substitute for an external audit, which has not
  happened yet.
- Malicious-server behaviour is tested directly: `apps/server/test/malicious-server.test.ts`
  replaces server responses with forged keys, relabelled vaults and rolled-back state and checks
  that clients refuse them.

## 3. Coding rules

### Custom Semgrep rules (`security/semgrep/paopass.yml`)

Each rule has self-tests in `security/semgrep/paopass.ts`; the `semgrep` step fails if they don't
pass.

| Rule                              | Severity | Rationale                                                                                                 |
| --------------------------------- | -------- | --------------------------------------------------------------------------------------------------------- |
| `paopass.no-html-sinks`           | ERROR    | `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `DOMParser` are DOM XSS sinks.          |
| `paopass.no-svelte-at-html`       | ERROR    | `{@html}` bypasses Svelte's escaping.                                                                     |
| `paopass.no-math-random`          | ERROR    | Not a CSPRNG; keys, codes and ids must come from `crypto.getRandomValues`.                                |
| `paopass.d1-no-interpolated-sql`  | ERROR    | SQL must use bound parameters, never string building.                                                     |
| `paopass.no-console-log-server`   | WARNING  | `console.log` output lands in Workers logs; only non-sensitive `console.error`/`warn`.                    |
| `paopass.postmessage-wildcard`    | ERROR    | `postMessage(…, "*")` delivers to any origin (the extension's inline-menu token handoff depends on this). |
| `paopass.no-eval`                 | ERROR    | `eval`, `new Function`, string timers execute code; incompatible with the CSP anyway.                     |
| `paopass.no-external-fetch`       | ERROR    | Clients talk only to the instance and the HIBP range API, matching CSP `connect-src`.                     |
| `paopass.no-weak-hash`            | ERROR    | MD5/SHA-1 banned except the HIBP k-anonymity prefix.                                                      |
| `paopass.aes-gcm-needs-aad`       | ERROR    | Every AES-GCM ciphertext must be bound to its context (associated data), per the crypto spec.             |
| `paopass.no-plain-compare-secret` | WARNING  | `===` on tokens, hashes, MACs and codes leaks timing on the server; use `timingSafeEqual`.                |

WARNING-level rules don't block the pipeline (they are reported); ERROR-level rules do.

Registry packs run alongside: `p/owasp-top-ten`, `p/typescript`, `p/javascript`, `p/secrets`,
`p/nodejsscan`, `p/supply-chain`.

### ESLint (`eslint.config.js`, step `lint`, `--max-warnings 0`)

- `eslint-plugin-security` (recommended set; `detect-object-injection` off because TypeScript checks
  index access) and `eslint-plugin-no-unsanitized` (Mozilla, DOM sinks).
- `svelte/no-at-html-tags`; `no-eval`, `no-new-func`, `@typescript-eslint/no-implied-eval`,
  `no-script-url`.
- `no-restricted-properties`: `Math.random`, `document.write`.
- `no-restricted-syntax`: `postMessage` with `"*"`.
- Server code: `no-console` except `error`/`warn`.
- Correctness rules that prevent security bugs in async code: `no-floating-promises`,
  `no-misused-promises`, `only-throw-error`, `eqeqeq`.

### Other conventions

- Every API body and path parameter goes through a strict valibot schema (`apps/server/src/lib/schema.ts`).
- Multi-statement writes are D1 batches with explicit preconditions (`batch_guard`, conditional
  updates); no read-modify-write across requests.
- Errors to clients are generic; details only on `http://localhost`.
- Extension messages are validated by per-type guards and classified by sender
  (`apps/extension/lib/messages.ts`, `lib/guard.ts`).

## 4. Git hooks (`lefthook.yml`, installed by `pnpm install`)

| Hook         | Runs                                                                                                        |
| ------------ | ----------------------------------------------------------------------------------------------------------- |
| `pre-commit` | gitleaks on staged changes (pinned image, project rules); config guard; ESLint and Prettier on staged files |
| `commit-msg` | Conventional Commits check (`scripts/ci/commit-msg.mjs`)                                                    |
| `pre-push`   | The `quick` pipeline                                                                                        |

Hooks can be skipped locally (`LEFTHOOK=0`); the same checks run in CI, so skipping only moves the
failure.

<a id="pipeline"></a>

## 5. Pipeline

`scripts/ci/run.mjs` runs locally (`pnpm run ci:quick`, `pnpm run ci:full`) and on GitHub Actions
(`.github/workflows/ci.yml`, on every push to `main` and every pull request). Results go to
`reports/summary.json`; `pnpm run report` renders them into [report.md](report.md).

Gate: a step fails on any critical/high finding, failing test, lint error or non-zero exit; medium
and low findings are warnings. A Docker step that can't run counts as a failure unless
`--allow-skip` is given.

| Step id      | Stage | Tool (pinned)                | What it catches                                                                                                                 | Fails on                                           |
| ------------ | ----- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `config`     | quick | `scripts/check-config.mjs`   | Instance data or remote bindings in `wrangler.jsonc`, tracked secret files, unpinned Actions/images, expired scanner exceptions | any problem                                        |
| `docs`       | quick | `scripts/check-docs.mjs`     | Broken relative links and #anchors in Markdown, backticked repo paths git doesn't track, unknown `pnpm run` scripts             | any problem                                        |
| `format`     | quick | Prettier                     | Unformatted files                                                                                                               | any                                                |
| `lint`       | quick | ESLint + security plugins    | XSS sinks, eval, weak randomness, promise misuse                                                                                | any error or warning                               |
| `i18n`       | quick | `scripts/i18n-check.mjs`     | Untranslated UI strings                                                                                                         | any                                                |
| `typecheck`  | quick | TypeScript / svelte-check    | Type errors                                                                                                                     | any                                                |
| `unit`       | quick | Vitest (+ Workers pool)      | Unit, integration and security regression tests; crypto coverage thresholds (90 % lines/functions/statements, 80 % branches)    | any failing test or threshold                      |
| `gitleaks`   | quick | gitleaks (digest-pinned)     | Secrets in full history and working tree, incl. PaoPass Secret/Recovery keys, setup codes, instance secrets                     | any finding                                        |
| `trufflehog` | quick | TruffleHog (digest-pinned)   | 800+ secret detectors over history                                                                                              | any finding                                        |
| `osv`        | quick | OSV-Scanner (digest-pinned)  | Known vulnerabilities in the lockfile                                                                                           | CVSS ≥ 7                                           |
| `pnpm-audit` | quick | pnpm audit                   | npm advisories                                                                                                                  | critical/high                                      |
| `trivy`      | quick | Trivy (digest-pinned)        | Vulnerabilities, secrets, misconfigurations in the filesystem                                                                   | critical/high                                      |
| `semgrep`    | quick | Semgrep (digest-pinned)      | OWASP Top 10, TS/JS, secrets, nodejsscan, supply chain + 11 PaoPass rules; rule self-tests                                      | ERROR findings or failing self-tests               |
| `actionlint` | quick | actionlint (digest-pinned)   | Workflow syntax and expression errors                                                                                           | any issue                                          |
| `zizmor`     | quick | zizmor (digest-pinned)       | Actions injection, excessive permissions, unpinned uses, credential persistence                                                 | critical/high                                      |
| `build`      | full  | Vite / WXT                   | Production build of web vault and extensions (Chrome, Firefox)                                                                  | build error                                        |
| `brand`      | full  | Vite                         | White-label build with a sample brand: validation, sanitised SVGs, manifest, attribution kept                                   | any check                                          |
| `repro`      | full  | `scripts/repro.mjs`          | Non-reproducible output: two clean builds must be byte-identical                                                                | any differing file                                 |
| `sbom`       | full  | Syft + Grype (digest-pinned) | SBOM (CycloneDX + SPDX) and vulnerabilities in it                                                                               | critical/high                                      |
| `licenses`   | full  | pnpm licenses                | Production dependency licenses incompatible with AGPL-3.0                                                                       | any                                                |
| `web-ext`    | full  | Mozilla web-ext lint         | Firefox add-on policy and manifest problems                                                                                     | errors                                             |
| `e2e`        | full  | Playwright + axe-core        | End-to-end web-vault journeys; WCAG 2.2 AA on every screen                                                                      | failing scenario or critical/serious axe violation |
| `e2e-ext`    | full  | Playwright                   | Extension autofill policy, hidden-field and clickjacking defences, clipboard clearing                                           | failing scenario                                   |
| `zap`        | full  | OWASP ZAP (digest-pinned)    | DAST: baseline scan of the web vault, API scan of every route (generated OpenAPI)                                               | high-risk alerts not in `.zap/rules.tsv`           |
| `mutation`   | full  | StrykerJS                    | Weak tests in the crypto core (mutants that survive)                                                                            | mutation score below 70 %                          |

GitHub-only workflows: `codeql.yml` (JavaScript/TypeScript and Actions, `security-extended`, on
push, PR and weekly), `dependency-review.yml` (PRs: fails on moderate+ advisories or SSPL/BUSL/
Elastic licenses), `scorecard.yml` (OpenSSF Scorecard once the repository is public). All workflows
start from `permissions: {}` and grant per job; checkout never persists credentials.

## 6. Pinned tools

- Scanner containers are pinned by `sha256` digest in `scripts/ci/tools.json`, refreshed with
  `node scripts/ci/pin-tools.mjs`; versions are taken at least 7 days after release. The config
  guard fails if any entry lacks a digest. The pre-commit gitleaks hook uses the same digest.
- GitHub Actions are pinned by full commit SHA with the version in a comment; the config guard
  rejects tags.
- JavaScript tools (ESLint, Prettier, Vitest, Playwright, Stryker, Wrangler) are pinned by
  `pnpm-lock.yaml` and installed with `--frozen-lockfile`.

## 7. Reproducible builds

`pnpm run repro` (`scripts/repro.mjs`) builds the web vault and both extension targets twice from
clean output directories with `SOURCE_DATE_EPOCH` set to the commit time, `TZ=UTC` and `LC_ALL=C`,
and compares the SHA-256 of every file; any difference fails, and the hashes are written to
`reports/repro/hashes.json`. The web vault also publishes `/build-info.json` with the commit and
the SHA-256 of each bundled asset (`apps/web/vite/build-info.ts`), so a served instance can be
compared with a release or your own build: `pnpm run verify-served <origin> <build dir>`
([incident-response.md](incident-response.md#bad-or-malicious-deployment)). `build-info.json`
lists every file of the build except itself, `index.html` and the `public/` files (e.g. `sw.js`)
included.

A custom brand changes the output; verify a branded instance against your own reproducible build
of the same commit and brand directory.

The extension an instance hands out (`pnpm run provision-extension`) is built with that instance
baked in, and the Chrome/Edge zip is written reproducibly (sorted, uncompressed, fixed timestamp):
`PAOPASS_SERVER=<origin> PAOPASS_EXT_VERSION=<version> pnpm run repro` on the same commit prints
the SHA-256 the instance's `/extension` page must show. The instance's packages are kept out of
`build-info.json`, repro's web build and release tarballs (`apps/web/vite/ext.ts`).

### Extension signing

Firefox packages are signed by Mozilla as unlisted add-ons, on the operator's computer, with the
operator's addons.mozilla.org API key (`apps/extension/scripts/lib/amo.mjs`): the key is read from
a file only its owner can read and reaches web-ext through its environment only; builds never see
it, and neither does the server, which only hosts the signed files. The add-on ID and build counter
are gitignored operator state ([key management](key-management.md#extension-signing-operators-computer-never-the-instance)).
Signing and builds are mocked in the tests (`scripts/lib/{amo,provision}.test.mjs`); nothing in CI
talks to addons.mozilla.org.

## 8. Releases and provenance

`.github/workflows/release.yml`, on a `v*` tag:

1. Clean install (`--frozen-lockfile`) with the package-manager cache disabled (no cache poisoning
   into release builds).
2. `pnpm run ci:full`: the whole security pipeline must pass.
3. `pnpm run check-report`: the committed security report and README badges come from a clean run
   of this code, with only documentation changed since.
4. `pnpm run repro` (the release is built twice and must match).
5. `scripts/release/package.mjs`: deterministic web-vault tarball (sorted, fixed mtime/owner),
   extension zips for Chrome and Firefox, CycloneDX SBOM (Syft, pinned), `SHA256SUMS`, release notes.
6. `actions/attest-build-provenance`: SLSA build provenance for every artifact, signed through
   Sigstore with the workflow's OIDC identity (verify with `gh attestation verify <file> --repo
phrbarbosa/paopass`). This is GitHub-hosted provenance in the style of SLSA Build Level 2; we do
   not claim Level 3.
7. `gh release create --verify-tag` publishes the artifacts.

A tag that fails any step produces no release. Order for a release: clean tree →
`pnpm run ci:full` → `pnpm run report` → commit the report → tag.

### Before making the repository public

Making the repository public can't be undone (forks and caches stay), so these come first, in
order:

1. Enable **private vulnerability reporting** (Settings → Security): SECURITY.md's only channel
   depends on it.
2. `pnpm run ci:full`, `pnpm run report`, commit, then `pnpm run check-report` must pass.
3. Enable secret scanning with push protection and Dependabot alerts.
4. Decide what the commit history shows (author e-mails are public once the repository is).

**Gaps**: extension packages are not in the browser stores, by
design (each instance hands out its own: Firefox signed by Mozilla as unlisted, Chrome/Edge loaded
unpacked); there is no in-browser verification
of the web-vault bundle (Settings → About links the build's file hashes; `pnpm run verify-served`
compares them from outside).

<a id="branch-protection"></a>

## 9. Branch protection

Configured on `main` (GitHub settings, not enforceable from inside the repository):

- **In force:** pull requests required for everyone without admin rights, with the `CI` full
  pipeline and both `CodeQL` analyses as required checks; linear history; no force pushes; no
  deletion; open review conversations block the merge. Dependabot PRs go through this path.
- **Not yet:** the single maintainer is an admin and can still push to `main` directly (no second
  person exists to approve a PR), so the required review count is 0. Once there is a second
  maintainer: require 1 approving review, include admins, and require the branch to be up to date.
- Signed commits: planned; the history so far is unsigned.
- Require review from a code owner for `packages/core/src/crypto/`, `apps/server/src/lib/`,
  `apps/extension/entrypoints/`, `.github/workflows/` and `pnpm-workspace.yaml` once there is more
  than one maintainer.
- Protect `v*` tags (only maintainers create them) and use a `release` environment with required
  reviewers for `release.yml`.
- Private vulnerability reporting, secret scanning with push protection, and Dependabot alerts
  are enabled; update PRs come from `.github/dependabot.yml`.
- Maintainer accounts: hardware-key 2FA; no long-lived personal access tokens with `repo` scope.

## 10. Operations hand-off

Deployment and operations are the operator's: [self-host.md](../self-host.md),
[backup-restore.md](backup-restore.md), [incident-response.md](incident-response.md),
[key-management.md](key-management.md). The Worker enforces part of this at runtime: it refuses to
serve the API on a non-https public origin or without strong secrets.
