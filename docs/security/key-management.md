# Key management

Every secret and key in PaoPass: what it protects, how it is generated, where it is stored, how
(or whether) it rotates, and what a compromise means. Byte-level constructions are in
[crypto-spec.md](../crypto-spec.md); storage locations in [assets.md](assets.md).

## Overview

```
Instance (operator)                     User (client only)
────────────────────                    ──────────────────
OPAQUE_SERVER_SETUP ─┐                  master password ─┐
                     ├─ OPAQUE ─────────┤                ├─ opaque_password ─ Argon2id ─┐
                     │                  Secret Key (SK) ─┘                              │
TOKEN_KEY ──HKDF──┬─ access-token HMAC                                                  ▼
                  ├─ ticket AEAD                                    OPAQUE export_key ─HKDF─ KEK
                  └─ at-rest AEAD (TOTP seeds)                                             │ wraps
TOKEN_KEY_PREVIOUS (verify/decrypt only)        Recovery Key ─HKDF─ wraps ───────────▶ Account Key (AK)
BOOTSTRAP_TOKEN (one-time)                      local Argon2id key ─ wraps ──────────▶   │ wraps
                                                                                         ├─ X-Wing sk, Ed25519 sk
                                                                                         ├─ own vault keys (VK)
                                                                                         └─ refresh token (on device)
                                                     VK ─ wraps ─ item keys (IK, fresh per version)
                                                     IK ─ encrypts ─ item payload ─ contains attachment keys (FK)
                                                     member X-Wing pk ─ seals ─ VK of shared vaults
                                                     device ECDSA key ─ signs ─ every API request
```

## Instance secrets (Worker secrets)

All are uploaded with `wrangler secret` and are **write-only**: Cloudflare will not show them
again. Keep an offline copy of anything you may need to restore.

### OPAQUE_SERVER_SETUP

| Aspect       | Detail                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Purpose      | The server's long-term OPAQUE state (OPRF seed and AKE key pair). Every registration record and every user's export key, hence their KEK and wrapped Account Key, depend on it. Also derives the key for decoy user ids (`apps/server/src/lib/tokens.ts`, `decoyKey`).                                                                                                                                        |
| Generation   | `opaque.server.createSetup()` in `apps/server/scripts/gen-secrets.mjs`, called by the setup script.                                                                                                                                                                                                                                                                                                           |
| Storage      | Worker secret. The config guard refuses to serve the API if it is shorter than 100 characters (`apps/server/src/lib/config.ts`).                                                                                                                                                                                                                                                                              |
| Rotation     | **Not possible.** A new setup changes every OPRF output, so no existing password works and no KEK can be re-derived: nobody can log in, re-authenticate, change their password or create a Recovery Kit. The setup script refuses to replace an existing one.                                                                                                                                                 |
| Backup       | Required, offline. On a first deploy the setup script writes `OPAQUE_SERVER_SETUP` and `TOKEN_KEY` to `apps/server/instance-secrets-<host>.json` (mode 600, gitignored) **before** uploading them. Move that file offline (another password manager, an encrypted USB stick) and delete it from the computer: it is the only copy. Setup never overwrites it and refuses to generate secrets while it exists. |
| If lost      | Users with a **Recovery Kit** can recover: the recovery flow re-registers under whatever setup is current (`apps/server/src/routes/recovery.ts`). Users without one can still unlock trusted devices **offline** and export their vault, then re-import into a new account. Existing sessions keep working until they expire (they depend on `TOKEN_KEY`, not on this secret).                                |
| If disclosed | An attacker who also has the database can run offline guesses against registration records **only if they also know the user's 128-bit Secret Key** (2SKD). With a TLS man-in-the-middle position they could impersonate the server in OPAQUE. Decoy ids become computable, enabling account enumeration. Treat as serious but not as vault compromise.                                                       |

On an instance that already has users, the value can't be recovered from Cloudflare; the only
option is to keep the deployment's secret untouched.

### TOKEN_KEY

| Aspect       | Detail                                                                                                                                                                                                                               |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Purpose      | Root of three HKDF-derived keys: HMAC key for access tokens (`pp2.<kid>…`), AES-256-GCM key for sealed tickets (login, 2FA, registration, recovery, password change, WebAuthn, realtime), AES-256-GCM at-rest key for TOTP seeds.    |
| Generation   | 32 bytes from the OS CSPRNG, base64url (`gen-secrets.mjs`).                                                                                                                                                                          |
| Storage      | Worker secret; must decode to ≥ 32 bytes or the API answers 503.                                                                                                                                                                     |
| Not covered  | Refresh tokens are random values stored as SHA-256 hashes, **not** derived from `TOKEN_KEY`: rotating it does not end sessions (clients refresh and receive new access tokens).                                                      |
| If disclosed | Forge access tokens (combined with a live session id from the database, act as any user against the API: read ciphertext, change or delete data, but not decrypt); decrypt every TOTP seed; forge tickets. Vault contents stay safe. |
| Rotation     | Supported with `TOKEN_KEY_PREVIOUS` (below). Rotate yearly, after staff/admin changes on the Cloudflare account, or immediately on suspected disclosure.                                                                             |

**Rotation procedure (you have the old value)**

```sh
cd apps/server
npx wrangler secret put TOKEN_KEY_PREVIOUS -c wrangler.production.jsonc   # paste the CURRENT TOKEN_KEY
node -e 'console.log(require("node:crypto").randomBytes(32).toString("base64url"))'   # new value; store it offline
npx wrangler secret put TOKEN_KEY -c wrangler.production.jsonc            # paste the new value
# wait for the daily cron to re-seal every TOTP seed under the new key: delete TOKEN_KEY_PREVIOUS only
# after a pass that STARTED after the line above logs (npx wrangler tail, or the Workers logs)
#   totp re-seal: N re-sealed, 0 unreadable with either key; pass complete
# see "TOTP seeds during a rotation" below; deleting it earlier breaks 2FA for un-resealed accounts
npx wrangler secret delete TOKEN_KEY_PREVIOUS -c wrangler.production.jsonc
```

Secret changes deploy a new Worker version immediately. The previous key is accepted only for
verifying and decrypting, never for issuing (test "accepts tokens, tickets and sealed secrets made
with TOKEN_KEY_PREVIOUS, for reading only").

TOTP seeds sealed under the old key are re-sealed by the daily cron: keep `TOKEN_KEY_PREVIOUS`
until it logs `totp re-seal: … pass complete` ([TOTP seeds during a rotation](#totp-seeds-during-a-rotation)).

**Rotation without the old value** (you never kept a copy, or the key was disclosed and you don't
want it accepted even for decryption): put a new `TOKEN_KEY` and do not set `TOKEN_KEY_PREVIOUS`.
Effects: access tokens and in-flight tickets fail once (clients refresh transparently), and every
TOTP seed becomes unreadable. Then remove TOTP so affected users can re-enrol, and tell them:

```sh
npx wrangler d1 execute <db> --remote -c wrangler.production.jsonc \
  --command "SELECT u.email FROM twofa t JOIN users u ON u.id = t.user_id"     # who to notify
npx wrangler d1 execute <db> --remote -c wrangler.production.jsonc --command "DELETE FROM twofa"
```

After a **disclosure**, also revoke all sessions (see [incident-response.md](incident-response.md#revoke-sessions))
and ask TOTP users to re-enrol even if you kept the seeds: the old seeds were readable.

### TOKEN_KEY_PREVIOUS

Only present during a rotation. Verification and decryption only. Not checked by the
configuration guard: a malformed or short value makes token handling throw (500 on authenticated
requests) instead of a clear `misconfigured` error. Delete it when the rotation is complete.

### TOTP seeds during a rotation

**Rule: keep `TOKEN_KEY_PREVIOUS` until no TOTP seed remains sealed under it.**

- While `TOKEN_KEY_PREVIOUS` is set, the daily cron re-seals TOTP seeds still sealed under it, up to
  200 per run, walking the `twofa` table with a cursor in `maintenance_state`
  (`resealTotpSeeds` in `apps/server/src/maintenance.ts`; one D1 write per stale seed). A seed is
  also re-sealed whenever its owner passes a TOTP check.
- Each run logs `totp re-seal: N re-sealed, M unreadable with either key`, and `; pass complete`
  when it reached the end of the table. Once a pass that **started after** you set the new
  `TOKEN_KEY` has logged `pass complete` (for a family instance, normally the first cron run after
  the rotation: `npx wrangler tail` or the Workers logs), every seed is under the new key and
  `TOKEN_KEY_PREVIOUS` can be deleted. `M unreadable` > 0 means some seeds were sealed under a key
  that is already gone; those users are in the state below.
- If `TOKEN_KEY_PREVIOUS` was removed too early, a TOTP code for an affected account gets
  `409 twofa_reseal_needed` (no longer a 500). The user signs in with a recovery code or a security
  key, then turns two-factor off with a recovery code (`POST /account/2fa/disable` accepts one in
  this state) and enrols again. Test: "a seed no key opens: 409 twofa_reseal_needed for codes,
  recovery codes still sign in and disable, then re-enrol".

### BOOTSTRAP_TOKEN

| Aspect                        | Detail                                                                                                                                                                       |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Purpose                       | Lets the very first account register as owner.                                                                                                                               |
| Generation                    | 18 random bytes, base64url; printed once by the setup script and kept in `~/paopass-setup-token-<host>.txt` (mode 0600) until sign-up. `run bootstrap` makes a new one.      |
| Disclosure of its existence   | While it is set and no account exists, `GET /api/v1/instance` answers `setup: true` (so the vault opens on Create account). It never reveals the token itself.               |
| Use                           | Accepted only while the `users` table is empty; the owner insert is conditional on that, so a race can't create two owners (test "bootstraps the owner exactly once").       |
| Rotation                      | Not needed: delete it after the owner account exists (`pnpm --filter @paopass/server run bootstrap --done` deletes the secret and the file). Empty or absent means disabled. |
| If disclosed before first use | Someone else can become owner. You would notice (your own bootstrap fails). Delete the database contents and start again.                                                    |

### Invite codes

18 random bytes shown once to the admin; the server keeps SHA-256 only, valid 7 days, single use,
bound to the invitee e-mail (`apps/server/src/routes/admin.ts`, `routes/auth.ts`). Revoke unused
ones in Settings → Family & invites.

## Extension signing (operator's computer, never the instance)

`pnpm run provision-extension` builds the extension each instance hands out and has Mozilla sign
the Firefox package as an unlisted add-on ([self-host §6](../self-host.md#6-browser-extension)). The
instance only hosts the signed files, which is why a compromised server can delay an update but
not forge one ([threat model](../threat-model.md#extension-distribution-and-updates)).

| Item                                                                  | Purpose                                                                                         | Storage                                                                                                                                                                          | Rotation                                                                                                                                               | If lost / disclosed                                                                                                                                                                                        |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| addons.mozilla.org API key (`WEB_EXT_API_KEY` / `WEB_EXT_API_SECRET`) | Upload a build for unlisted signing: Mozilla signs what this key uploads for the add-on's ID    | `~/.amo-credentials` on the operator's computer, mode 600 (the scripts refuse a file others can read); passed to web-ext through its environment, never argv, logs or the server | Revoke and create a new key at addons.mozilla.org whenever; nothing else changes. A second administrator is added as an author with a key of their own | Lost: create a new one. Disclosed: whoever has it can get code signed for every Firefox install of the instance; revoke it at once, check the add-on's versions on addons.mozilla.org, and provision again |
| Add-on ID (`apps/extension/.gecko-id`, or `PAOPASS_GECKO_ID`)         | Identity of the instance's Firefox extension; Firefox only updates it with packages for this ID | Gitignored file, generated once; kept offline with the instance secrets                                                                                                          | Not possible without a reinstall: a new ID is a new add-on                                                                                             | Lost: Firefox can't update the installed extension; everyone installs a new one and signs in again. Public by design (it is in every package)                                                              |
| Build counter (`apps/extension/.sign-counter`)                        | Fourth part of the version (`0.2.0.<n>`): Mozilla never accepts a version twice                 | Gitignored file next to `.gecko-id`; kept with it                                                                                                                                | Only ever counts up                                                                                                                                    | Lost: write a number above every build signed so far (for example `1000`). Not secret                                                                                                                      |

## User secrets and keys

None of these are ever available to the server in plaintext.

| Key                        | Purpose                                                     | Generation                                                        | Storage                                                                                                                                       | Rotation                                                                                                                                                         | Compromise impact                                                                                                                    |
| -------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Master password            | Authentication (OPAQUE) and key derivation                  | Chosen by the user (≥ 12 chars, breach-checked)                   | User's memory only                                                                                                                            | Any time (Settings → Security); keeps SK and AK; signs out other sessions; e-mailed                                                                              | With the SK: full account. Alone: nothing (needs SK)                                                                                 |
| Secret Key (SK)            | Second secret mixed into OPAQUE and the local unlock (2SKD) | 16 bytes CSPRNG on the first device                               | In clear in each trusted device's state; Emergency Kit; device setup codes (`PPS1-`)                                                          | Only through recovery (a new SK is created). A password change keeps it                                                                                          | Alone: nothing. With the password: full account                                                                                      |
| KEK                        | Wraps the Account Key on the server                         | HKDF of the OPAQUE export key                                     | Never stored                                                                                                                                  | Changes with the password                                                                                                                                        | Equivalent to the Account Key                                                                                                        |
| Account Key (AK)           | Root of the user's key hierarchy                            | 32 bytes CSPRNG at sign-up                                        | Server: wrapped by KEK and optionally by the Recovery Key. Device: wrapped by Argon2id key; raw in extension `storage.session` while unlocked | **No rotation.** Password change and recovery re-wrap the same AK                                                                                                | Decrypt private keys, own vault keys and the stored refresh token. Changing the password does **not** help: migrate to a new account |
| Local unlock key           | Wraps AK on the device for offline unlock                   | Argon2id(opaque_password, 16-byte salt), m = 64 MiB, t = 3, p = 4 | Never stored                                                                                                                                  | New salt on each login/password change                                                                                                                           | Equivalent to AK on that device                                                                                                      |
| X-Wing key pair            | Receive sealed vault keys                                   | 32-byte seed at sign-up                                           | Private: wrapped by AK. Public: server, self-signed                                                                                           | **No rotation**                                                                                                                                                  | Open vault keys sealed to this user (shared vaults)                                                                                  |
| Ed25519 key pair           | Sign own public keys and manifests of owned shared vaults   | 32 bytes at sign-up                                               | As above                                                                                                                                      | **No rotation** (a changed key triggers a warning on members' devices)                                                                                           | Forge manifests for vaults this user owns                                                                                            |
| Vault key (VK)             | Wraps item keys and vault metadata                          | 32 bytes per vault                                                | Owned vaults: wrapped by AK. Shared: sealed to each member (X-Wing); HMAC commitment in the signed manifest                                   | `key_version + 1` on member removal or manual rotation; item keys re-wrapped, history discarded (test "re-wraps item keys on rotation without touching content") | All items of that vault                                                                                                              |
| Item key (IK)              | Encrypts one item version                                   | 32 bytes, **fresh for every version**                             | Wrapped by VK                                                                                                                                 | Implicit on every edit                                                                                                                                           | One item version                                                                                                                     |
| Attachment file key (FK)   | Encrypts one attachment                                     | 32 bytes per file                                                 | Inside the item payload                                                                                                                       | New key and id when an item moves between vaults; not on vault rotation                                                                                          | That file (ciphertext reachable only via the API by vault members)                                                                   |
| Device key                 | Signs request proofs and the login ticket (session binding) | ECDSA P-256, `extractable: false`, per device                     | Browser IndexedDB as a `CryptoKey` (protected by the browser/OS, not hardware)                                                                | Replaced when the device logs in again after "forget device"/logout; revoke from another device                                                                  | With the refresh token: that session. Alone: nothing                                                                                 |
| Refresh token              | Obtain access tokens                                        | 32 random bytes                                                   | Device: encrypted under AK. Server: SHA-256                                                                                                   | On every use; reuse of an old one revokes the session                                                                                                            | Useless without the device key                                                                                                       |
| Access token               | Authenticate API requests                                   | HMAC by `TOKEN_KEY`, 5 min                                        | Device memory                                                                                                                                 | Every 5 min                                                                                                                                                      | Useless without the device key                                                                                                       |
| Recovery Key (RK)          | Reset a forgotten password keeping the data                 | 32 bytes CSPRNG                                                   | Recovery Kit (paper/PDF). Server: AK wrapped under HKDF(RK), SHA-256 of HKDF(RK, "recovery-auth")                                             | On use (replaced automatically) or on demand with step-up; replacement is e-mailed                                                                               | Full account takeover (reset + new SK); every session revoked and the user e-mailed                                                  |
| 2FA recovery codes         | Replace the TOTP code once each                             | 10 × 12 chars                                                     | User; server keeps SHA-256                                                                                                                    | New set when TOTP is re-enabled                                                                                                                                  | Skip the second factor (password and SK still needed)                                                                                |
| TOTP seed (PaoPass login)  | Second factor                                               | 160 bits                                                          | Authenticator app; server sealed under `TOKEN_KEY`                                                                                            | Disable and re-enable TOTP                                                                                                                                       | Generate codes                                                                                                                       |
| WebAuthn credential        | Phishing-resistant second factor                            | In the authenticator                                              | Private key in the authenticator; server keeps the public key and counter                                                                     | Add/remove keys with step-up                                                                                                                                     | Pass the second factor                                                                                                               |
| Send link key              | Encrypts one Send                                           | 32 bytes CSPRNG (+ optional password, Argon2id)                   | Only in the link's `#fragment`; server keeps SHA-256 of a derived auth value                                                                  | One per Send; expires                                                                                                                                            | That Send                                                                                                                            |
| Export password (`PPX1`)   | Encrypts a vault export                                     | User-chosen; Argon2id                                             | User                                                                                                                                          | Per export                                                                                                                                                       | That export file                                                                                                                     |
| Backup passphrase (`PPB1`) | Encrypts operator D1 backups                                | Operator-chosen (≥ 12 chars); scrypt N = 2^17                     | Operator, apart from the backup file                                                                                                          | Per backup                                                                                                                                                       | Metadata and ciphertext of that backup                                                                                               |

## What can't be rotated, and what to do instead

| Key                        | Why it can't rotate                                                         | If you suspect compromise                                                                                                          |
| -------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `OPAQUE_SERVER_SETUP`      | Every OPAQUE record and KEK depends on it.                                  | Keep it (rotating locks everyone out). Revoke sessions, review logs; the Secret Key still protects records against offline attack. |
| Account Key                | No re-encryption flow for the whole hierarchy exists.                       | Create a new account, export the vault from the old one (encrypted export), import it, re-share vaults, delete the old account.    |
| X-Wing / Ed25519 key pairs | Bound to the account and pinned by other members.                           | As for the Account Key. Members will see a "key changed" warning for the new account and must compare safety numbers.              |
| Secret Key                 | Changing it requires re-registering OPAQUE; only the recovery flow does it. | If the master password is still secret, nothing leaks; if both are exposed, use the Recovery Kit (new SK) or migrate.              |

## Key-handling rules in code

- Randomness only from `crypto.getRandomValues` / Node `crypto.randomBytes` (`Math.random` banned:
  ESLint `no-restricted-properties`, Semgrep `paopass.no-math-random`).
- Every AES-GCM operation has associated data (`paopass.aes-gcm-needs-aad`).
- Symmetric keys are imported as non-extractable `CryptoKey`s where the platform allows; raw key
  buffers are zeroed after use (`packages/core/src/crypto/keys.ts`), with the caveat that
  JavaScript gives no erasure guarantee.
- Secret comparisons are constant-time (`equalBytes`, `timingSafeEqual`).
- Committed secrets are caught by gitleaks rules for Secret Keys, Recovery Keys, setup codes and
  instance secrets (`.gitleaks.toml`) in the pre-commit hook and the pipeline.
