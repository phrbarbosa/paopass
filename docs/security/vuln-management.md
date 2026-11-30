# Vulnerability management

How PaoPass finds, rates, fixes and discloses vulnerabilities, in its own code and in its
dependencies. Reporting a vulnerability: [SECURITY.md](../../SECURITY.md).

## Sources

| Source                           | Where                                                                                             |
| -------------------------------- | ------------------------------------------------------------------------------------------------- |
| Private reports from researchers | GitHub Security Advisories (SECURITY.md)                                                          |
| Dependency advisories            | OSV-Scanner, `pnpm audit`, Trivy, Grype (on the SBOM): steps `osv`, `pnpm-audit`, `trivy`, `sbom` |
| Static analysis                  | Semgrep (6 rule packs + 11 PaoPass rules), ESLint security plugins, CodeQL (`security-extended`)  |
| Dynamic analysis                 | OWASP ZAP baseline + API scan (step `zap`)                                                        |
| Secrets                          | gitleaks (history + working tree, custom rules), TruffleHog                                       |
| CI/CD configuration              | actionlint, zizmor, the config guard                                                              |
| Internal reviews and tests       | Adversarial reviews (threat-model review log), malicious-server tests, mutation testing           |

## Severity and response targets

Severity follows CVSS v4 (or v3.1 when that is what an advisory provides), adjusted for
PaoPass's threat model: anything that lets the server, the network or another user read or
silently modify vault contents, or bypass authentication, is at least High.

| Severity | Examples in PaoPass terms                                                                                                      | Acknowledge     | Fix released              | Instance operators update |
| -------- | ------------------------------------------------------------------------------------------------------------------------------ | --------------- | ------------------------- | ------------------------- |
| Critical | Vault plaintext or keys readable by the server or a network attacker; authentication bypass; remote code execution in a client | 3 business days | **7 days**                | as soon as released       |
| High     | Account takeover with a precondition; key substitution by a malicious server; XSS in the vault; autofill into a foreign origin | 3 business days | **30 days**               | within 7 days             |
| Medium   | Metadata disclosure beyond the documented set; DoS of an instance; weakened rate limit                                         | 3 business days | **90 days**               | next routine update       |
| Low      | Hardening gaps without a demonstrated exploit                                                                                  | 3 business days | best effort, next release | —                         |

A dependency vulnerability is rated by its reachability in PaoPass, not only by the advisory
score: a High in a dev-only tool that never processes untrusted input may be handled as Medium,
recorded as an exception (below).

Targets are commitments of a volunteer project, not contractual SLAs. If a target will be missed,
the reporter is told why and when.

## How the pipeline gates

`scripts/ci/run.mjs` normalises every tool's output to critical/high/medium/low. A step **fails**
on any critical or high finding; medium and low are reported as warnings (status `warn`). The run
fails if any step fails or if a Docker-based scanner is skipped (unless `--allow-skip` is passed).
The same pipeline runs in the pre-push hook (`quick`), locally (`full`) and on GitHub Actions
(`full`, `.github/workflows/ci.yml`).

| Step                     | Blocking condition                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------ |
| `osv`                    | Any vulnerability group with CVSS ≥ 7.0                                                    |
| `pnpm-audit`             | Any critical or high advisory                                                              |
| `trivy`                  | Any critical/high vulnerability, secret or misconfiguration                                |
| `sbom`                   | Any critical/high Grype match on the SBOM                                                  |
| `semgrep`                | Any ERROR-severity finding, or a failing custom-rule self-test                             |
| `gitleaks`, `trufflehog` | Any finding (treated as critical)                                                          |
| `zizmor`, `actionlint`   | Critical/high zizmor findings; any actionlint issue                                        |
| `zap`                    | Any high-risk alert not in `.zap/rules.tsv`                                                |
| `licenses`               | Any production dependency with a license outside the allowlist                             |
| `lint`                   | Any ESLint error (warnings are not allowed either: `--max-warnings 0`)                     |
| GitHub dependency review | New dependency with a moderate-or-higher advisory, or SSPL/BUSL/Elastic license (PRs only) |

**Known weaknesses of the gate**

- OSV entries without a CVSS score are counted as **medium** (non-blocking)
  (`scripts/ci/run.mjs`, `cvssSev(Number(g.max_severity || 5))`). Unscored advisories must be
  reviewed by hand from `reports/osv.json`.
- `pnpm audit` "moderate" maps to medium and doesn't block locally, while GitHub dependency review
  blocks moderate on PRs.
- CodeQL and Scorecard results are reported in GitHub's Security tab; they don't fail the local
  pipeline.

## Exceptions

An exception is allowed only when a finding is not exploitable in PaoPass or no fix exists yet,
and must carry a reason and an expiry so it is re-reviewed.

| File                                       | Format                                                                               | Enforced by `scripts/check-config.mjs`                                                                            |
| ------------------------------------------ | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `osv-scanner.toml`                         | `[[IgnoredVulns]]` with `id`, `ignoreUntil = YYYY-MM-DD`, `reason`                   | Reason of at least 10 characters and an `ignoreUntil` not in the past                                             |
| `.trivyignore.yaml`                        | Entries with `id`, `statement`, `expired_at`                                         | Any `expired_at` in the past fails. **Gap**: an entry without `expired_at` or without `statement` is not rejected |
| `.zap/rules.tsv`                           | `<plugin id>\tIGNORE\|WARN\|FAIL\t<justification>`                                   | **Not checked**: no expiry, justification not enforced                                                            |
| `pnpm-workspace.yaml` `overrides`          | Forced versions of vulnerable transitive dependencies, with advisory ids in comments | Not checked; remove when parents ship fixes                                                                       |
| `pnpm-workspace.yaml` `trustPolicyExclude` | Reviewed exceptions to the provenance policy (`chokidar@4.0.3`)                      | Not checked; "re-review on every change"                                                                          |

The config guard runs in the pre-commit hook and as the first pipeline step, so an expired OSV or
Trivy exception fails every commit until it is renewed with a new reason or removed. Current
exceptions: none in `osv-scanner.toml` and `.trivyignore.yaml`; three ZAP rules ignored, each
with a justification in `.zap/rules.tsv`.

## Dependency policy

- **Release-age delay**: `minimumReleaseAge: 10080` (7 days). Hijacked releases are usually
  detected and pulled within that window. Urgent security fixes younger than 7 days are installed
  by temporarily excluding that one package, with a commit explaining why.
- **Provenance**: `trustPolicy: no-downgrade` refuses a version published with a weaker trust
  level than earlier versions (e.g. lost npm provenance). One reviewed exclusion.
- **No exotic sources**: `blockExoticSubdeps: true` (no git or tarball transitive dependencies).
- **Install scripts**: `strictDepBuilds: true` with `allowBuilds` limited to `esbuild`, `workerd`
  and `lefthook`.
- **Lockfile**: CI and releases use `pnpm install --frozen-lockfile`.
- **Few runtime dependencies** in the crypto core: `@noble/curves`, `@noble/hashes`,
  `@noble/post-quantum`, `@serenity-kit/opaque`, `hash-wasm`, `fflate`, `tldts`
  (`packages/core/package.json`).
- **Tools**: scanners run from container images pinned by digest, chosen ≥ 7 days after release
  (`scripts/ci/tools.json`, refreshed with `node scripts/ci/pin-tools.mjs`); GitHub Actions pinned
  by commit SHA. Both are enforced by the config guard.
- **Updates**: Dependabot opens weekly update PRs for npm packages and GitHub Actions
  (`.github/dependabot.yml`), with the same 7-day cooldown as `minimumReleaseAge`; each PR runs the
  full CI and is merged by a maintainer. A reachable High or Critical reported by a scanner is
  fixed immediately, by hand if needed.

## Disclosure

Coordinated disclosure through GitHub Security Advisories: the fix is released first, then the
advisory is published with credit (unless the reporter prefers otherwise), normally within 90 days
of the report. Instance operators learn about fixes from the advisory and the release notes;
watching the repository's security advisories is the recommended way to be notified. Details and
safe harbor: [SECURITY.md](../../SECURITY.md).
