# Your PaoPass account in five minutes

For the people in a family who use PaoPass. Whoever runs your server is called the
**administrator** here. [Em português](using-paopass.pt-BR.md).

## What you keep, and where

| What                | Where                                          | If you lose it                                                                                         |
| ------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| **Master password** | only in your head                              | Use your Recovery Kit (below). Nobody else can reset it, not even the administrator.                   |
| **Emergency Kit**   | printed, at home (it holds your Secret Key)    | Any device where you are signed in can show your Secret Key again: Settings → Security → Add a device. |
| **Recovery Kit**    | printed, somewhere else than the Emergency Kit | Make a new one in Settings → Security → Recovery Kit while you can still sign in.                      |

Without the master password, the Secret Key and a Recovery Kit, your vault can't be opened by
anyone. That is deliberate: it is what keeps it safe if the server is stolen.

## Every day

- On a computer, use the **browser extension**: click it on a sign-in page and choose **Fill**,
  or press **Ctrl+Shift+L**. Its code doesn't come from the server, so it is the safest way in.
- On a phone, open the web vault (it can be installed as an app), copy the password and paste it.
- When the extension offers a login "with a similar name" for a site, **look at the address bar
  first**. Fake sites copy the names of real ones. PaoPass never fills such a suggestion by itself
  and asks before linking a login to a different site.

## A new phone or computer

On a device where you are signed in: **Settings → Security → Add a device**. It shows a code
(`PPS1-…`) and a QR code with your server, e-mail and Secret Key. Paste or scan it on the new
device, or in the extension, and type your master password.

## Forgot your master password

On the sign-in or unlock screen, **Forgot your master password?** asks for the recovery key
(`PPR1-…`) from your Recovery Kit. You choose a new master password and get a new Secret Key
(print the new Emergency Kit); every other device is signed out and two-step verification is
turned off, so set it up again. Your data stays.

## What the administrator can and can't see

- **Can't see**: your passwords, notes, cards, files, or the names of your items. Everything is
  encrypted on your device before it is sent.
- **Can see**: your e-mail, how many items you have and when they changed, which shared vaults
  you are in, your e-mail aliases, and the IP address and browser of each sign-in.
- **Could, by changing the server**, change the code of the web vault and capture what you type
  there. The extension doesn't have this problem. You trust your administrator with this, as with
  keeping the server running.

## Take your data with you

**Settings → Import & export**:

- **Encrypted export** (`.ppx`): everything, attachments included, under a password you choose.
  It can be imported into any PaoPass server, or opened on a computer without any server.
- **Export for another password manager**: a file Bitwarden, Proton Pass and KeePassXC can
  import. It is not encrypted: delete it after use.

Make an encrypted export once in a while and keep it with your Emergency Kit.

## Security e-mails

PaoPass e-mails you when something important happens (a new device, a used Recovery Kit, a
possibly stolen session). If you never got one, ask the administrator to check that your
address is verified in Cloudflare.
