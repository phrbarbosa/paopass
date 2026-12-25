# Your PaoPass account in five minutes

For the people in a family who use PaoPass. Whoever runs your server is called the
**administrator** here. [Em português](using-paopass.pt-BR.md).

## What you keep, and where

| What                | Where                                          | If you lose it                                                                                                                                                           |
| ------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Master password** | only in your head                              | Use your Recovery Kit (below). Nobody else can reset it, not even the administrator.                                                                                     |
| **Emergency Kit**   | printed, at home (it holds your Secret Key)    | A device where you are still signed in can make a setup code that contains your Secret Key (Settings → Security → Add a device); print it and keep it where the kit was. |
| **Recovery Kit**    | printed, somewhere else than the Emergency Kit | Make a new one in Settings → Security → Recovery Kit while you can still sign in.                                                                                        |

If you forget your master password and have no Recovery Kit, nobody can open your vault, not even
the administrator. That is deliberate: it is what keeps it safe if the server is stolen.

## Every day

- On a computer, use the **browser extension**: click it on a sign-in page and choose **Fill**, or
  press **Ctrl+Shift+L**. Its code doesn't come from the server, so it is the safest way in.
  Install it from your server's own page, `https://<your server>/extension` (also **Browser
  extension** in the side menu and in Settings). Firefox installs it with one click and keeps it up to date
  by itself. Chrome and Edge load it from a folder (**Load unpacked**, the page lists the steps);
  to update it, replace that folder's contents and click **Reload**. On that page, **Get a setup
  code for the extension** gives you a code to paste into the extension's Secret Key field, and you
  type only your master password.
- What you change in the web vault reaches the extension by itself, within seconds, while it is
  unlocked. The arrows button at the bottom of the extension syncs right away and shows when it
  last updated.
- Two-factor codes: **Authenticator** (side menu in the web vault, the tab next to **Logins** in
  the extension) shows every one-time code in the vault, like an authenticator app, each with a
  copy button. The star pins a code to the top, on every device. **Open first** makes it the
  screen you see after unlocking, on that device.
- On a phone, open the web vault (it can be installed as an app), copy the password and paste it.
- Cleaning up many logins at once: search, choose **Select**, tick them (or **All**) and **Move to
  Trash**. **Undo** right after, or restore them from the Trash for 30 days.
- Tired of typing the master password? Turn on **Unlock with a PIN** (Settings → Security in the
  web vault, Settings in the extension; each one has its own PIN). It needs the internet, and 5
  wrong PINs erase it, after which the master password unlocks as before.
- When the extension offers a login "with a similar name" for a site, **look at the address bar
  first**. Fake sites copy the names of real ones. PaoPass never fills such a suggestion by itself
  and always asks before linking a login to a new site.

## Family vaults

A vault someone shares with you is marked **Not verified** on each new device until you compare
safety numbers with that person: you can see and fill its logins, but not save into it. Open the
vault, choose **Compare safety numbers**, and call the person: they read their number in their
PaoPass extension (Settings → Your safety number), or in their web vault (Settings → Account) if
they don't use the extension. If it is the same, tick **The numbers match**. If it is different, don't save
anything there and tell the administrator: the server may have been changed. The invite link you
signed up with already confirms the person who invited you, on that first device. Signing out of a
device makes it forget its confirmations. If the browser extension can't save a new password into
such a vault, choose **Save in my personal vault instead** so it isn't lost while you arrange the
call; a password still waiting when you confirm the person is saved by itself.

The browser extension counts as a separate device. Even if you confirmed in the web vault, its
popup shows **Verify shared vaults**: open it, ask the person to read their number (best from
their own extension, Settings → **Your safety number**), tick **The numbers match** and press
**Confirm**. If it differs, press **They don't match**. If the extension can't save a changed
password there yet, choose **Save in my personal vault instead** so it isn't lost.

## A new phone or computer

On a device where you are signed in: **Settings → Security → Add a device**. It shows a code
(`PPS1-…`) and a QR code with your server, e-mail and Secret Key. Paste or scan it on the new
device, or in the extension, and type your master password.

## Forgot your master password

On the web vault's sign-in or unlock screen, **Forgot your master password?** asks for the recovery key
(`PPR1-…`) from your Recovery Kit. You choose a new master password and get a new Secret Key
(print the new Emergency Kit); every other device is signed out and two-step verification is
turned off, so set it up again. Your data stays.

## What the administrator can and can't see

- **Can't see**: your passwords, notes, cards, files, or the names of your items. Everything is
  encrypted on your device before it is sent.
- **Can see**: your e-mail, how many items and files you have, their sizes and when they changed,
  which shared vaults you are in, your e-mail aliases, your device names, and the IP address,
  country and browser of each sign-in.
- **Can** disable or delete your account at any time. Your own encrypted export is what keeps your
  passwords yours: make one now and then.
- **Could, by changing the server**, change the code of the web vault and capture what you type
  there. A changed server can't do this in the extension, because the extension's code doesn't
  come from the server. Whoever builds the extension your server hands out (the administrator, who
  has Mozilla sign the Firefox one) is trusted the same way. A changed server can't change an
  extension you already installed (it can hold back an update), but a zip or `.xpi` you download
  from it later is only what the server hands out: install from a server you have no reason to
  doubt, or ask the administrator to compare the SHA-256 on that page with their own build. You trust your administrator with this, as with keeping
  the server running.

## Take your data with you

**Settings → Import & export**:

- **Download encrypted export** (`.ppx`): every item you can read, the Trash included, and your
  attachment files up to 100 MiB in total (keep **Include attachment files** ticked; download
  larger files from each item). Sends, the activity log and account settings are not included.
  Files in vaults other people own that can't be downloaded are left out and listed after the
  export. It is protected by a password you choose and can be imported into any PaoPass server;
  someone technical can also open it without any server (`decrypt-export` in the source code).
- **Export for another password manager**: a file in Bitwarden's format, which Bitwarden and
  KeePassXC import (Proton Pass takes its logins and notes). It has no attachment files and is not
  encrypted: delete it after use.

Every export asks for your master password first.

Make an encrypted export once in a while, keep it on a USB stick with your Emergency Kit, and write
its export password on the kit.

## Security e-mails

PaoPass e-mails you when something important happens (a new device, a used Recovery Kit, a
possibly stolen session). If you never got one, ask the administrator to check that your
address is verified in Cloudflare.
