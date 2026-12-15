# Self-hosting PaoPass on Cloudflare

Everything runs on Cloudflare's free plan: one Worker (API + web vault + e-mail handler),
one D1 database, two Durable Object classes, and Email Routing for aliases.

## Requirements

- A Cloudflare account and a domain whose DNS is on Cloudflare.
- Node.js 22+ and pnpm (`corepack enable`; on Node 25+ run `npm i -g corepack` first).
- `npx wrangler login` done once on your machine.

## 1. Deploy

```sh
pnpm install
pnpm --filter @paopass/server run setup
```

The script asks, in this order:

- **Vault domain**, e.g. `pass.example.com`. The Worker is attached to it as a custom domain.
- **Alias domain**, e.g. `alias.example.com` (optional; empty disables aliases).
- **Sender for security alerts** (`ALERT_FROM`), e.g. `alerts@example.com`, on a domain with
  Email Routing. Without it nobody is told about new sign-ins, a used Recovery Kit or a stolen
  session.
- **Security contact** (`SECURITY_CONTACT`): an e-mail or URL published in
  `/.well-known/security.txt`.
- **D1 database name** (default `paopass`).
- **Bot protection** (optional, Cloudflare Turnstile): see [step 7](#7-bot-protection-optional).
- **Name and brand color** shown to your users (optional; Enter keeps PaoPass).
- After the deploy, with an alias domain: whether to configure **Email Routing** now, your
  **e-mail** (the owner's login; alias mail and alerts go there), and whether to publish
  `security@<your domain>` as the security contact ([step 4](#4-e-mail-aliases-optional)).

It then creates the database, applies migrations, generates and uploads the secrets
(`OPAQUE_SERVER_SETUP`, `TOKEN_KEY`, `BOOTSTRAP_TOKEN`), builds the web vault and deploys.
With an alias domain it then offers to configure Email Routing ([step 4](#4-e-mail-aliases-optional)).
Last, it prints the setup token for [step 2](#2-create-the-owner-account).
The generated `apps/server/wrangler.production.jsonc` is gitignored: it is your instance config.

> **Never rotate `OPAQUE_SERVER_SETUP`.** Every account's login depends on it. Back it up in
> a safe place (it is not needed to decrypt anything, only to log in). Setup saves it, with
> `TOKEN_KEY`, to `apps/server/instance-secrets-<host>.json` (readable only by you, gitignored):
> move that file to offline storage and delete it from this computer.

## 2. Create the owner account

The setup script ends by printing the **setup token** (the `BOOTSTRAP_TOKEN` secret) and saves
it to `~/paopass-setup-token-pass.example.com.txt`, readable only by you.

Open `https://pass.example.com`. A new server (setup token set, no account yet) opens on
**Create account** with _This is the first account on this server_ already ticked: enter your
e-mail, paste the setup token, choose a master password. Your **Secret Key** is created at this
step: download the **Emergency Kit** and keep it safe. Then delete the token and its file:

```sh
pnpm --filter @paopass/server run bootstrap --done
```

(It also deletes them by itself if you run `run bootstrap` once the owner exists.)

### If you lost the setup token

Secrets can't be read back from Cloudflare, but you don't need the old token. As long as nobody
has signed up, make a new one:

```sh
pnpm --filter @paopass/server run bootstrap
```

It checks that the database has no accounts, uploads a fresh `BOOTSTRAP_TOKEN` (the old one stops
working) and saves it to `~/paopass-setup-token-<vault host>.txt`. It doesn't print the token.
Once the server has an account, the token is refused anyway: new people join with an invite.

## 3. Invite your family

**Settings → Family & invites → Create invite** gives a single-use link valid for 7 days.
Each person creates their own master password and gets their own Emergency Kit. Admins can
disable an account (all its sessions end immediately).

## 4. E-mail aliases (optional)

Aliases need Cloudflare Email Routing on the alias domain. After the deploy, the setup script
offers to configure it for you through the Cloudflare API, with the credentials of
`wrangler login`:

1. **Routing DNS** for `alias.example.com` (a subdomain, or the zone itself): Cloudflare adds the
   MX, SPF and DKIM records. Skipped when the domain already receives mail; MX records of
   another mail provider are left alone.
2. **Catch-all rule** of the zone → **Send to a Worker** `paopass`. If the catch-all is already
   active with another action (forward, drop, another Worker), the script shows it and asks
   before replacing it. Your existing literal rules (e.g. `hello@example.com` → your inbox) are
   untouched and keep priority over the catch-all; the Worker refuses every address outside
   `ALIAS_DOMAIN`, so other unknown addresses of the zone bounce as before.
3. **Your destination address** (the owner's login e-mail): added if missing. Cloudflare e-mails
   it a verification link; click it, since Cloudflare only forwards to verified destinations.
4. **`security@example.com`** forwarding to that address, published as `SECURITY_CONTACT` in
   `/.well-known/security.txt`, when you didn't give a contact of your own. Offered only when the
   zone already receives mail through Email Routing.

To do it by hand instead, in the Cloudflare dashboard, on the zone of your alias domain:

1. **Email → Email Routing → Enable** for `alias.example.com` (Cloudflare adds the MX, SPF and
   DKIM records). For a subdomain this is **Email Routing → Settings → Subdomains**. The API
   equivalent is `POST /zones/{zone_id}/email/routing/dns` with `{"name":"alias.example.com"}`;
   `wrangler email routing` commands only work on whole zones.
2. **Routing rules → Catch-all address → Edit**: action **Send to a Worker**, worker `paopass`.
   (`wrangler email routing rules update catch-all` refuses the Worker action; use the dashboard
   or `PUT /zones/{zone_id}/email/routing/rules/catch_all`.)
3. **Destination addresses**: add every member's login e-mail and have each person click the
   verification link. Cloudflare only forwards to verified destinations.

Family members' addresses are always added by hand (step 3), when you invite them.

**Alerts in spam?** Security alerts are sent from `ALERT_FROM`. If that address is on a
subdomain without a DKIM key while the parent domain's DMARC record requires strict alignment
(`adkim=s` or `aspf=s`), receivers may file alerts as spam. The setup script checks this over
DNS and warns. Fix it by enabling Email Routing on that subdomain (Cloudflare publishes its DKIM
key) or by relaxing the parent's DMARC to `adkim=r; aspf=r`.

Aliases are created in the web vault (**E-mail aliases**) or from the extension popup
(**New alias**, named after the current site). Disabling an alias makes senders get a bounce.

Replying _from_ an alias needs Email Sending to arbitrary recipients, which is a paid
Workers feature; PaoPass does not do it on the free plan.

## 5. Attachments (optional)

Attachments are encrypted in the browser and stored in an R2 bucket (`paopass-files`,
10 GB free). The setup script creates it; if R2 isn't enabled on your account (Cloudflare may
ask for a payment method even for the free tier), the script removes the binding and the
server reports attachments as disabled. Per-user quota: `ATTACHMENT_QUOTA_MB` (default 1024).

## 6. Browser extension

Each instance hands out its own extension, by design: there is no store listing. On the computer
you deploy from, once now and again after each update of this repository:

```sh
pnpm run provision-extension
pnpm --filter @paopass/server run deploy
```

Your family then installs it from `https://<your domain>/extension` (also **Browser extension** in
the vault's side menu and in Settings, and offered once after sign-up):

- **Firefox**: one click, then **Add**. Firefox updates it by itself from your instance (it checks
  `https://<your domain>/ext/firefox/updates.json` about once a day).
- **Chrome and Edge**: download the zip, unzip it into a folder that stays put (for example
  `Documents/PaoPass extension`), open `chrome://extensions` or `edge://extensions` → **Developer
  mode** → **Load unpacked** → that folder. Updates are manual: replace the folder's contents and
  click **Reload**. Loading it from another folder creates a new extension that starts signed out.
  The popup says when your server needs a newer extension.

The packages are built for your instance: the popup opens on the login form for your server (it
still shows the server's name at the top, and **Change server** still works), and on first install
it opens `/extension` again with the next steps. That page also gives each person a setup code
(behind their master password) to paste into the extension's Secret Key field.

What `provision-extension` does: it reads `INSTANCE_ORIGIN` from
`apps/server/wrangler.production.jsonc` (or takes `--server https://…`), builds the Chrome/Edge and
Firefox extensions with that server and Firefox's update address baked in, has Mozilla sign the
Firefox one as **unlisted** (private, never shown on addons.mozilla.org, signed automatically in
minutes), and writes `apps/web/ext/` (gitignored), which the web build publishes at `/ext/`:
`paopass-<version>.xpi` (the latest 3), `paopass-<version>-chrome.zip`, `firefox/updates.json` and
`index.json`. `--no-sign` is a dry run that contacts nobody (its Firefox package is unsigned:
Firefox refuses it and updates.json never offers it); `--keep <n>` keeps another number of `.xpi`
versions. `pnpm run audit:prod <host>` checks that what the instance serves is what `index.json`
lists.

Before the first run, once, for the Firefox signature:

1. Sign in at [addons.mozilla.org](https://addons.mozilla.org) and accept the developer agreement.
2. Create API credentials at
   [addons.mozilla.org/developers/addon/api/key](https://addons.mozilla.org/developers/addon/api/key/)
   and save them in a file only you can read (`umask 077; nano ~/.amo-credentials`):
   `WEB_EXT_API_KEY=user:…` and `WEB_EXT_API_SECRET=…` on two lines. They stay on this computer:
   never put them on the server ([key management](security/key-management.md)).

Two gitignored files in `apps/extension/` must be kept (back them up with the instance secrets):
`.gecko-id`, your add-on's ID (`{…}`, generated on the first run; or set `PAOPASS_GECKO_ID`), and
`.sign-counter`, the build number. Add-on IDs are unique across all of addons.mozilla.org, so yours
replaces `paopass@paopass.dev`, which is reserved for an official listing, and Firefox only updates
an installed extension from a package with the same ID: lose `.gecko-id` and everyone reinstalls.
Mozilla needs a new version for every upload, so each build is the `apps/extension/package.json`
version plus that build number (`0.2.0.1`, `0.2.0.2`, …): nothing tracked changes and `git pull`
stays clean. If `.sign-counter` is lost, write a number above every build you signed into it (for
example `1000`), since Mozilla refuses a version it has seen.

Why this is safe to host on the server: signing happens on your computer, with your Mozilla
account; the instance only hosts the files. Firefox installs an update only if Mozilla signed it
for your add-on ID, which only your Mozilla account can upload, so a compromised server can hold an
update back but can't change an installed extension. The Chrome zip is reproducible: on the same
commit, `PAOPASS_SERVER=https://<your domain> PAOPASS_EXT_VERSION=<version> pnpm run repro` prints
the SHA-256 the install page must show. Someone installing for the first time trusts the server
that hands out the package, as with the web vault; see
[the threat model](threat-model.md#extension-distribution-and-updates). The update address is part
of the signed package: after a move to another domain, everyone installs again from the new one.

Other ways, for trying it or without Mozilla:

- Build it and load it yourself: `pnpm --filter @paopass/extension build`, then Chrome/Edge **Load
  unpacked** → `apps/extension/.output/chrome-mv3`, or Firefox `about:debugging#/runtime/this-firefox`
  → **Load Temporary Add-on** → `apps/extension/.output/firefox-mv3/manifest.json` (removed when
  Firefox restarts). This generic build asks for the server.
- One signed Firefox file for yourself, without the instance and without automatic updates:
  `pnpm --filter @paopass/extension run sign:firefox`, then `about:addons` → gear icon → **Install
  Add-on From File…**.

With a generic build, open the popup and enter `https://pass.example.com` (a build from
`provision-extension` skips this), then log in with e-mail, master password and Secret Key.
Faster: paste a `PPS1-` setup code (the install page, or web vault → Settings → Security → Add a
device) in the Secret Key field (or, in a generic build, the server field); it fills in the
server, e-mail and Secret Key, and you type only the master password. A code for another server
is refused. Shortcut: **Ctrl+Shift+L** fills the login for the current site.

**Updating it**: after each update of this repository, run `pnpm run provision-extension` and
deploy again. Firefox picks the new version up by itself; on Chrome and Edge each person replaces
the folder's contents with the new zip and clicks **Reload** in `chrome://extensions`. The popup
says so when your server needs a newer extension.

If the popup says it **can't see the site**, the browser hasn't granted access to websites
(Firefox lets you withhold it): click **Allow access to websites** in the popup, or turn on
"Access your data for all websites" in `about:addons` → PaoPass → Permissions. Without it the
extension can't suggest or fill logins.

A login's website applies to **the whole domain and every subdomain** by default: one saved
for `intranet.example.com` is also offered on `mail.example.com` and `example.com`. In the
editor, **Applies to** narrows it to one address, a URL prefix or one exact page. When nothing
is saved for the open page, the popup suggests logins with the same name. **Use here** always
asks first, naming the page's address and any site already saved for that login (fake sites copy
the names of real ones: check the address bar), then adds this address only (Applies to: this
address).

## 7. Bot protection (optional)

Anyone who knows your vault's hostname can call the sign-in, sign-up and recovery endpoints, and
each call costs Durable Object and D1 requests from your free daily quota (risk R13 in the
[risk register](security/risk-register.md)). With bot protection on, the browser first passes a
[Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/) check, usually without any
click, and the server verifies its token **before** any Durable Object, D1 or OPAQUE work. A
script without a token costs you one Worker request and nothing else.

What it protects (only these four requests; signed-in devices are never asked):

| Request                              | When people see the check                         |
| ------------------------------------ | ------------------------------------------------- |
| `POST /api/v1/auth/login/start`      | signing in on a new device (web vault, extension) |
| `POST /api/v1/auth/register/start`   | creating an account (owner and invites)           |
| `POST /api/v1/auth/recover/start`    | resetting the password with the Recovery Kit      |
| `POST /api/v1/public/sends/:id/open` | opening a Send link (so nobody can lock it)       |

How it works: the widget runs on a hostname of its own, e.g. `verify.example.com`, served by a
second tiny Worker (`paopass-challenge`, no bindings, nothing stored). The web vault and the
extension popup show that page in a small "Security check" box (an iframe) and receive the token
from it. Turnstile's script never runs on the vault's page, which handles your master password,
and the vault's Content-Security-Policy stays strict (it only gains `frame-src` for that one
origin). See [threat-model.md](threat-model.md#bot-protection-cloudflare-turnstile).

**Privacy.** Turnstile collects signals from the visitor's browser and sends them to Cloudflare
(see Cloudflare's Turnstile privacy terms), which already terminates TLS for and hosts your
instance. Because it runs on its own origin, it can't read anything typed into the vault. It is
off by default; turn it on if your hostname is public and you see abuse, or as a precaution.

To turn it on:

1. Cloudflare dashboard → **Turnstile → Add widget**: any name; **Hostname**: your domain, e.g.
   `example.com` (a listed hostname also covers its subdomains, so it includes
   `verify.example.com`); **Widget mode: Managed**; **Pre-clearance: No**. Copy the **Site Key**
   and the **Secret Key**.
2. Run `pnpm --filter @paopass/server run setup` again (it keeps your previous answers), answer
   **y** to _Enable bot protection_, accept or change the hostname (default `verify.` + the
   vault's parent domain; it must be under that domain, because the extension only shows a check
   page on the vault's own domain), and paste the keys. The secret is typed hidden and uploaded
   with `wrangler secret put` from stdin; it is never printed or passed on a command line.

The script uploads `TURNSTILE_SECRET`, writes `apps/challenge/wrangler.production.jsonc`
(gitignored), deploys the challenge Worker on its custom domain, builds the web vault with
`PAOPASS_CHALLENGE_ORIGIN=https://verify.example.com` and deploys the instance with
`CHALLENGE_ORIGIN` set. `pnpm --filter @paopass/server run deploy` does the same on every update.
Check it from outside with `pnpm run audit:prod <vault host> --challenge-host <check host>`.

Good to know:

- **Fails closed.** If Cloudflare's Siteverify can't be reached, those four requests answer "can't
  be verified right now" (503) instead of letting traffic through. Devices that are already signed
  in keep working (unlock, sync and session refresh are never challenged).
- **Extension with a second factor**: the check runs again when you submit the code (each token is
  single use and the extension repeats the sign-in).
- **Blocked by an ad blocker or a strict network**: people need `challenges.cloudflare.com` and
  your check hostname reachable; otherwise the box says the check didn't work.
- **It is not a rate limit.** Turnstile stops scripts, not people, and the Worker request itself
  still counts; keep the WAF rule below.
- **To turn it off**, run the setup again and answer **n**; it then tells you how to delete the
  challenge Worker and the `TURNSTILE_SECRET` secret. `CHALLENGE_ORIGIN` without the secret is
  refused as a misconfiguration (503), so protection is never silently off.

## Settings

Vars in `wrangler.production.jsonc`:

| Var                   | Default                                  | Meaning                                                                                                                                                   |
| --------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `INSTANCE_NAME`       | `PaoPass`                                | Shown in `/api/v1/instance`, alert e-mails and as WebAuthn RP name.                                                                                       |
| `ALERT_FROM`          | empty (alerts off)                       | Sender of security alerts; a domain with Email Routing. **Set it.**                                                                                       |
| `SECURITY_CONTACT`    | the project's GitHub security advisories | `Contact:` of `/.well-known/security.txt` (URL or e-mail). Set your own: the project can't act on your instance, and a private repository is unreachable. |
| `SESSION_MAX_DAYS`    | `90`                                     | Absolute session lifetime; sessions also end after 14 days unused.                                                                                        |
| `REQUIRE_2FA`         | `false`                                  | `true`: accounts without TOTP or a security key can only read data.                                                                                       |
| `INSTANCE_ORIGIN`     | set by the setup script                  | Must be `https://…` (the API refuses to run otherwise, but localhost).                                                                                    |
| `CHALLENGE_ORIGIN`    | empty (bot protection off)               | Origin of the Turnstile check page, e.g. `https://verify.example.com`, with the secret `TURNSTILE_SECRET`. Set by the setup script (step 7).              |
| `ALIAS_DOMAIN`        | set by the setup script                  | Domain of the e-mail aliases; empty disables them.                                                                                                        |
| `ALIAS_MAX_PER_USER`  | `500`                                    | Aliases each person can create.                                                                                                                           |
| `ATTACHMENT_QUOTA_MB` | `1024`                                   | Attachment storage per person, in MB (R2's free tier is 10 GB in total).                                                                                  |

Rotating `TOKEN_KEY`: set the old value as the secret `TOKEN_KEY_PREVIOUS`, put a new
`TOKEN_KEY`, deploy, and delete `TOKEN_KEY_PREVIOUS` only after the daily cron has logged
`totp re-seal: … pass complete` (old access tokens last 5 minutes; the cron re-encrypts TOTP seeds
under the new key, see [key-management.md](security/key-management.md#totp-seeds-during-a-rotation)).

## Updating

**Stay informed**: on GitHub, **Watch → Custom → Releases** and **Security alerts** for this
repository. Security fixes are published as a GitHub security advisory and announced in a release;
the target for a high-severity fix is that instances update within 7 days
([vuln-management.md](security/vuln-management.md)). Until the first tagged release, update to the
latest `main`.

```sh
git pull && pnpm install
pnpm --filter @paopass/server run db:migrate
pnpm run provision-extension
pnpm --filter @paopass/server run deploy
```

With bot protection on, `run deploy` deploys the challenge Worker first and builds the vault with
its origin (from `wrangler.production.jsonc`), so the vault's CSP always allows the check page.
Migrations only add tables and columns; your data stays. Firefox then updates the extension by
itself; on Chrome and Edge each person replaces the folder with the new zip
([step 6](#6-browser-extension)).

## Backups

- D1 **Time Travel** keeps 7 days of point-in-time history on the free plan (run from
  `apps/server`; `DB` is the binding, so this works whatever you named the database):
  `npx wrangler d1 time-travel restore DB --timestamp <ISO time> -c wrangler.production.jsonc`.
- Off-site copy: `pnpm run backup` writes an encrypted copy of the database; copy the attachment
  bucket (R2) as well, and keep the instance secrets file offline. Procedures and restore drills:
  [backup-restore.md](security/backup-restore.md).
- Each person can export their own vault (Settings → Import & export), which decrypts without
  any server.

## Family continuity

The instance depends on one person's Cloudflare account, domain and laptop. Before the family
relies on it:

1. Make a second trusted adult an **Administrator** in PaoPass and a member of the Cloudflare
   account.
2. Turn on **auto-renew** for the domain.
3. Keep `instance-secrets-<host>.json`, `wrangler.production.jsonc`, `apps/extension/.gecko-id`
   and `apps/extension/.sign-counter` (and `branding/custom/` if you use one) offline, with the
   family's important papers. Without the add-on ID, Firefox can't update the family's extension
   and everyone signs in again on a new one. The second adult also needs a Mozilla account that
   can sign it: add them as an author of the add-on on addons.mozilla.org (each person keeps their
   own API key; nobody shares `~/.amo-credentials`).
4. Once a year, have everyone export their vault and check that it opens.

If you invite people outside your household, you hold their e-mail, IP addresses and activity
log (kept 365 days) and may count as a data controller under LGPD/GDPR; tell them what is stored,
and delete accounts you no longer need.

## Free-tier limits that matter

| Limit           | Free plan                                  | Typical family use                                                              |
| --------------- | ------------------------------------------ | ------------------------------------------------------------------------------- |
| Worker requests | 100,000 / day                              | a few hundred per device per day (sync every minute while the vault is visible) |
| Worker CPU      | 10 ms / request                            | heaviest request (OPAQUE login) ≈ 1–2 ms of server CPU                          |
| D1              | 5 GB total, 5 M reads + 100 k writes / day | well below                                                                      |
| Durable Objects | 100,000 requests / day                     | rate limiting on login, recovery and a few creation routes; realtime hub        |
| Email Routing   | unlimited inbound                          | —                                                                               |

## Rate-limit the auth endpoints at the edge (recommended)

PaoPass rate-limits logins itself, with Durable Objects: every unauthenticated `login/start`
costs 2 Durable Object requests (per-IP ceiling and per-(e-mail, IP) backoff) and every
`login/finish` 1 or 2 (single-use ticket and per-account failure count), on top of the Worker
request. Those limits protect accounts, not your free-tier quota: a script hammering
`/api/v1/auth/*` still spends Worker requests (100,000 / day) and Durable Object requests
(100,000 / day) and can make the instance unavailable for the day. A Cloudflare WAF
rate-limiting rule stops such traffic before it reaches the Worker and costs nothing. The free
plan allows one rule; use it here. [Bot protection](#7-bot-protection-optional) complements it:
without a Turnstile token, `login/start`, `register/start`, `recover/start` and Send `open` cost
no Durable Object or D1 request at all, but each one is still a Worker request.

Cloudflare dashboard → your zone → **Security → WAF → Rate limiting rules → Create rule**:

| Field                      | Value                                                                                                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| If incoming requests match | URI Path **starts with** (or **contains**) `/api/v1/auth/` (the Free plan offers only Path, so the rule covers every hostname of the zone; on paid plans add Hostname equals your instance host) |
| With the same              | IP (the only characteristic on the free plan)                                                                                                                                                    |
| When rate exceeds          | **20 requests per 10 seconds** (the free plan's only period)                                                                                                                                     |
| Then                       | **Block** for 10 seconds (the free plan's only duration)                                                                                                                                         |

Why these numbers: a sign-in is 2–3 requests (start, finish, maybe the second factor), and each
device refreshes its session through `/api/v1/auth/refresh` about every 5 minutes, so even a
household of a dozen devices behind one address stays far below 20 per 10 seconds, while a
guessing or flooding script is cut to about 2 requests per second per IP. On a paid plan, prefer
a longer period (for example **60 requests per minute**, block for 10 minutes). The in-app limits
still apply behind the rule; the rule only keeps cheap floods off your quota. Check the
Security → Events log after enabling it, and raise the threshold if legitimate sign-ins are
blocked (for instance many users behind one carrier-grade NAT).

## Harden the zone and check from outside

The setup script serves the Worker only on your custom domain (`workers_dev` and
`preview_urls` off; the Worker also answers 421 on any other hostname), so the rule above can't be
bypassed. The rest is zone and account configuration that code can't enforce:

| Where (Cloudflare dashboard)                 | Setting                                                                                                                                                                                                  |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SSL/TLS → Overview                           | **Full (strict)** (the custom domain is served by the Worker, so this mainly protects other hosts)                                                                                                       |
| SSL/TLS → Edge Certificates                  | Always Use HTTPS on, Minimum TLS Version **1.2** or 1.3, HSTS optional (the vault already sends it)                                                                                                      |
| DNS → Records                                | **CAA** records limiting issuance to the CAs Cloudflare uses (Cloudflare adds its CAs when you create one)                                                                                               |
| DNS → Settings                               | **DNSSEC** on, then add the DS record at your registrar                                                                                                                                                  |
| Security → WAF                               | the rate-limiting rule above                                                                                                                                                                             |
| Security → Bots                              | leave **Bot Fight Mode** and **JavaScript detections** off: they challenge the extension's and the PWA's API calls, can't be scoped, and inject an inline script into the vault page (the CSP blocks it) |
| Email → Email Routing                        | enabled on the alias domain (MX records) and on the domain of `ALERT_FROM`                                                                                                                               |
| My Profile → Authentication / Manage Account | hardware-key 2FA on every account member, few members, API tokens scoped to this zone and account                                                                                                        |

Then run the external check (about 30 ordinary requests and public DNS queries; no login attempts):

```sh
pnpm run audit:prod <vault host> --alias-domain <alias domain> [--workers-dev <account subdomain>] [--challenge-host <check host>] [--zone <zone>]
```

It writes `reports/prod-audit-<host>.md` (gitignored). Run it after every change to the zone.

## Troubleshooting

- **"E-mail, master password or Secret Key is incorrect" on a new device**: check the Secret Key
  (from the Emergency Kit, or a setup code from Settings → Security → Add a device on a logged-in
  device). The checksum catches most typos.
- **Session ended**: the device was revoked, the account disabled, or a refresh token was
  reused (possible theft); log in again.
- **Aliases bounce**: the destination e-mail isn't verified in Email Routing, or the catch-all
  rule doesn't point at the `paopass` Worker.
- **"This server asks for a security check that this web vault can't show"**: the vault was
  built without `PAOPASS_CHALLENGE_ORIGIN` (or for another hostname). Deploy with
  `pnpm --filter @paopass/server run deploy`, which builds it from `wrangler.production.jsonc`.
- **The security check never passes**: the Turnstile widget's hostname list must cover the check
  hostname (add your domain), and `challenges.cloudflare.com` must not be blocked by an ad blocker.
  Siteverify errors about the secret are logged by the Worker (`turnstile: … check TURNSTILE_SECRET`).
