# PaoPass

**A zero-knowledge password manager you host yourself on Cloudflare's free tier.**
Web vault (installable PWA) + browser extension for Chrome and Firefox. Inspired by
[vaultwarden](https://github.com/dani-garcia/vaultwarden), but with its own clients and a
modern cryptographic design: no Bitwarden code, no Bitwarden protocol.

> Status: **pre-1.0**. The cryptography is documented and heavily tested, but it has not had an
> external audit yet. Keep your previous password manager as a backup while you evaluate it.

## Why

|                                                                                        | PaoPass                                                                                                | Proton Pass                         | Bitwarden / vaultwarden                                         |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------------- | --------------------------------------------------------------- |
| Hosting                                                                                | **your Cloudflare account, free tier**                                                                 | Proton's servers                    | Bitwarden cloud or your own server                              |
| Login protocol                                                                         | **OPAQUE (RFC 9807)**: nothing replayable leaves the device                                            | SRP                                 | a password hash is sent to the server                           |
| Secret Key mixed into key derivation                                                   | **yes**: a stolen database cannot be brute-forced without a 128-bit key that never leaves your devices | no                                  | no                                                              |
| Key sharing between people                                                             | **post-quantum hybrid X-Wing (ML-KEM-768 + X25519)**                                                   | OpenPGP                             | RSA                                                             |
| Ciphertexts bound to vault, item and version (server can't swap or roll back silently) | **yes**                                                                                                | not documented                      | issues shown by Scarlata et al. (USENIX Security 2025)[^1]      |
| Device-bound sessions (a copied token is useless)                                      | **yes**, DPoP-style request proofs                                                                     | not documented                      | no                                                              |
| E-mail aliases                                                                         | **unlimited, on your own domain**                                                                      | 10 on Free, unlimited on paid plans | via third-party services                                        |
| TOTP, attachments, breach check, Send links                                            | **included**                                                                                           | paid plans                          | premium on Bitwarden cloud, free on vaultwarden                 |
| Import from Proton Pass                                                                | **ZIP, PGP-encrypted ZIP, JSON or CSV**, incl. aliases, identities, Wi-Fi, SSH keys, custom items      | —                                   | ZIP/JSON (passkeys, attachments and alias metadata are dropped) |

[^1]: M. Scarlata, M. Torrisi, M. Backendal, K. G. Paterson, "Zero Knowledge (About) Encryption: A Comparative Security Analysis of Three Cloud-based Password Managers", USENIX Security 2025. The paper analyses Bitwarden, LastPass and Dashlane.

## What's inside

```
packages/core     TypeScript, no DOM: crypto, item model, importers, sync engine, client SDK
apps/server       Cloudflare Worker (Hono): API, e-mail alias handler, cron; D1 + Durable Objects
apps/web          Svelte 5 PWA web vault, served by the same Worker as static assets
apps/extension    WXT MV3 extension for Chrome and Firefox
docs/             crypto-spec, threat model, self-hosting, migration guides
```

Everything is encrypted in the client. The server stores ciphertext, ids, sizes, timestamps,
the membership graph, your login e-mail and alias addresses (needed to route mail) —
see [docs/threat-model.md](docs/threat-model.md).

## Quick start (self-host)

Requirements: Node 22+, pnpm, a Cloudflare account with a domain.

```sh
git clone https://github.com/<you>/paopass && cd paopass
pnpm install
npx wrangler login
pnpm --filter @paopass/server run setup     # interactive: domain, D1, secrets, deploy
```

Open `https://<your domain>`, choose **Create account → bootstrap token**, and save the
**Emergency Kit**. Invite your family from **Settings → Family & invites**.
Full guide: [docs/self-host.md](docs/self-host.md). Migrating from Proton Pass:
[docs/migrate-proton.md](docs/migrate-proton.md).

## Development

```sh
pnpm install
cp apps/server/.dev.vars.example apps/server/.dev.vars && pnpm --silent --filter @paopass/server run gen-secrets > apps/server/.dev.vars
pnpm --filter @paopass/server run db:local
pnpm --filter @paopass/web build && pnpm --filter @paopass/server run dev   # http://localhost:8787
pnpm --filter @paopass/extension run dev                                   # extension with hot reload

pnpm -r typecheck && pnpm -r test                                       # unit + Workers integration tests
pnpm --filter @paopass/web run e2e                                          # Playwright, real Chrome
pnpm --filter @paopass/web exec playwright test -c playwright.ext.config.ts   # extension e2e (Chromium)
```

## Free-tier budget

A family of ~6 people with a few thousand items uses a small fraction of the free limits:
Workers 100k requests/day, D1 5M reads/100k writes per day, Durable Objects 100k requests/day.
The server never runs a heavy KDF (Argon2id runs on your device), so every request stays
within the 10 ms CPU limit.

## Security

Read [SECURITY.md](SECURITY.md) to report a vulnerability. The cryptographic design is in
[docs/crypto-spec.md](docs/crypto-spec.md).

## License

[AGPL-3.0-or-later](LICENSE). "Bitwarden", "Proton" and "Proton Pass" are trademarks of their
owners; PaoPass is not affiliated with them.
