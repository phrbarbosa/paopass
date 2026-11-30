# OWASP ASVS 5.0 mapping

How PaoPass relates to the OWASP Application Security Verification Standard 5.0, chapter by
chapter. This is a self-assessment by the project, not a verification by a third party. We do not
quote requirement numbers; each line describes the requirement in words so the mapping stays
correct even if numbering changes between ASVS releases.

Target: **Level 2** for the whole application, **Level 3** where a password manager needs it
(authentication, session management, cryptography, data protection). Evidence is a file, a test
name (quoted) or a pipeline step id from `scripts/ci/run.mjs`.

PaoPass has an unusual shape for ASVS: the server never sees plaintext, so many server-side data
protection requirements are met by end-to-end encryption, while several "client" requirements
(password policy, breach check) can only be enforced in the client.

## V1 Encoding and Sanitization

**Met**

- Output is rendered through Svelte templates (contextual escaping). Raw HTML rendering is banned:
  `{@html}` fails lint (`svelte/no-at-html-tags` in `eslint.config.js`) and Semgrep
  (`paopass.no-svelte-at-html`); DOM sinks such as `innerHTML`/`outerHTML`/`insertAdjacentHTML`
  fail `eslint-plugin-no-unsanitized` and `paopass.no-html-sinks`.
- Trusted Types are enforced by the web vault CSP (`require-trusted-types-for 'script'`,
  `apps/web/public/_headers`), so a missed sink throws instead of executing.
- SQL is only built with bound parameters (`.prepare("… ?").bind(…)`); interpolated SQL fails
  `paopass.d1-no-interpolated-sql`. `apps/server/src/routes/vaults.ts` comments why conditions are
  repeated instead of concatenated.
- E-mail header injection: `buildMime` strips CR/LF from subject and sender name
  (`apps/server/src/lib/mail.ts`; test "names the instance in the sender and subject without
  allowing header injection").
- Instance name and display strings shown by the extension have control and bidi characters
  removed (test "is plain, short text without control or bidi characters").
- Brand SVGs are validated against an element/attribute allowlist at build time, failing closed on
  scripts, entities, external URLs (`apps/web/vite/brand.ts`, `vite/brand.test.ts`).

**Gaps**: none known. Importers parse untrusted files (see V5).

## V2 Validation and Business Logic

**Met**

- Every request body is parsed with a strict valibot schema (`v.strictObject`: unknown keys
  rejected, maximum lengths, base64url/UUID formats) before any database access
  (`apps/server/src/lib/schema.ts`; tests "validates input strictly", "rejects malformed path
  parameters before touching the database").
- Business-flow integrity: invites are single-use and bound to an e-mail; the owner can be
  bootstrapped exactly once (guarded inside the insert); item and vault writes use optimistic
  concurrency (`expectedRev`); multi-statement changes assert preconditions atomically with the
  `batch_guard` table (`apps/server/migrations/0008_batch_guard.sql`); key rotation is refused if
  the member or item set changed (`apps/server/src/routes/members.ts`).
- Anti-automation on every abusable flow (login, 2FA, re-auth, registration, recovery, Send,
  aliases, invites, realtime tickets) plus a 600 requests/min per-account ceiling
  (`apps/server/src/lib/ratelimit.ts`; tests in `apps/server/test/ratelimit.test.ts`).
- Send views are counted only after the opener proves knowledge of the key, so link-preview bots
  can't burn a link (test "serves a one-time encrypted link only to holders of the key; views are
  counted only on success").

**Gaps**

- Rate limits are fixed windows, not cumulative caps: a second-factor guesser is limited to 10
  attempts per 15 minutes per account indefinitely (see [nist-800-63b.md](nist-800-63b.md#throttling)).
- The attachment quota is checked before the insert, not atomically with it
  (`apps/server/src/routes/attachments.ts`): concurrent uploads can exceed the quota slightly.

## V3 Web Frontend Security

**Met**

- Strict CSP on the web vault: `default-src 'none'`, scripts only from `'self'` (plus
  `'wasm-unsafe-eval'` for Argon2/OPAQUE WebAssembly), no inline script or style, `object-src
'none'`, `base-uri 'none'`, `form-action 'none'`, `frame-ancestors 'none'`, Trusted Types,
  `upgrade-insecure-requests` (`apps/web/public/_headers`). The theme bootstrap is an external file
  because inline scripts are forbidden (`apps/web/vite/brand.ts`, `themeBoot`).
- Isolation headers: COOP `same-origin`, COEP `require-corp`, CORP `same-origin`,
  `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`, restrictive
  `Permissions-Policy`, HSTS with `preload`.
- No cookies at all: tokens travel in the `Authorization` header, so classic CSRF does not apply;
  the API additionally rejects foreign `Origin`s and `Sec-Fetch-Site: cross-site`, and non-JSON
  bodies (test "rejects foreign web origins and cross-site fetches, accepts the instance, extensions
  and no Origin"; test "rejects a non-JSON body with 415 before any rate-limit bucket is consumed").
- The service worker never caches `/api/`, only same-origin non-redirected responses
  (`apps/web/public/sw.js`).
- Files are offered as downloads from a `Blob` with the `download` attribute, never rendered in
  the vault origin (`apps/web/src/lib/clipboard.ts`, `download`).
- Checked by the ZAP baseline scan (step `zap`).

**Gaps**

- Tokens and keys are reachable by JavaScript in the vault origin (inherent to a web client). XSS
  defences above are what protects them.
- A compromised server can serve a different bundle and different headers; no in-browser
  mechanism verifies the served code (see risk R1 in [risk-register.md](risk-register.md)).

## V4 API and Web Service

**Met**

- One versioned JSON API (`/api/v1`). `Content-Type` must be `application/json` (attachments:
  `application/octet-stream`) on any request with a body (`contentTypeGuard`,
  `apps/server/src/lib/guards.ts`; test "only accepts octet-stream for attachment uploads").
- 4 MiB body limit for JSON (`apps/server/src/index.ts`), per-field limits in schemas, 95 MB per
  attachment.
- API responses carry a deny-all CSP, `no-store`, `nosniff`, framing denial (test "are set on
  success, not-found and error responses").
- No CORS headers are emitted, so browsers block cross-origin reads.
- WebSocket: same Origin rules as the API, a 30-second single-use ticket offered as a subprotocol
  (never in the URL), clients can't send anything but pings, at most 20 sockets per user
  (`apps/server/src/routes/realtime.ts`, `do/sync-hub.ts`; test "accepts a ticket once, only from
  the subprotocol header, only within 30 seconds, only from allowed origins").
- Every route is exercised by the ZAP API scan from a generated OpenAPI file
  (`scripts/ci/openapi.mjs`, step `zap`).

**Gaps**

- An open WebSocket is not closed when its session is revoked; it keeps receiving change hints
  (vault id and revision, no data) until it disconnects (`apps/server/src/do/sync-hub.ts`).

## V5 File Handling

**Met**

- Attachments are encrypted in the client before upload (64 KiB segments bound to attachment id,
  index and a "last" flag) and stored at a server-built key `v/<vault uuid>/<attachment uuid>`;
  path parameters are validated as UUIDs (`apps/server/src/routes/attachments.ts`,
  `packages/core/src/crypto/attachment.ts`; test "round-trips files of many sizes and rejects
  truncation, reordering and swaps").
- Size limits (95 MB per file, `ATTACHMENT_QUOTA_MB` per user); download is served as
  `application/octet-stream` with `nosniff` and a deny-all CSP.
- Encrypted export import refuses hostile KDF parameters (test "refuses hostile KDF parameters").
- Orphaned objects are reconciled and deleted (test "deletes R2 objects that no attachment row
  points at").

**Gaps**

- ZIP imports (Proton Pass) are decompressed in the browser without a decompressed-size limit
  (`packages/core/src/import/protonpass.ts`, `unzipSync`). Impact is limited to the user's own tab
  (they choose the file), but a size cap would be better.

## V6 Authentication

**Met (L3 intent)**

- OPAQUE aPAKE: no password or password-equivalent reaches the server; the client stretches with
  Argon2id (m = 64 MiB, t = 3, p = 4) (`docs/crypto-spec.md` §1, §3.3; test "registers, logs in,
  and derives the same KEK").
- Two-secret key derivation: a 128-bit Secret Key is mixed into the OPAQUE password input (test
  "fails with the right password but the wrong Secret Key, or a wrong password").
- Same response for unknown e-mail, wrong password and wrong Secret Key; unknown e-mails get a
  stable decoy id (tests "rejects wrong password, wrong Secret Key and unknown e-mail the same
  way", "gives unknown e-mails a stable decoy user id (no account enumeration)").
- Password policy: minimum 12 characters, breach check via HIBP k-anonymity, no composition rules,
  no rotation, paste allowed, show/hide toggle, Unicode NFKC normalisation (details and caveats in
  [nist-800-63b.md](nist-800-63b.md)).
- Second factor on new devices: TOTP (single use per step, 10 single-use recovery codes) or
  WebAuthn (origin- and RP-bound, single-use challenge, sign-counter check) (tests in
  `apps/server/test/twofa.test.ts`, `webauthn.test.ts`). `REQUIRE_2FA` makes it mandatory for
  writes.
- Login throttling: exponential backoff per (e-mail, IP or IPv6 /64), per-IP and per-e-mail
  ceilings (tests "slows down one IP without locking the account owner out from another", "treats
  a whole IPv6 /64 as one client").
- Step-up re-authentication (fresh OPAQUE proof, 5 min) for recovery, 2FA, security keys, device
  revocation, vault deletion, admin actions (invites included), password change, account deletion
  and every export (encrypted `.ppx`, plaintext JSON, Bitwarden JSON). An export is built on the
  device: its password prompt is checked by the server's step-up, or on the device against the
  local unlock while an earlier step-up is still fresh or when the server can't be reached
  (`Session.confirmMasterPassword`), so exports keep working without the server.
- Alerts by e-mail for new-device logins, recovery, password and 2FA changes
  (`apps/server/src/lib/alerts.ts`).
- Recovery never uses e-mail; the Recovery Kit is a 256-bit key and using it revokes every session
  and clears second factors (test "resets a forgotten master password without losing data, and
  invalidates the old credentials").

**Gaps**

- Password length and breach checks run only in the client (the server can't see the password);
  the breach check fails open when HIBP is unreachable
  (`apps/web/src/components/MasterPasswordField.svelte`).
- Logins on an already-trusted device don't ask for the second factor (the device key is the
  possession factor). This is a deliberate usability trade-off.
- WebAuthn requests user verification as "preferred", not "required", and attestation is `none`.

## V7 Session Management

**Met**

- Access tokens live 5 minutes; refresh tokens rotate on every use and a replayed old refresh
  token revokes the session and alerts the user (test "rotates refresh tokens and revokes the
  session when an old one is replayed").
- Tokens are bound to a non-extractable device key; every request carries a signed proof over
  method, path, time, token hash and body hash; state-changing proofs are single use (tests
  "rejects requests without a proof, with a stale proof, or signed by another device", "rejects a
  replayed signed request and proofs older than 30 seconds", "requires the device key to
  refresh").
- Idle timeout 14 days, absolute lifetime `SESSION_MAX_DAYS` (default 90) (tests "ends a session
  that was not used for 14 days", "caps a session at SESSION_MAX_DAYS no matter how often it
  refreshes").
- Revocation is immediate: every request checks that the session, device and user are live
  (`apps/server/src/lib/auth.ts`). Logout, "sign out other sessions", device revocation, password
  change and recovery all end sessions (test "signs out every other session on request and logs
  it").
- The refresh token is stored on the device encrypted under the Account Key, so a locked device
  cannot call the API.

**Gaps**

- Default absolute lifetime (90 days) is long for L3; operators can lower `SESSION_MAX_DAYS`.
  Local auto-lock (default 15 min) requires the master password again but does not end the server
  session.
- See the WebSocket gap under V4.

## V8 Authorization

**Met**

- Authorization is checked on the server for every request: authentication middleware on all
  protected prefixes (`apps/server/src/index.ts`), vault membership and role on every vault route
  (`requireVaultRole`, returns 404 for non-members), admin middleware on `/admin`.
- Roles are read from the database on each request, so demotion and disabling apply immediately.
- Object-level checks are tested (tests "isolates users: another member cannot see or touch my
  vault", "does not let one user see or manage another user's alias", "does not let members create
  invites").
- Authorization is also cryptographic: a member can only decrypt vaults whose key was sealed to
  them under an owner-signed manifest; the server can't grant itself access (tests in
  `apps/server/test/malicious-server.test.ts`).

**Gaps**

- In a shared vault, any member with `write` can permanently delete items and attachments (by
  design; no "editor without delete" role).
- Every member can list every other member's e-mail and public keys (`GET /account/directory`).
  Intended for family-scale sharing; it is still disclosure.
- Revoking an unused invite does not require step-up re-authentication, unlike creating one
  (`apps/server/src/routes/admin.ts`, `DELETE /invites/:id`).

## V9 Self-contained Tokens

**Met**

- Access tokens are a project format, `pp2.<kid>.<claims>.<HMAC-SHA256>`, not JWT: no algorithm
  field, so no algorithm confusion. The MAC is verified before the claims are parsed; `exp` is
  always checked (`apps/server/src/lib/tokens.ts`; test "rejects a tampered access token").
- Keys are derived from `TOKEN_KEY` with HKDF and distinct labels for access tokens, tickets and
  at-rest secrets; tickets are AES-256-GCM sealed with a purpose bound in the associated data, so a
  ticket for one flow can't be used in another.
- Claims are not trusted for authorization beyond identity: role, session liveness and device
  revocation come from the database.
- Key rotation with `TOKEN_KEY_PREVIOUS` (verify/decrypt only, never issue) (test "accepts tokens,
  tickets and sealed secrets made with TOKEN_KEY_PREVIOUS, for reading only").

**Gaps**: no audience/issuer claims (single service; purpose separation is by key label and
prefix). Multi-step tickets (login, registration, recovery) are not single-use within their TTL;
replaying one yields no extra capability because each step also needs fresh cryptographic input.

## V10 OAuth and OIDC

**Not applicable.** PaoPass is not an OAuth client, authorization server or OIDC provider.

## V11 Cryptography

**Met (L3 intent)**

- Documented cryptographic inventory and constructions with versioned formats
  (`docs/crypto-spec.md`): AES-256-GCM with mandatory, injective associated data; HKDF-SHA-256;
  Argon2id; OPAQUE (ristretto255/SHA-512); X-Wing (ML-KEM-768 + X25519) for key transport;
  Ed25519 for manifests and self-signed public keys.
- Only the platform CSPRNG is used (`Math.random` banned by ESLint and `paopass.no-math-random`);
  AES-GCM without associated data is a Semgrep error (`paopass.aes-gcm-needs-aad`); MD5/SHA-1
  banned except the HIBP prefix (`paopass.no-weak-hash`); constant-time comparison for secrets
  (`paopass.no-plain-compare-secret`, `equalBytes`, `timingSafeEqual`).
- Decryption fails closed with one generic error; malformed, truncated and mis-bound inputs are
  rejected (tests in `packages/core/test/negative.test.ts`, "rejects wrong context, wrong key, any
  bit flip, truncation and unknown versions").
- Per-item keys, fresh on every version; vault key rotation on member removal; key commitments in
  signed manifests.
- Crypto code coverage thresholds (90 % lines) and mutation testing with a 70 % break threshold
  (`packages/core/vitest.config.ts`, `packages/core/stryker.config.json`, steps `unit`,
  `mutation`).
- Key lifecycle documented in [key-management.md](key-management.md).

**Gaps**

- No external cryptographic review.
- JavaScript cannot guarantee erasure of secrets from memory.
- Ed25519 is not post-quantum (forgery of future manifests, not decryption, would be affected).
- Account Key and user key pairs have no rotation procedure (see [key-management.md](key-management.md)).

## V12 Secure Communication

**Met**

- HTTPS only for public instances: the Worker answers every API route with 503 `misconfigured` if
  `INSTANCE_ORIGIN` isn't `https://` (except `http://localhost`) (test "refuses to serve the API
  over plain http on a public origin"). HSTS with `includeSubDomains; preload` on https instances
  (test "adds HSTS only when the instance origin is https").
- The extension refuses non-https server addresses except localhost
  (`apps/extension/lib/platform.ts`, `normalizeServer`).
- Worker ↔ D1/R2/Durable Objects traffic uses Cloudflare bindings, not public endpoints.

**Gaps**: TLS versions and cipher suites are Cloudflare zone settings, not enforced by code. The
operator should set a minimum TLS version of 1.2 and "Always Use HTTPS", and decide whether to
submit the domain to the HSTS preload list.

## V13 Configuration

**Met**

- Secrets only as Worker secrets, never in the repository: `.dev.vars`, production config,
  `.env`, key files are refused by the config guard; gitleaks/TruffleHog scan history
  (`scripts/check-config.mjs`, steps `config`, `gitleaks`, `trufflehog`).
- Insecure or incomplete configuration fails closed (missing/short `OPAQUE_SERVER_SETUP` or
  `TOKEN_KEY` → 503) (test "refuses to serve the API without strong secrets").
- No debug output in production: validation messages are generic outside localhost, unhandled
  errors return `internal error` without detail (`apps/server/src/lib/errors.ts`).
- Health endpoint reveals only `ok` (test "health says only ok"); `security.txt` served with a
  rolling expiry.
- Dependencies pinned by lockfile; build-time install scripts allowlisted (`pnpm-workspace.yaml`).

**Gaps**: `TOKEN_KEY_PREVIOUS` isn't validated by the configuration guard; a malformed or short
value makes every authenticated request fail with 500 instead of a clear `misconfigured` error
(`apps/server/src/lib/tokens.ts`, `ring`; `apps/server/src/lib/config.ts`).

## V14 Data Protection

**Met**

- End-to-end encryption of all user content; the server-side inventory of what remains readable is
  in [assets.md](assets.md).
- `Cache-Control: no-store` on every API response; the service worker never stores API responses.
- Clipboard cleared after 30 s (background-driven in the extension, even after the popup closes).
- Retention limits and deletion (`apps/server/src/maintenance.ts`); account deletion removes all
  rows and files (test "removes every row and file of the account, keeps a tombstone, and refuses
  while sharing a vault").
- Search index built from non-secret fields only (test "never includes secrets").

**Gaps (documented residual risks)**

- The device stores the Secret Key next to the Argon2id-wrapped Account Key, so a copy of
  IndexedDB/extension storage allows offline guessing of the master password at Argon2id cost.
- Metadata (e-mails, sizes, timestamps, membership graph, alias addresses, IPs) is visible to the
  server.

## V15 Secure Coding and Architecture

**Met**

- Documented architecture and trust boundaries (`docs/crypto-spec.md`, `docs/threat-model.md`).
- Supply-chain controls: release-age delay, provenance trust policy, no exotic sub-dependencies,
  SBOM scanned by Grype, license check (`pnpm-workspace.yaml`, steps `osv`, `sbom`, `licenses`).
- Least privilege: extension permissions are minimal and justified (`apps/extension/PERMISSIONS.md`);
  message handlers classify senders from browser-provided fields and validate each message type
  (`apps/extension/lib/messages.ts`; test "rejects unknown types, extra keys and wrong types").
- Concurrency-safe writes: conditional updates and batch guards (tests "closes the gaps found in
  verification: personal relabel, key rollback, re-login pins, rotation race").
- Dangerous functions banned (`eval`, `new Function`, `document.write`, wildcard `postMessage`)
  by ESLint and Semgrep.

**Gaps**: single maintainer, no mandatory second reviewer.

## V16 Security Logging and Error Handling

**Met**

- Security events are logged per user (login success/failure, 2FA failure, new device, refresh
  reuse, recovery, password/2FA/security-key/recovery changes, admin actions, sharing, rate-limit
  hits) with time, device, IP, country and user agent (`apps/server/src/lib/audit.ts`).
- Tamper evidence: per-user SHA-256 hash chain with conditional inserts; clients verify links and
  pin the newest verified row (tests "chains every row per user and detects truncation against the
  device's pin", "detects an edited or removed row in the middle of the chain").
- Secrets are never logged; `console.log` on the server is banned (`paopass.no-console-log-server`,
  ESLint `no-console`).
- A global error handler turns any unhandled exception into a generic 500
  (`apps/server/src/lib/errors.ts`, `onError`).

**Gaps**

- Instance-wide events (those with no user, e.g. rate-limit hits for unknown e-mails, account
  deletion tombstones) can only be read with SQL; there is no admin view or log export.
- Workers logs have short platform retention; nothing is forwarded to external storage.
- A server that rewrites a whole chain before any device pinned it is not detected (no key the
  server lacks).
- IP addresses are personal data and are kept 365 days.

## V17 WebRTC

**Not applicable.** PaoPass uses no WebRTC.
