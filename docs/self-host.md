# Self-hosting PaoPass on Cloudflare

Everything runs on Cloudflare's free plan: one Worker (API + web vault + e-mail handler),
one D1 database, two Durable Object classes, and Email Routing for aliases.

## Requirements

- A Cloudflare account and a domain whose DNS is on Cloudflare.
- Node.js 22+ and pnpm (`corepack enable`).
- `npx wrangler login` done once on your machine.

## 1. Deploy

```sh
pnpm install
pnpm --filter @paopass/server run setup
```

The script asks for:

- **Vault domain**, e.g. `pass.example.com`. The Worker is attached to it as a custom domain.
- **Alias domain**, e.g. `alias.example.com` (optional; empty disables aliases).
- **D1 database name** (default `paopass`).

It then creates the database, applies migrations, generates and uploads the secrets
(`OPAQUE_SERVER_SETUP`, `TOKEN_KEY`, `BOOTSTRAP_TOKEN`), builds the web vault and deploys.
The generated `apps/server/wrangler.production.jsonc` is gitignored: it is your instance config.

> **Never rotate `OPAQUE_SERVER_SETUP`.** Every account's login depends on it. Back it up in
> a safe place (it is not needed to decrypt anything, only to log in).

## 2. Create the owner account

Open `https://pass.example.com` → **Create account** → tick _First account on this server_ →
paste the bootstrap token printed by the setup script. Download the **Emergency Kit** and keep
it safe. Then delete the bootstrap secret:

```sh
cd apps/server && npx wrangler secret delete BOOTSTRAP_TOKEN -c wrangler.production.jsonc
```

## 3. Invite your family

**Settings → Family & invites → Create invite** gives a single-use link valid for 7 days.
Each person creates their own master password and gets their own Emergency Kit. Admins can
disable an account (all its sessions end immediately).

## 4. E-mail aliases (optional)

In the Cloudflare dashboard, on the zone of your alias domain:

1. **Email → Email Routing → Enable** for `alias.example.com` (Cloudflare adds the MX and SPF
   records).
2. **Routing rules → Catch-all address → Edit**: action **Send to a Worker**, worker `paopass`.
3. **Destination addresses**: add every member's login e-mail and have each person click the
   verification link. Cloudflare only forwards to verified destinations.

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

Until the extension is published in the stores, build and load it unpacked:

```sh
pnpm --filter @paopass/extension build
```

- Chrome/Edge: `chrome://extensions` → Developer mode → **Load unpacked** →
  `apps/extension/.output/chrome-mv3`.
- Firefox: `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** →
  `apps/extension/.output/firefox-mv3/manifest.json` (or install a signed build).

Open the popup, enter `https://pass.example.com`, then log in with e-mail, master password and
Secret Key. Shortcut: **Ctrl+Shift+L** fills the login for the current site.

## Settings

Vars in `wrangler.production.jsonc`:

| Var                | Default                                  | Meaning                                                                                                                                                   |
| ------------------ | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `INSTANCE_NAME`    | `PaoPass`                                | Shown in `/api/v1/instance`, alert e-mails and as WebAuthn RP name.                                                                                       |
| `ALERT_FROM`       | empty (alerts off)                       | Sender of security alerts; a domain with Email Routing. **Set it.**                                                                                       |
| `SECURITY_CONTACT` | the project's GitHub security advisories | `Contact:` of `/.well-known/security.txt` (URL or e-mail). Set your own: the project can't act on your instance, and a private repository is unreachable. |
| `SESSION_MAX_DAYS` | `90`                                     | Absolute session lifetime; sessions also end after 14 days unused.                                                                                        |
| `REQUIRE_2FA`      | `false`                                  | `true`: accounts without TOTP or a security key can only read data.                                                                                       |
| `INSTANCE_ORIGIN`  | set by the setup script                  | Must be `https://…` (the API refuses to run otherwise, but localhost).                                                                                    |

Rotating `TOKEN_KEY`: set the old value as the secret `TOKEN_KEY_PREVIOUS`, put a new
`TOKEN_KEY`, deploy, and delete `TOKEN_KEY_PREVIOUS` only after the daily cron has logged
`totp re-seal: … pass complete` (old access tokens last 5 minutes; the cron re-encrypts TOTP seeds
under the new key, see [key-management.md](security/key-management.md#totp-seeds-during-a-rotation)).

## Updating

```sh
git pull && pnpm install
pnpm --filter @paopass/server run db:migrate
pnpm --filter @paopass/server run deploy
```

## Backups

- D1 **Time Travel** keeps 7 days of point-in-time history on the free plan:
  `npx wrangler d1 time-travel restore paopass --timestamp <ISO time> -c wrangler.production.jsonc`.
- Off-site copy (contains only ciphertext and metadata):
  `npx wrangler d1 export paopass --remote --output paopass-$(date +%F).sql -c wrangler.production.jsonc`.
- Each user can also export their own vault from the client.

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
plan allows one rule; use it here.

Cloudflare dashboard → your zone → **Security → WAF → Rate limiting rules → Create rule**:

| Field                      | Value                                                                                                                               |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| If incoming requests match | URI Path **starts with** (or **contains**) `/api/v1/auth/` (and Hostname equals your instance host, if the zone serves other sites) |
| With the same              | IP (the only characteristic on the free plan)                                                                                       |
| When rate exceeds          | **20 requests per 10 seconds** (the free plan's only period)                                                                        |
| Then                       | **Block** for 10 seconds (the free plan's only duration)                                                                            |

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

| Where (Cloudflare dashboard)                 | Setting                                                                                                    |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| SSL/TLS → Overview                           | **Full (strict)** (the custom domain is served by the Worker, so this mainly protects other hosts)         |
| SSL/TLS → Edge Certificates                  | Always Use HTTPS on, Minimum TLS Version **1.2** or 1.3, HSTS optional (the vault already sends it)        |
| DNS → Records                                | **CAA** records limiting issuance to the CAs Cloudflare uses (Cloudflare adds its CAs when you create one) |
| DNS → Settings                               | **DNSSEC** on, then add the DS record at your registrar                                                    |
| Security → WAF                               | the rate-limiting rule above                                                                               |
| Security → Bots                              | leave **Bot Fight Mode off**: it challenges the extension's and the PWA's API calls and can't be scoped    |
| Email → Email Routing                        | enabled on the alias domain (MX records) and on the domain of `ALERT_FROM`                                 |
| My Profile → Authentication / Manage Account | hardware-key 2FA on every account member, few members, API tokens scoped to this zone and account          |

Then run the external check (about 30 ordinary requests and public DNS queries; no login attempts):

```sh
pnpm run audit:prod <vault host> --alias-domain <alias domain> [--workers-dev <account subdomain>]
```

It writes `reports/prod-audit-<host>.md` (gitignored). Run it after every change to the zone.

## Troubleshooting

- **"invalid credentials" on a new device**: check the Secret Key (from the Emergency Kit or
  Settings on a logged-in device). The checksum catches most typos.
- **Session ended**: the device was revoked, the account disabled, or a refresh token was
  reused (possible theft); log in again.
- **Aliases bounce**: the destination e-mail isn't verified in Email Routing, or the catch-all
  rule doesn't point at the `paopass` Worker.
