# OWASP Top 10:2025 mapping

Each 2025 category, what PaoPass does about it, where the evidence is, and what is left. Test
names are quoted; step ids refer to `scripts/ci/run.mjs`.

## A01 Broken Access Control

**Mitigations**

- Authentication middleware on every protected API prefix; vault routes check membership and role
  on each request and answer 404 to non-members so ids don't leak
  (`apps/server/src/index.ts`, `apps/server/src/lib/vault-access.ts`).
- Roles and session liveness are read from the database per request: revocation, disabling and
  demotion apply immediately (`apps/server/src/lib/auth.ts`).
- Admin actions: only the owner creates admins or changes roles; nobody can manage the owner or
  themselves; step-up re-authentication required (`apps/server/src/routes/admin.ts`).
- Cryptographic access control: a vault key is only accepted if sealed under an owner-signed,
  hash-chained manifest that lists the member; the server can't grant itself access.
- Cross-site request protection: no cookies; foreign `Origin` and `Sec-Fetch-Site: cross-site` are
  refused; bodies must be JSON.

**Evidence**: tests "isolates users: another member cannot see or touch my vault", "does not let
one user see or manage another user's alias", "does not let members create invites", "lets the
owner change roles and delete users, within the rules", "rejects foreign web origins and
cross-site fetches, accepts the instance, extensions and no Origin", the three tests in
`apps/server/test/malicious-server.test.ts`.

**Residual**: write members of a shared vault can delete its items; every member can list other
members' e-mails (`/account/directory`); revoking an invite doesn't need step-up.

## A02 Security Misconfiguration

**Mitigations**

- The Worker refuses to serve the API (503 `misconfigured`) on a public origin without https or
  with a missing/short `OPAQUE_SERVER_SETUP` or `TOKEN_KEY` (`apps/server/src/lib/config.ts`,
  `guards.ts`).
- Security headers on every API response (including 404/500) and on the web vault
  (`apps/server/src/lib/guards.ts`, `apps/web/public/_headers`).
- The committed `wrangler.jsonc` must stay a localhost template with no remote bindings, no
  `database_id`, no routes, only known variables, a recent compatibility date; secrets and
  instance config files can't be committed (`scripts/check-config.mjs`, step `config`, pre-commit
  hook).
- Generic validation and error messages outside localhost.
- Trivy misconfiguration scanning (step `trivy`); ZAP baseline checks headers (step `zap`).

**Evidence**: tests "refuses to serve the API over plain http on a public origin", "refuses to
serve the API without strong secrets", "are set on success, not-found and error responses", "adds
HSTS only when the instance origin is https", "returns generic validation messages outside
localhost", "health says only ok".

**Residual**: Cloudflare zone settings (minimum TLS version, Always Use HTTPS, account 2FA) are
outside the code. `TOKEN_KEY_PREVIOUS` is not validated by the guard.

## A03 Software Supply Chain Failures

**Mitigations**

- `pnpm-workspace.yaml`: `minimumReleaseAge: 10080` (versions younger than 7 days are refused),
  `trustPolicy: no-downgrade` (a version published with weaker provenance than earlier ones is
  refused; one reviewed exclusion), `blockExoticSubdeps: true` (no git/tarball transitive
  dependencies), `strictDepBuilds` with an `allowBuilds` allowlist (only `esbuild`, `workerd`,
  `lefthook` run install scripts), security `overrides` with advisory ids.
- Lockfile installs only (`--frozen-lockfile` in CI and release).
- GitHub Actions pinned by full commit SHA and container tools pinned by image digest, both
  enforced by the config guard; Actions audited by `actionlint` and `zizmor`; no cache restored
  in release builds.
- SCA on every run: OSV-Scanner, `pnpm audit`, Trivy; SBOM (CycloneDX + SPDX) scanned by Grype;
  license compatibility; GitHub dependency review on pull requests; CodeQL.
- Reproducible builds (two clean builds compared byte for byte) and SLSA build provenance on
  releases.
- The OPAQUE WebAssembly used by the server is extracted from the installed package by a script
  that checks the upstream file against a pinned SHA-256, so a dependency update can't silently
  change what the Worker runs (`apps/server/scripts/vendor-opaque.mjs`).

**Evidence**: `pnpm-workspace.yaml`, `scripts/check-config.mjs` (sections 3–4),
`scripts/ci/tools.json`, steps `osv`, `pnpm-audit`, `trivy`, `sbom`, `licenses`, `actionlint`,
`zizmor`, `repro`; `.github/workflows/dependency-review.yml`, `codeql.yml`, `release.yml`.

**Residual**: a malicious release that survives the 7-day window, or a compromised maintainer of a
crypto dependency (`@noble/*`, `@serenity-kit/opaque`, `hash-wasm`), would not be caught by
scanners. Dependabot proposes updates weekly, never for versions younger than 7 days. See
[vuln-management.md](vuln-management.md).

## A04 Cryptographic Failures

**Mitigations**

- End-to-end encryption of all user content with AES-256-GCM, mandatory injective associated
  data binding purpose, user, vault, item and version; per-item keys, fresh per version.
- OPAQUE login plus a 128-bit Secret Key (2SKD); Argon2id for stretching; X-Wing (ML-KEM-768 +
  X25519) for sharing; Ed25519 signed manifests with key commitments.
- Only the CSPRNG; constant-time comparisons; no MD5/SHA-1 outside the HIBP prefix and RFC 6238
  TOTP; AES-GCM without associated data is a Semgrep error.
- Test vectors, negative tests, coverage thresholds and mutation testing on the crypto core.

**Evidence**: `docs/crypto-spec.md`; `packages/core/test/` (e.g. "rejects wrong context, wrong
key, any bit flip, truncation and unknown versions", "detects a malicious server swapping, moving
or rolling back items", "round-trips to the right recipient only"); Semgrep rules
`paopass.no-math-random`, `paopass.aes-gcm-needs-aad`, `paopass.no-weak-hash`,
`paopass.no-plain-compare-secret`; steps `unit`, `mutation`. Key lifecycle:
[key-management.md](key-management.md).

**Residual**: no external cryptographic review; Ed25519 is not post-quantum; JavaScript memory
can't be reliably wiped; a stolen device copy permits offline guessing of the master password at
Argon2id cost.

## A05 Injection

**Mitigations**

- SQL: bound parameters only (Semgrep `paopass.d1-no-interpolated-sql`); dynamic lists go through
  `json_each(?)` rather than string building (`apps/server/src/maintenance.ts`).
- XSS: Svelte escaping, `{@html}` and DOM HTML sinks banned (ESLint + Semgrep), strict CSP with
  Trusted Types.
- E-mail header injection prevented in alert e-mails.
- Code injection: `eval`, `new Function`, implied eval banned.
- Input validation with strict schemas on every body and path parameter.

**Evidence**: `security/semgrep/paopass.yml` (`no-html-sinks`, `no-svelte-at-html`,
`d1-no-interpolated-sql`, `no-eval`), `eslint.config.js`, `apps/web/public/_headers`; tests
"names the instance in the sender and subject without allowing header injection", "validates
input strictly", "rejects malformed path parameters before touching the database"; steps
`semgrep`, `lint`, `zap`.

**Residual**: none known.

## A06 Insecure Design

**Mitigations**

- Written threat model that assumes a malicious server and hostile web pages, with residual risks
  stated (`docs/threat-model.md`).
- Zero-knowledge design: server compromise yields ciphertext and metadata.
- Malicious-server resistance: personal vault id inside the encrypted account bundle, owned vault
  keys wrapped with the Account Key, pins on owner/kind/key version/manifest version, rollback
  detection.
- Extension: privilege by sender, fill policy by registrable domain and top-frame site, no
  invisible targets, no fill without a gesture, isolated inline menu, anti-clickjacking checks.
- Fail-closed defaults (configuration guard, generic decryption errors, untrusted vaults unusable).
- Internal adversarial reviews with regression tests (review log in the threat model).

**Evidence**: `docs/threat-model.md`, `docs/crypto-spec.md`, `apps/extension/lib/policy.ts`,
`apps/extension/lib/forms.ts`; tests in `apps/server/test/malicious-server.test.ts`,
`apps/extension/test/policy.test.ts` (e.g. "treats look-alike top sites as cross-site"), e2e
"hidden, clipped, off-screen and covered fields are never filled", "a matching iframe inside
another site is not filled without confirmation", "the inline menu closes when the page covers it
or changes its opacity".

**Residual**: the web vault is served by the server it protects against (risk R1); trust on first
use for shared vaults on a brand-new device; no external design review.

## A07 Authentication Failures

**Mitigations**

- OPAQUE (no password on the wire), Secret Key, decoy responses for unknown e-mails, login
  backoff and ceilings, breach-checked passwords of at least 12 characters, TOTP or WebAuthn on
  new devices, step-up for sensitive actions, device-bound sessions with single-use proofs,
  refresh-token rotation with theft detection, alert e-mails.

**Evidence**: [nist-800-63b.md](nist-800-63b.md); tests in `apps/server/test/api.test.ts`,
`sessions.test.ts`, `twofa.test.ts`, `webauthn.test.ts`, `ratelimit.test.ts`, `recovery.test.ts`.

**Residual**: TOTP is phishable; second-factor guessing is throttled but not capped; the password
policy is client-enforced; default session lifetime is long.

## A08 Software or Data Integrity Failures

**Mitigations**

- Data integrity against the server: AEAD context binding, per-item version counters with
  rollback detection, signed membership manifests with hash chaining and key commitments,
  self-signed public keys pinned on first use.
- Activity-log hash chain pinned on each device.
- Build integrity: reproducible builds, SHA-256 checksums, SBOM, SLSA provenance attestation
  (Sigstore) for release artifacts.
- No deserialization of untrusted code; the service worker caches only same-origin, non-redirected
  responses and never the API.

**Evidence**: tests "detects a malicious server swapping, moving or rolling back items", "are
canonical, signed by the owner, and chained", "detects an edited or removed row in the middle of
the chain"; `scripts/repro.mjs`, `scripts/release/package.mjs`, `.github/workflows/release.yml`
(`actions/attest-build-provenance`); `apps/web/public/sw.js`.

**Residual**: the web vault bundle itself is not verified in the browser; a server can freeze a
client on an old (genuine) state; the release workflow does not re-run the security pipeline
before publishing.

## A09 Security Logging and Alerting Failures

**Mitigations**

- Per-user activity log of authentication, session, recovery, 2FA, sharing, alias, Send,
  attachment and admin events with time, device, IP, country and user agent; admin actions logged
  in both the admin's and the target's log.
- Tamper evidence: SHA-256 hash chain, a trigger that aborts any insert not on the chain head (no forks, no dropped events; the writer retries), device-side pin with back-paging to the pinned row.
- E-mail alerts for sensitive changes and suspected token theft.
- First rate-limit refusal per key and window is logged (no log flooding).
- No secrets in logs (`console.log` banned on the server).

**Evidence**: `apps/server/src/lib/audit.ts`, `lib/alerts.ts`, `lib/ratelimit.ts`; tests in
`apps/server/test/activity.test.ts`, `alerts.test.ts`; Semgrep `paopass.no-console-log-server`.

**Residual**: no instance-wide view or export for the operator (SQL only); alerts depend on Email
Routing with verified destinations; Workers logs are short-lived; enabling TOTP or adding a
security key isn't e-mailed. See [incident-response.md](incident-response.md#detection-sources).

## A10 Mishandling of Exceptional Conditions

**Mitigations**

- A global error handler converts unexpected exceptions into a generic 500 without detail;
  validation errors are generic outside localhost (`apps/server/src/lib/errors.ts`).
- Cryptographic failures fail closed with a single generic error; a vault whose manifest or key
  doesn't verify becomes unusable rather than "best effort" (`packages/core/src/client/session.ts`,
  `trustedVaultKey`).
- Multi-statement writes are atomic D1 batches with explicit preconditions; a lost race aborts the
  batch instead of half-applying (`batch_guard`, conditional updates).
- Rate-limit identity: an unknown client IP gets no shared "unknown" bucket (test "groups IPv6 by
  /64 and never shares an 'unknown' bucket").
- Alerts and change notifications are fire-and-forget and can't fail a request.
- The daily maintenance job runs independent bounded steps; one failing doesn't stop the others
  (`apps/server/src/maintenance.ts`).
- Breach-check outage fails open (doesn't block sign-up) by explicit choice.

**Evidence**: tests "rejects a non-JSON body with 415 before any rate-limit bucket is consumed",
"closes the gaps found in verification: personal relabel, key rollback, re-login pins, rotation
race", `packages/core/test/negative.test.ts`.

**Residual**: after a `TOKEN_KEY` rotation without `TOKEN_KEY_PREVIOUS`, TOTP verification throws
and returns a generic 500 instead of a clear error (`apps/server/src/routes/twofa.ts`,
`verifySecondFactor`); see [key-management.md](key-management.md#token_key).
