# Incident response runbook (operators)

For whoever runs a PaoPass instance. It assumes the deployment from `docs/self-host.md`: commands
run from `apps/server/`, the instance config is `wrangler.production.jsonc`, and the D1 database
is called `paopass` (replace it if you chose another name). To report a vulnerability in PaoPass
itself, see [SECURITY.md](../../SECURITY.md).

Two facts shape every response:

1. **The server never holds vault plaintext or keys.** An incident on the server side is about
   availability, metadata, account takeover via the API, and (for the web vault) malicious code
   served to browsers. It is never "the server's copy of the passwords leaked".
2. **Never rotate `OPAQUE_SERVER_SETUP`**, whatever happened. Every registration record and every
   user's key-encryption key depend on it; a new value means nobody can log in, re-authenticate,
   change their password or create a Recovery Kit, and data can only be rescued from trusted devices
   or Recovery Kits. If it was disclosed, the Secret Key still protects every account against offline
   guessing. See [key-management.md](key-management.md#opaque_server_setup).

Shorthand used below:

```sh
cd apps/server
export CFG="-c wrangler.production.jsonc"
sql() { npx wrangler d1 execute DB --remote $CFG --command "$1"; }
NOW="CAST(strftime('%s','now') AS INTEGER) * 1000"   # timestamps in D1 are milliseconds
```

## Detection sources

| Source                        | What it shows                                                                                                                                                                          | How to read it                                                                                              |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Alert e-mails (to users)      | New-device login, refresh-token reuse (possible token theft), Recovery Kit used/replaced, master password changed, two-factor turned off, device revoked, account disabled, made admin | Requires `ALERT_FROM` and verified destinations in Email Routing. Ask users to forward anything unexpected. |
| Activity log (per user)       | Every security event with time, device, IP, country, user agent; hash-chained                                                                                                          | Settings → Activity in the web vault (verifies the chain against the device's pin) or SQL below             |
| Activity-chain verification   | Edited, deleted or truncated history relative to what a device saw before                                                                                                              | Shown in Settings → Activity; a broken chain is an incident on its own                                      |
| Integrity warnings in clients | Rollback, undecryptable item, invalid/rolled-back manifest, changed signing key, changed vault owner, invalid vault key                                                                | Shown in the client; indicate a misbehaving server or tampering with D1                                     |
| `ratelimit.hit` events        | First refusal per limit and window (login, 2FA, re-auth, recovery, Send, alias, invite)                                                                                                | SQL below                                                                                                   |
| Workers observability         | Invocations, errors, `console.error`/`warn` output                                                                                                                                     | Cloudflare dashboard → Workers → paopass → Logs, or `npx wrangler tail $CFG --format pretty`                |
| Cloudflare account audit log  | Logins to the Cloudflare account, API token creation, deployments, secret changes, DNS/Email Routing changes                                                                           | Dashboard → Manage account → Audit log                                                                      |
| Health endpoint               | `ok: false` means the instance is misconfigured (missing/short secrets, non-https origin)                                                                                              | `curl -s https://<host>/api/v1/health`                                                                      |

Useful queries:

```sh
# last 24 h of security events, all users (user_id NULL = instance-level events)
sql "SELECT a.id, datetime(a.at/1000,'unixepoch') AS t, u.email, a.event, a.ip, a.country, a.detail
     FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
     WHERE a.at > $NOW - 86400000 ORDER BY a.id DESC LIMIT 300"

# events that usually matter
sql "SELECT datetime(at/1000,'unixepoch') AS t, user_id, event, ip, country, detail FROM audit_log
     WHERE event IN ('session.refresh_reuse','recovery.used','password.changed','2fa.disabled','webauthn.removed',
                     'twofa.recovery_code_used','login.2fa_failure','admin.role_changed','admin.user_deleted',
                     'user.disabled','recovery.set','device.new','ratelimit.hit')
     ORDER BY id DESC LIMIT 300"

# broken links in any user's chain (checks links only; hashes are recomputed by the client, packages/core audit-chain.ts)
sql "SELECT a.user_id, a.id FROM audit_log a
     JOIN audit_log b ON b.id = (SELECT MAX(c.id) FROM audit_log c WHERE c.user_id IS a.user_id AND c.id < a.id)
     WHERE a.hash IS NOT NULL AND b.hash IS NOT NULL AND a.prev_hash != b.hash"
```

The oldest surviving row of a chain has a non-empty `prev_hash` once rows older than 365 days are
purged; that is expected.

## Triage

| Severity | Examples                                                                                                                                                                                                                                 | Act within |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| Critical | Unknown deployment or secret change on the Cloudflare account; web vault serving code that doesn't match a release; a member reports that an owner's safety number doesn't match; owner or admin account takeover; `TOKEN_KEY` disclosed | now        |
| High     | A user's account used from an unknown device; `session.refresh_reuse`; unexpected `recovery.used` or `password.changed`; broken activity chain; leaked D1 export                                                                         | hours      |
| Medium   | Sustained `ratelimit.hit` on one account; repeated `login.2fa_failure`; quota exhaustion (instance unavailable)                                                                                                                          | 1 day      |
| Low      | Isolated failed logins; spam to an alias                                                                                                                                                                                                 | routine    |

Questions to answer first: _Which accounts? Since when? Which component: one user's device, an
account, the Worker code, the Cloudflare account? Is it still happening?_

## Preserve evidence

Before changing anything (it takes a minute):

```sh
npx wrangler d1 time-travel info DB $CFG                 # note the current bookmark: you can return to this exact state
npx wrangler d1 export DB --remote $CFG --output incident-$(date +%F-%H%M).sql   # contains e-mails/IPs: encrypt it
npx wrangler deployments list $CFG                      # which versions were deployed, when, by whom
npx wrangler secret list $CFG                           # secret names only (values can't be read)
```

Export the Cloudflare audit log for the period. Encrypt the SQL export (e.g. with
`scripts/backup.mjs`'s format or `age`/`gpg`) and delete the plaintext.

## Containment

### Revoke sessions

```sh
# one user (immediate: every API request checks the session)
sql "UPDATE sessions SET revoked_at = $NOW WHERE user_id = (SELECT id FROM users WHERE email = 'user@example.com') AND revoked_at IS NULL"
# everyone (all devices must log in again with password + Secret Key; trusted devices skip 2FA)
sql "UPDATE sessions SET revoked_at = $NOW WHERE revoked_at IS NULL"
```

Rotating `TOKEN_KEY` does **not** end sessions (refresh tokens are independent of it); use the
statements above.

### A user's account or device is compromised

1. In the web vault, the user (or you) revokes the device: Settings → Security → Signed-in devices → Sign out (needs the
   master password). If the user can't, disable the account: Settings → Family & invites → Disable
   (admins and owner; step-up required). This ends all its sessions immediately.
2. SQL fallback (e.g. the owner account itself, which no one can disable through the UI):
   ```sh
   sql "UPDATE users SET disabled_at = $NOW WHERE email = 'user@example.com'"
   sql "UPDATE sessions SET revoked_at = $NOW WHERE user_id = (SELECT id FROM users WHERE email = 'user@example.com') AND revoked_at IS NULL"
   sql "UPDATE devices SET revoked_at = $NOW WHERE id = '<device id from the activity log>'"
   ```
3. Decide with the user what the attacker had:
   - **Session only** (stolen token): useless without the device key; revocation is enough.
   - **Master password, but not the Secret Key**: change the master password.
   - **Master password and Secret Key, or an unlocked device**: assume every item they could see is
     exposed. Changing the master password does not change the Account Key. If the attacker may have
     had the Account Key (unlocked session, malware, malicious web vault), create a new account,
     import an encrypted export, re-share vaults, delete the old account; and change the passwords
     stored in the vault, starting with e-mail and banking.
4. If the account is in shared vaults, the vault owners should remove and re-add it, which rotates
   the vault key (or remove it for good).
5. Re-enable when done: Settings → Family & invites, or `UPDATE users SET disabled_at = NULL …`.

### Malicious or compromised admin

The owner demotes the admin (Settings → Family & invites → role) and disables the account. SQL
fallback: `sql "UPDATE users SET role = 'member' WHERE email = 'admin@example.com'"`. Review what
they did:

```sh
sql "SELECT datetime(at/1000,'unixepoch'), event, detail FROM audit_log
     WHERE user_id = (SELECT id FROM users WHERE email = 'admin@example.com')
       AND (event LIKE 'admin.%' OR event IN ('invite.created','invite.revoked','user.disabled','user.enabled'))
     ORDER BY id DESC"
sql "DELETE FROM invites WHERE used_at IS NULL"      # cancel every pending invite
```

Admins cannot read vaults; check for invited accounts you don't recognise and accounts they
deleted (deletion removes the member's personal vault: restore from that member's export, or D1
Time Travel, see [backup-restore.md](backup-restore.md)).

### `BOOTSTRAP_TOKEN` still set or leaked

```sh
npx wrangler secret list $CFG
npx wrangler secret delete BOOTSTRAP_TOKEN $CFG
sql "SELECT email, role, datetime(created_at/1000,'unixepoch') FROM users ORDER BY created_at LIMIT 3"   # is the owner you?
```

After the first account exists the token is refused anyway; if the owner isn't you, the instance
was taken over at setup: delete the D1 data and start again.

### `TOKEN_KEY` disclosed

Follow "rotation without the old value" in [key-management.md](key-management.md#token_key): new
`TOKEN_KEY`, no `TOKEN_KEY_PREVIOUS`, remove TOTP (`DELETE FROM twofa`) so users re-enrol with new
seeds, revoke all sessions, notify TOTP users.

### A safety number doesn't match

A member pressed **They don't match** (web vault or extension) and told you.

1. On a call, the owner reads Settings → Account → Safety number, preferably in the extension
   (Settings → Your safety number), whose code doesn't come from the server. The member reads the
   number in the Verify dialog (web) or the Shared vaults view (extension) and checks the e-mail
   shown is the owner's.
2. Have the member compare again from a second device. A match there points to the first
   device's stored pins, not to the server.
3. If the numbers still differ, the server is presenting keys the owner didn't make: nobody
   confirms, and nobody saves in that vault; items that appear there may be the server's.
4. Preserve evidence (above) and follow [Bad or malicious deployment](#bad-or-malicious-deployment)
   and [Cloudflare account compromise](#cloudflare-account-compromise): `wrangler deployments
list`, the Cloudflare audit log, recent D1 changes to that user's public keys.

### Bad or malicious deployment

```sh
npx wrangler deployments list $CFG
npx wrangler rollback <version-id> $CFG --message "incident: rollback to known-good"
npx wrangler secret list $CFG          # confirm the expected secrets are still there
```

A rollback restores Worker code and configuration only; it does not undo D1 changes or
migrations. If you can't trust any recent version, redeploy from a verified checkout:

```sh
git fetch --tags && git checkout <known-good tag or commit> && pnpm install --frozen-lockfile
pnpm --filter @paopass/server run deploy
```

Until the first tagged release, "known good" is a commit you verified yourself. Check what
browsers are being served against a release tarball or, without one, against your own
reproducible build of the same commit and brand (`pnpm run repro` writes it to
`reports/repro/run1/web`). From the repository root:

```sh
mkdir -p rel && tar -xzf paopass-web-<tag>.tar.gz -C rel     # or skip this and use reports/repro/run1/web
pnpm run verify-served https://pass.example.com rel        # every file in build-info.json, the JS bundles included
```

It prints `DIFFERS` or `MISSING` for each file that doesn't match and exits non-zero; a
`build-info.json` without a file list is refused rather than read as a match
(`scripts/lib/verify-served.test.mjs` checks this against a tampered bundle).

This only proves what _you_ were served; a malicious server can target individual users. If the
web vault served foreign code, treat every user who unlocked in the web vault during that window as
"master password and Secret Key exposed" (above), and recommend the extension.

### Cloudflare account compromise

1. Secure the account: change the password, enforce hardware-key 2FA, remove unknown members,
   revoke every API token and the Wrangler OAuth sessions, check account e-mail.
2. Review the audit log for deployments, secret changes, new Workers, DNS, routes, custom domains,
   Email Routing rules (catch-all pointing elsewhere), R2 API tokens.
3. Redeploy from a verified checkout (above). Do not trust the running version.
4. `TOKEN_KEY` must be considered disclosed (rotate, above). `OPAQUE_SERVER_SETUP` too, but **keep
   it** (see the top of this page).
5. Check data: integrity warnings in clients and activity chains. Restore from an off-site backup
   if data was deleted.
6. Notify users: anyone who used the web vault during the window as in "bad deployment".

### Instance unavailable (quota exhaustion, DoS)

Trusted devices keep unlocking and reading offline. Identify the source with `wrangler tail` or
`ratelimit.hit` events; add a Cloudflare WAF or rate-limiting rule on `/api/v1/auth/*` and
`/api/v1/public/*`; free quotas reset daily (UTC).

### Leaked backup or D1 export

Contents: e-mails, IPs, metadata and ciphertext. Vault contents remain protected by each user's
password and Secret Key. Tell users their metadata leaked; nothing needs rotating for vault
confidentiality. If the leaked file was a plaintext `wrangler d1 export`, encrypt future ones
(`pnpm run backup`).

### A secret was committed to git

gitleaks blocks this in the pre-commit hook and the pipeline (rules for Secret Keys, Recovery Keys,
setup codes and instance secrets in `.gitleaks.toml`). If one got through: a user's Secret Key or
setup code → the user changes the master password (the Secret Key alone is not enough to log in);
a Recovery Key → replace the Recovery Kit; `TOKEN_KEY` → rotate; `OPAQUE_SERVER_SETUP` → keep,
remove from history, see above. Rewriting history does not un-leak a pushed secret.

## Recovery

- Restore data only with the procedure in [backup-restore.md](backup-restore.md) (it includes
  revoking sessions after a restore).
- Re-enable accounts, re-issue invites, confirm `GET /api/v1/health` is `ok: true`.
- Ask users to open Settings → Activity on a device they trust, so the chain is verified and
  re-pinned.

## Notifying users

Tell affected users within 72 hours of confirming an incident, sooner if they must act. Be
specific about what could and could not be exposed. A template:

> **What happened**: on `<date>` `<short description>`.
> **What was exposed**: `<e.g. your e-mail address and login IP addresses>` / `<nothing from your vault: it is encrypted on your devices>`.
> **What you should do**: `<e.g. sign in again; change your master password; re-enable two-factor; check Settings → Activity and Devices; change the passwords stored in the vault>`.
> **What we did**: `<containment steps>`.
> **Questions**: `<contact>`.

Personal data in PaoPass (e-mails, IPs) may fall under data-protection law (LGPD, GDPR, …);
check whether you must also notify an authority.

If the incident reveals a vulnerability in PaoPass, report it privately (SECURITY.md) before
publishing details.

## Post-incident review

Within two weeks, write down (blameless):

- Timeline: first signal, detection, containment, recovery.
- Root cause and why existing controls didn't stop or detect it sooner.
- Impact: accounts, data classes ([assets.md](assets.md)), duration.
- What worked in this runbook and what was missing.
- Actions with owners and dates; update [risk-register.md](risk-register.md) and this runbook.
