# Security policy

PaoPass is a password manager; security reports are the most valuable contribution you can make.

## Reporting a vulnerability

Please **do not open a public issue**. Use GitHub's private vulnerability reporting
("Security" tab → "Report a vulnerability") on this repository. Include steps to reproduce,
affected component (core / server / web / extension) and impact. You'll get an
acknowledgement within 7 days.

## Scope

In scope: cryptography (`packages/core/src/crypto`, `docs/crypto-spec.md`), authentication and
session handling, authorization between users and vaults, autofill origin checks, importers
(parsing untrusted files), the e-mail alias handler, and anything that lets a server or a
network attacker learn or modify vault contents.

Out of scope: attacks that require a compromised client device, denial of service against
your own Cloudflare account limits, and reports about missing headers without an exploit.

## Supported versions

Pre-1.0: only the latest `main` is supported.
