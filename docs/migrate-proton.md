# Migrating from Proton Pass

The import runs entirely in your browser: the export file is parsed and encrypted locally
before anything is uploaded.

## 1. Export from Proton Pass

Use the Proton Pass **web app, browser extension or Windows app** (the mobile apps cannot
export): **Settings → Export**.

- **Recommended: ZIP, encrypted with PGP.** Choose a passphrase; you'll type it into PaoPass.
- ZIP (unencrypted) and CSV also work. CSV loses custom fields, cards, identities and passkeys.
- Tick "include attachments" if you have them (see _Limitations_).

## 2. Import into PaoPass

Web vault → **Import** → choose the file. PaoPass shows a preview: number of items per type,
items that were in Proton's trash, and warnings. Choose:

- **Keep the original vaults** (default): each Proton vault becomes a PaoPass vault; Proton's
  "Personal" goes into your PaoPass "Personal".
- **Put everything in** one vault.

Items that were in Proton's trash land in PaoPass's trash.

## What carries over

| Proton Pass                                                         | PaoPass                                 |
| ------------------------------------------------------------------- | --------------------------------------- |
| Login (username, e-mail, password, URLs, TOTP, notes)               | Login, all fields                       |
| Extra fields (text, hidden, TOTP, date)                             | Custom fields of the same kind          |
| Pinned                                                              | Favorite                                |
| Credit card (incl. PIN)                                             | Card                                    |
| Identity (all sections, incl. passport/SSN/license, extra sections) | Identity + labelled custom fields       |
| Note, Wi-Fi, SSH key, custom item (with sections)                   | Same types                              |
| Alias                                                               | Alias item with the address (see below) |
| Passkeys                                                            | Reference only (see below)              |

## Limitations (and what to do)

- **Passkeys**: Proton Pass does not export passkey private keys in a portable format.
  PaoPass keeps a reference (site and username) so you know which sites to revisit; add a new
  passkey there.
- **Proton aliases keep working only while your Proton account exists.** They are imported
  as alias items so you have the list; for each one, switch the site to a PaoPass alias (or
  your real address) before closing the Proton account.
- **Attachments are not imported yet**: they are detected and counted. Download them from
  Proton Pass and add them to the items by hand (item → Attachments) before you close your
  Proton account.

## Suggested cut-over

1. Import, then check the counts in the preview against Proton.
2. Install the PaoPass extension and use it for two weeks, keeping Proton as a read-only
   fallback (disable Proton's autofill to avoid conflicts).
3. Move alias-protected accounts to PaoPass aliases.
4. Delete the export file (it contains your passwords in clear if unencrypted), then close
   the Proton account.
