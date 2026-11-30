# Backup and restore

What to back up for a PaoPass instance, how, how to restore, and how to rehearse it. `wrangler`
commands run from `apps/server/` with the instance config `wrangler.production.jsonc` and name
the database by its binding, `DB`, so they work whatever name you chose. `pnpm run backup` runs
from the repository root and writes to `backups/` there (`../../backups/` from `apps/server/`).

## What makes up an instance

| Component                                   | Needed to restore?                        | How to back it up                                                                            |
| ------------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------- |
| D1 database                                 | Yes                                       | Time Travel (automatic) + encrypted export (`pnpm run backup`)                               |
| R2 bucket `paopass-files`                   | Yes, if attachments are enabled           | S3-compatible copy (rclone)                                                                  |
| `OPAQUE_SERVER_SETUP`                       | **Yes. Without it nobody can log in.**    | Offline copy made at setup time ([key-management.md](key-management.md#opaque_server_setup)) |
| `TOKEN_KEY`                                 | For TOTP seeds only                       | Offline copy; without it TOTP users must re-enrol                                            |
| Instance domain (`INSTANCE_ORIGIN`)         | **Yes. Must stay the same.**              | Keep the domain                                                                              |
| `wrangler.production.jsonc`                 | Convenient                                | Copy it (no secrets inside)                                                                  |
| `apps/extension/.gecko-id`, `.sign-counter` | For Firefox users                         | Copy them: Firefox only updates an add-on from a build with the same ID                      |
| Durable Object storage                      | No (rate-limit counters, used ticket ids) | —                                                                                            |
| Users' devices                              | Independent copies                        | Each user's encrypted export (Settings → Import & export)                                    |

The instance origin is bound into every OPAQUE registration (crypto-spec §3.3) and is the
WebAuthn relying party, so **a restore onto a different domain makes every login fail**, even with
the correct database and secrets. Moving domains needs every user to re-register; it is not a
restore.

## What a backup contains

A D1 export holds every table in [assets.md](assets.md#server-d1-database-db): ciphertext (items,
history, wrapped keys, sealed vault keys, Sends), and metadata in clear: e-mail addresses, alias
addresses and destinations, IP addresses, countries and user agents from the activity log, device
names, sizes, timestamps, vault membership, OPAQUE records, hashes of refresh tokens and invite
codes, TOTP seeds sealed under `TOKEN_KEY`. It contains no master passwords, Secret Keys or
decryption keys: someone holding the backup cannot read any vault without the user's master
password **and** Secret Key. It is still personal data, so keep it encrypted.

An R2 copy holds only encrypted attachment segments; the file keys live inside the encrypted
items.

## D1 Time Travel (point-in-time recovery)

D1 keeps point-in-time history automatically: **7 days on the Workers Free plan** (30 days on
paid plans). It is the fastest way back from a bad migration, a mistaken deletion or tampering, as
long as you notice within the window.

```sh
npx wrangler d1 time-travel info DB -c wrangler.production.jsonc                           # current bookmark (note it first)
npx wrangler d1 time-travel info DB --timestamp=2026-11-28T09:00:00Z -c wrangler.production.jsonc
npx wrangler d1 time-travel restore DB --timestamp=2026-11-28T09:00:00Z -c wrangler.production.jsonc
npx wrangler d1 time-travel restore DB --bookmark=<bookmark noted before> -c wrangler.production.jsonc   # undo
```

A restore replaces the whole database in place. Read [After any restore](#after-any-restore)
before running it.

## Encrypted off-site export (`pnpm run backup`)

Time Travel lives in the same Cloudflare account it protects. Keep an off-site copy too.

```sh
pnpm run backup                                   # from the repository root
# → backups/paopass-<timestamp>.sql.ppb  (asks for a passphrase of at least 12 characters, twice)
```

`scripts/backup.mjs` runs `wrangler d1 export --remote`, gzips the SQL, encrypts it with
AES-256-GCM under a key derived from the passphrase with scrypt (N = 2^17, r = 8, p = 1), writes
the `PPB1` file with mode 600 and deletes the temporary plaintext export. Nothing is sent anywhere.
`backups/` is gitignored. Keep the passphrase apart from the file (e.g. in your vault **and** on
paper: if the instance is gone, so is your vault).

To decrypt: `pnpm run backup --decrypt backups/paopass-<timestamp>.sql.ppb` writes
`…sql.ppb.sql` (mode 600). Delete the plaintext when done.

Without the script, `npx wrangler d1 export DB --remote --output paopass-$(date +%F).sql
-c wrangler.production.jsonc` gives the same SQL **unencrypted**; encrypt it yourself.

## R2 attachments

Workers can't snapshot R2. Copy the bucket with any S3-compatible tool; with rclone:

1. Dashboard → R2 → Manage API tokens → create a token with **Object Read** on `paopass-files`
   only (a separate read-write token is needed only for a restore).
2. Configure and copy:

```sh
rclone config create paopass-r2 s3 provider=Cloudflare \
  access_key_id=<key id> secret_access_key=<secret> \
  endpoint=https://<account id>.r2.cloudflarestorage.com
rclone copy paopass-r2:paopass-files ./backups/files-$(date +%F) --checksum
```

Take the R2 copy **right after** the D1 export. Attachment ids are never reused, so a copy taken
slightly later is a superset; objects without a database row are harmless and are deleted by the
daily job after a restore. An object missing from the copy means that attachment can't be
downloaded after the restore (the item itself is intact).

## Per-user exports

Each user can export encrypted (`PPX1`, Argon2id + AES-256-GCM) from Settings → Import & export
and import it into any PaoPass instance. This is the only backup that survives the loss of
`OPAQUE_SERVER_SETUP` or the domain, and the only one a user controls. Recommend a monthly export
kept offline.

What an export holds (exact schema in [crypto-spec §6](../crypto-spec.md#6-exports)):

- every item the user can read, in their own vaults and the vaults shared with them, Trash
  included, with custom fields, TOTP secrets and passkeys;
- the **attachment files** only when "Include attachment files" is ticked (the default when
  there are any). They are downloaded and decrypted on the device and go inside the export. One
  export holds at most 100 MiB of attachments; above that the box is disabled and files must be
  downloaded from each item. An export made without the box, or before this option existed, has
  the attachment names but **not the files**;
- **not** included: Sends, the activity log, signed-in devices, two-factor and account settings.
  Aliases come as items (address and note), but their forwarding lives on the server and stops
  with it.

On import, attachment files are encrypted again under new keys and uploaded when the target
server has attachment storage (R2); otherwise the items are imported and the UI says how many
files were not.

An encrypted export opens **without any PaoPass server**: `pnpm decrypt-export <file.ppx>
[--out file.json] [--files dir]` (scripts/decrypt-export.mjs) is a self-contained reimplementation
of §6 on `node:crypto`, offline. Users leaving PaoPass can also download "Bitwarden-compatible
JSON (unencrypted)", which Bitwarden, Vaultwarden, Proton Pass and KeePassXC import (no
attachment files, Trash or passkeys in that format).

## Restore procedures

### A. Recent mistake on a running instance

Use Time Travel to a timestamp just before the mistake. Then [after any restore](#after-any-restore).

### B. Database lost or older than the Time Travel window

1. Decrypt the newest backup: `pnpm run backup --decrypt backups/paopass-<timestamp>.sql.ppb`.
2. Create an empty database: `npx wrangler d1 create paopass-restore`.
3. In `wrangler.production.jsonc`, point the `DB` binding at it (`database_name`, `database_id`).
4. Load the export (it contains the schema and the `d1_migrations` table):
   `npx wrangler d1 execute DB --remote --file ../../backups/paopass-<timestamp>.sql.ppb.sql -c wrangler.production.jsonc`
   (from `apps/server/`; `DB` now points at `paopass-restore`).
5. Apply any newer migrations: `npx wrangler d1 migrations apply DB --remote -c wrangler.production.jsonc`
   (or `pnpm --filter @paopass/server run db:migrate`, which targets the `DB` binding).
6. Restore R2 if needed (`rclone copy ./backups/files-<date> paopass-r2:paopass-files` with a
   read-write token).
7. Deploy: `pnpm --filter @paopass/server run deploy`.

### C. Cloudflare account lost (rebuild elsewhere)

You need: the D1 backup and its passphrase, the R2 copy, the offline copy of
`OPAQUE_SERVER_SETUP` (and `TOKEN_KEY`), and the **same domain** moved to the new account.
Upload the saved secrets **before** running the setup script: setup only generates secrets when
`OPAQUE_SERVER_SETUP` is missing, and generated ones would lock every restored account out. From
`apps/server`, logged in to the new account (`npx wrangler login`), with the saved
`instance-secrets-<host>.json` (values go through stdin, never the command line; wrangler creates
the Worker if needed):

```sh
node -p 'require("/path/to/instance-secrets-<host>.json").OPAQUE_SERVER_SETUP' | npx wrangler secret put OPAQUE_SERVER_SETUP
node -p 'require("/path/to/instance-secrets-<host>.json").TOKEN_KEY' | npx wrangler secret put TOKEN_KEY
```

Then run the setup script (it reports "Secrets already exist; keeping them") and follow B from
step 2. Without `OPAQUE_SERVER_SETUP`, users must recover with their Recovery Kits (the
recovery flow re-registers under the new setup) or start new accounts from their own exports.

## After any restore

A restore brings back the **old security state** together with the old data:

- Sessions and devices revoked after the restore point are live again, and old refresh tokens work.
  Revoke everything:
  `npx wrangler d1 execute DB --remote -c wrangler.production.jsonc --command "UPDATE sessions SET revoked_at = CAST(strftime('%s','now') AS INTEGER) * 1000 WHERE revoked_at IS NULL"`.
- Users who changed their master password, Recovery Kit or second factor after the restore point
  are back to the **previous** credentials (their devices hold the new local unlock). Tell them;
  they log in with the old password and change it again; a replaced Recovery Kit is valid again.
- Members removed from shared vaults after the restore point are members again; owners must remove
  them again (which rotates the key).
- Clients that saw newer item, manifest or key versions show integrity warnings ("rollback"), and
  activity chains pinned after the restore point are reported as broken. That is the tamper
  detection working; explain it to users and re-apply lost changes.
- The daily job deletes R2 objects that have no database row (after a 1-hour grace). Restore D1
  first, then R2; or remove the cron trigger from `wrangler.production.jsonc` and deploy until the
  restore is complete.

## Restore drills

| Drill              | How often    | Steps                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Proves                                        |
| ------------------ | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Backup readability | Every backup | Decrypt the file; check the SQL contains the `CREATE TABLE` statements and your `users` rows. Delete the plaintext.                                                                                                                                                                                                                                                                                                                                                                                                 | Passphrase and file are good                  |
| Data restore       | Quarterly    | Load the decrypted SQL into a local database (`npx wrangler d1 execute DB --local --file …`) and compare `SELECT COUNT(*)` of `users`, `items`, `attachments` with production; spot-check that every `attachments.id` exists in the R2 copy.                                                                                                                                                                                                                                                                        | Backup completeness                           |
| Full procedure     | Yearly       | In a **separate Cloudflare account** (free) and a **separate clone** of the repository, never your production account or checkout: setup uses the Worker `paopass` and bucket `paopass-files` in whichever account you are logged in to, and writes `wrangler.production.jsonc` in the clone. Run `npx wrangler whoami` first, then setup with its own domain (e.g. `drill.example.com`), create an account and items, back up D1 + R2, empty that account's database and bucket, restore with procedure B, log in. | You can execute B under pressure              |
| Secrets custody    | Yearly       | Check that the offline copies of `OPAQUE_SERVER_SETUP` and `TOKEN_KEY` exist and are readable. Cloudflare never shows secret values, so the only end-to-end test is the full-procedure drill done with copies kept the same way.                                                                                                                                                                                                                                                                                    | The restore isn't blocked by a missing secret |

A local database can't be used to log in with production accounts: the local origin differs from
`INSTANCE_ORIGIN`, which is bound into every OPAQUE record. Data checks work; login checks need the
throwaway-instance drill.

## RPO and RTO for a family

| Scenario                            | RPO (data you can lose)                                                                            | RTO (time to recover)                         |
| ----------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Mistake noticed within 7 days       | Minutes (Time Travel)                                                                              | Minutes                                       |
| Database lost, older than 7 days    | Since the last `pnpm run backup`                                                                   | 1–2 hours                                     |
| Cloudflare account lost             | Since the last off-site D1 + R2 copy                                                               | Half a day (new account, DNS, setup, restore) |
| `OPAQUE_SERVER_SETUP` lost, no copy | Nothing for users with a Recovery Kit or an export; everything for others without a trusted device | Per user                                      |

Suggested baseline: weekly `pnpm run backup` and R2 copy kept off-site (an encrypted external
drive or a second cloud), monthly per-user encrypted exports, and the yearly drill. A family whose
vault changes daily can run the backup from a cron job on a home machine (the script asks for the
passphrase interactively, so wrap it accordingly, or rely on Time Travel for the last 7 days).
