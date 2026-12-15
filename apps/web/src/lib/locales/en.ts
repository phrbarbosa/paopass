// English text for id-style keys. Every other English string is its own key.
export const en: Record<string, string> = {
  "2fa.explain": "Ask for a code from your authenticator app whenever a new device signs in to your account.",
  "2fa.prompt": "This is a new device. Enter the code from your authenticator app or a recovery code.",
  "2fa.recovery": "Keep these recovery codes somewhere safe. Each one works once if you lose your phone.",
  "2fa.scan": "Open your authenticator app (Google Authenticator, Aegis, 2FAS, Authy…), scan the code and type the 6 digits it shows.",
  "about.license": "Free software under the AGPL-3.0 license.",
  "about.verify": "To check this vault's code, compare these file hashes with your own build of the same commit (pnpm run repro):",
  "activity.chainBroken":
    "The activity log failed its integrity check: an entry was changed or removed on the server. Tell the administrator.",
  "admin.deleteWarn":
    "Their items, aliases, Sends and attachments are deleted. If they own vaults shared with others, deletion is blocked until those are handled.",
  "alias.deleteWarn": "Mail to this address will be rejected from now on. Change it first on the sites that use it.",
  "aliases.disabled": "The administrator needs to set the alias domain and Cloudflare Email Routing (see the self-hosting guide).",
  "aliases.explain":
    "Give every site its own address. Mail still arrives in your inbox; when an address starts getting spam, pause it and senders get a bounce.",
  "challenge.explain": "Checking that you're a person, not a program. This box comes from {host}; it never asks for your password.",
  "export.plainWarn": "The JSON file will contain all your passwords in plain text. Anyone who gets the file can read them.",
  "fingerprint.explain":
    "Whoever shares a vault with you, or gets one from you, compares this number with you (in person or on a call) to be sure it's really you.",
  "generator.explain": "Random passwords and passphrases are created on this device. Nothing is sent anywhere.",
  "health.breachExplain":
    "Compares your passwords with Have I Been Pwned using k-anonymity: only the first 5 characters of each password's SHA-1 hash leave this device.",
  "health.explain": "Start with the passwords at the top of the list: they protect accounts that are easiest to break into.",
  "health.whyBreached": "Attackers try leaked passwords on every site. Change it now.",
  "health.whyReused": "If one of these sites leaks, the others are exposed too.",
  "health.whyWeak": "Short or common passwords can be guessed in minutes.",
  "import.deleteFile": "Delete the exported file from your computer (and its trash): it may contain your passwords in plain text.",
  "import.explain": "The file is read and encrypted in this browser. Nothing is uploaded until it's encrypted.",
  "import.howBitwarden": "Web vault → Tools → Export vault → format .json (unencrypted).",
  "import.howBrowser": "Chrome/Edge: Settings → Passwords → Export passwords (CSV).\nFirefox: Passwords → ⋯ → Export passwords (CSV).",
  "import.howPaoPass": "In the other server: Settings → Import & export → Download encrypted export (.ppx).",
  "import.howProton":
    "In the Proton Pass web app or extension: Settings → Export. Choose ZIP; with PGP encryption is best (you'll type the passphrase here). Mobile apps can't export.",
  "import.title": "Import passwords",
  "integrity.explain":
    "Some items from the server failed the cryptographic check and were hidden. If this keeps happening, tell the administrator: the server may be compromised.",
  "invite.explain": "Invites are single-use and expire in 7 days. Each person creates their own master password; you never see it.",
  "invite.mailHint":
    "So that security alerts and e-mail aliases reach {email}: in Cloudflare, add this address under Email Routing → Destination addresses and ask them to click Cloudflare's verification e-mail. Until then, mail for them is not delivered.",
  "invite.share": "Send this link to the person (it works once, for 7 days). It's only shown now.",
  "kit.explain":
    "Your Secret Key was created on this device and never goes to the server. You need it, with your master password, to sign in on a new device. Nobody, not even the administrator, can recover it for you.",
  "kit.printExplain":
    "Keep this page somewhere safe: printed, or in a place only you can open. With your master password it is the only way to sign in on a new device.",
  "kit.recoveryNote": "Resets a forgotten master password. Works once; keep it apart from this kit if you can.",
  "kit.whereToKeep": "Printed in a drawer, in a safe, or in a file only you can open. Not in an e-mail to yourself.",
  "owner.mismatch": "Don't save anything in this vault. Tell {email} and whoever runs your server: the server may have been changed.",
  "passkey.reference": "Reference only: create a new passkey on this site",
  "recover.explain":
    "Use the recovery key (PPR1-…) from your Recovery Kit. You'll choose a new master password and get a new Secret Key; your other devices will be signed out. Your data stays intact.",
  "recovery.explain":
    "A printed key that resets your master password without losing data. The server never sees it. It works once and is replaced when used.",
  "send.explain":
    "Share a piece of text (Wi-Fi password, code, document number) through a link that expires. The key lives only in the link; the server stores only encrypted data.",
  "send.linkNote": "Copy it now: the full link isn't stored anywhere. If you set a password, send it through another channel.",
  "send.reveal": "It will be decrypted in this browser. Opening it counts as one view.",
  "setup.explain":
    "On a device where you're signed in, open Settings → Security → Add a device. Paste or scan the code: it fills in your e-mail and Secret Key. You still type your master password.",
  "setup.howto":
    "On the new device, open this server, choose “Use a setup code from another device” and scan the QR code (or paste the code). It contains your e-mail and Secret Key, never your master password.",
  "setup.showExplain": "The code contains your Secret Key. Show it only where nobody else can see the screen.",
  "share.compare":
    "Confirm with {email} (in person or on a call) that the number below is the same one they see in their PaoPass extension (Settings → Your safety number) or, if they don't use it, in the web vault (Settings → Account).",
  "share.compared": "The numbers match",
  "share.explain": "Each person gets the vault key encrypted just for them. Removing someone replaces the vault key automatically.",
  "share.nobody": "Everyone on this server already has access. Invite more people first.",
  "share.personal": "Create a vault (e.g. Family) and move items into it to share them.",
  "share.removeWarn": "The vault key will be replaced. Also change any passwords {email} has already seen.",
  "signup.passwordExplain":
    "It's the only password you'll need to remember. It never leaves this device and nobody else can reset it for you — only your Recovery Kit can, so pick something long that only you know.",
  "signup.recoveryHint": "A printed key that lets you reset the master password if you ever forget it.",
  "signup.secretKeyExplain":
    "We'll create a Secret Key on this device and mix it into your encryption. Even if someone stole the server's database and guessed your master password, they couldn't open your vault without it. You'll save it in an Emergency Kit on the next screen.",
  "vault.deleteWarn": "All items in this vault are deleted for everyone who has access. This can't be undone.",
  "vault.newExplain": "Use separate vaults to share with different people (e.g. Family, Work).",
  "vault.unverified": "Shared by {email} — not verified yet. Compare safety numbers with them to save here.",
  "vault.unverifiedRead": "Shared by {email} — not verified yet. Compare safety numbers with them to trust what you read here.",
  "owner.verifiedRead": "Verified.",
  "account.logoutWarn":
    "You'll need your master password and Secret Key to sign in here again. You'll also compare safety numbers again for vaults others share with you.",
  "webauthn.explain":
    "A security key (YubiKey, Titan) or a passkey on your phone or computer can replace the 6-digit code when a new device signs in. It can't be phished.",
  "welcome.setupExplain":
    "This server has no accounts yet. Create the owner account with the setup token printed at the end of the setup script. Lost it? On the computer you deployed from, run this to get a new one:",
  "welcome.signinHint":
    "First time here? Your Secret Key is created together with your account. Family members join through the invite link the administrator sends them.",
  "account.deleteExplain":
    "Deletes your items, aliases, Sends and attachments from this server. This can't be undone. Export first (Import & export) and keep “Include attachment files” ticked: attachments are only in an export made that way.",
  "account.deleteWarn":
    "Your items, aliases, Sends and attachments are deleted from this server. Vaults shared with you stay with their owners. You'll be signed out everywhere. If you haven't yet, export first with “Include attachment files” ticked.",
  "export.explain":
    "Downloads every item you can read, from all your vaults and the shared ones, including the Trash, with custom fields, TOTP secrets and passkeys. Attachment files are included when the box below is ticked. Not included: Sends, the activity log, signed-in devices and account settings (aliases are included as items, but their forwarding stops if this server goes away). The encrypted file opens on any PaoPass server with the password you choose.",
  "export.filesTooBig":
    "Your attachments are over the {limit} that fit in one export. Download them from each item; the export will have everything else.",
  "export.sharedSkippedOne":
    "{n} file in a vault shared with you isn't on the server and will be left out; you'll see which after the export.",
  "export.sharedSkipped":
    "{n} files in vaults shared with you aren't on the server or don't fit and will be left out; you'll see which after the export.",
  "export.leftOutOne":
    "The export is complete except for {n} file from a vault shared with you. Ask the vault's owner to fix or remove it:",
  "export.leftOut":
    "The export is complete except for {n} files from vaults shared with you. Ask the vaults' owners to fix or remove them:",
  "export.fileFailed": "Couldn't download “{file}” from “{item}”, so no export was made. Try again, or untick “Include attachment files”.",
  "export.offline":
    "An encrypted export can also be opened without any PaoPass server, with the offline decrypt-export tool in the source code (docs/crypto-spec.md §6).",
  "export.otherExplain":
    "Bitwarden-compatible JSON, which Bitwarden, Vaultwarden, Proton Pass and KeePassXC can import. Each vault becomes a folder. It is not encrypted and has no attachment files, Trash or passkeys.",
  "export.bitwardenWarn":
    "The JSON file will contain all your passwords in plain text. Anyone who gets the file can read them. Import it right away, then delete it.",
  "import.unverifiedOne":
    "The vault {names} ({items} items) was shared with whoever made this export, and they never confirmed its owner's safety number: its contents may have been planted by a malicious server. It is not imported unless you choose to.",
  "import.unverified":
    "The vaults {names} ({items} items) were shared with whoever made this export, and they never confirmed their owners' safety numbers: their contents may have been planted by a malicious server. They are not imported unless you choose to.",
  "import.unverifiedSkippedOne": "{n} item from an unverified shared vault was not imported.",
  "import.unverifiedSkipped": "{n} items from unverified shared vaults were not imported.",
  "import.filesWillUpload": "{n} attachment file(s) ({size}) will be encrypted again and uploaded with their items.",
  "import.filesNoStorage":
    "This server doesn't store attachments: the {n} file(s) ({size}) in this export won't be imported. The items will. Keep the export file to get the files back.",
  "import.filesNotRestoredOne":
    "{n} attachment file couldn't be restored (no file storage on this server, or the storage limit was reached). Keep the export file.",
  "import.filesNotRestored":
    "{n} attachment files couldn't be restored (no file storage on this server, or the storage limit was reached). Keep the export file.",
  "import.filesAmbiguousOne":
    "{n} attachment file in this export is claimed by more than one item (someone may have copied its record into another item), so it was attached to none. It is still in the export file: keep it, and get the file with the offline decrypt-export tool (--files puts it in _ambiguous/).",
  "import.filesAmbiguous":
    "{n} attachment files in this export are claimed by more than one item (someone may have copied their records into other items), so they were attached to none. They are still in the export file: keep it, and get the files with the offline decrypt-export tool (--files puts them in _ambiguous/).",
  "export.duplicateOne":
    "{n} item references a file that belongs to another item (someone may have copied its record). The file is in the export with the item it belongs to; this reference was left out:",
  "export.duplicate":
    "{n} items reference files that belong to other items (someone may have copied their records). Each file is in the export with the item it belongs to; these references were left out:",
  "export.bitwardenUnverified":
    "Their owner's safety number was never compared on this device, so their contents may have been planted by a malicious server, and this format can't mark them.",
  "ext.explain":
    "The extension suggests and fills in your logins on the sites you visit. Its code is installed on your computer instead of coming from {host} each time, which makes it the safest way to open your vault on a computer.",
  "ext.firefox":
    "Firefox first asks whether this site may install add-ons: let it continue, then click Add. From then on the extension updates itself from this server, and only with versions Mozilla signed for this same extension.",
  "ext.firefoxUnsigned":
    "The Firefox package on this server isn't signed by Mozilla, so Firefox won't install it. Whoever runs the server needs to run pnpm run provision-extension again, without --no-sign.",
  "ext.chrome1": "Unzip it into a folder that will stay where it is, for example Documents/PaoPass extension.",
  "ext.chrome2": "Open chrome://extensions (Chrome) or edge://extensions (Edge) and turn on Developer mode.",
  "ext.chrome3": "Click Load unpacked and choose that folder. Then pin PaoPass to the toolbar (the puzzle-piece icon).",
  "ext.chromeUpdate":
    "Chrome and Edge don't update it on their own (the extension tells you when this server needs a newer one). Download the new zip, replace the contents of the same folder and click Reload on the extension. Loading it from another folder makes a new extension that starts signed out.",
  "ext.installed":
    "Pin it to the toolbar (the puzzle-piece icon → PaoPass). Then get a setup code below and paste it into the extension's Secret Key field: you type only your master password.",
  "ext.none": "Whoever runs this server hasn't published the extension here yet. On the computer they deploy from, they run:",
  "ext.verify":
    "These hashes come from this server, so on their own they prove nothing. To check the Chrome and Edge package, build the same commit yourself: this command prints the SHA-256 it must have.",
  "ext.dirty": "This build had uncommitted changes, so nobody else can rebuild it exactly. Ask whoever runs this server.",
  "ext.verifyFirefox":
    "Firefox checks Mozilla's signature itself, and only updates the add-on with this ID from a package Mozilla signed for it.",
  "extension.offer": "On a computer, the browser extension fills in your logins, and its code can't be changed by the server.",
  "ext.setupCode":
    "Paste the code into the extension's Secret Key field: it fills in this server, your e-mail and your Secret Key, and you type only your master password. The code contains your Secret Key, so show it only where nobody else can see the screen.",
  "ext.setupSignedOut":
    "Signed in to the web vault on this computer? Sign in here and get a setup code for the extension. Or type your e-mail, master password and Secret Key (from your Emergency Kit) in the extension.",
  "pin.explain":
    "Unlock this device with a 6-digit PIN instead of the master password, also after closing the browser. The PIN needs an internet connection; without one, use the master password.",
  "pin.rules":
    "The server keeps half of the key and erases it after 5 wrong PINs; then only the master password unlocks. Each device (this browser, the extension) has its own PIN.",
};
