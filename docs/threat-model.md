# PaoPass threat model

This document says what PaoPass protects against, what it does not, and why. The
cryptographic constructions are specified in [crypto-spec.md](crypto-spec.md).

## Assets

1. Vault contents: passwords, notes, cards, identities, TOTP secrets, passkeys, attachments.
2. The master password and the Secret Key.
3. Account integrity: who can read or change which vault.
4. Availability of the vault.

## Actors and trust

| Actor | Trusted for | Not trusted for |
|---|---|---|
| Your device + browser + extension store | everything (if they are compromised, so is the vault) | — |
| The PaoPass server (Worker) and its operator | availability, storing data, routing alias mail | confidentiality or integrity of vault data |
| Cloudflare (TLS termination, D1, R2, logs) | availability | confidentiality or integrity of vault data |
| Other members of your instance | what you explicitly share with them | anything else |
| Network attacker | nothing | — |

## Attacks and mitigations

### Server database leak (D1 dump, backups, Cloudflare insider)
- Items, item keys, vault keys and private keys are ciphertext.
- The OPAQUE registration record plus every wrapped key depend on the master password **and**
  the 128-bit Secret Key (crypto-spec §3.3). An offline guessing attack must guess both; the
  Secret Key alone is 2^128 work. **This is the main improvement over SRP/PBKDF2-hash designs.**
- What leaks: e-mail addresses, number/size/timestamps of items, which users share which
  vaults, alias addresses and destination e-mails, IP addresses in the audit log.

### Malicious or compromised server
- Cannot learn the password: OPAQUE never transmits a password-equivalent.
- Cannot swap ciphertexts between items/vaults/fields or replay an older version undetected:
  AEAD associated data binds vault id, item id and item version; clients keep the highest
  version seen and refuse rollbacks (shown as an "integrity warning").
- Cannot silently add itself (or anyone) to a shared vault: vault keys are only sealed to
  members of an owner-signed, hash-chained manifest (crypto-spec §4.4), verified by every
  member after each sync; public keys are self-signed, pinned on first use, and shown as safety
  numbers that the owner compares before sharing.
- **Can**: delete data, withhold updates (freeze a client on an old state), deny service,
  serve a malicious web vault (see below), and observe metadata.

### Malicious web-vault JavaScript
The web vault is served by the same server it talks to. A compromised server could ship JS
that exfiltrates secrets after you unlock. This is inherent to every web-based vault.
Mitigations: the browser extension contains the full client and is signed by the browser
store, not served by your server; strict CSP. Reproducible builds with published hashes are planned for 1.0.
Recommendation: unlock in the extension; treat the web vault as convenience.

### Stolen session token / refresh token
Every access token is bound to a non-extractable device key (ECDSA P-256 in WebCrypto) and
every request carries a signed proof (method, path, time, token hash). A copied token is
useless without the device. Refresh tokens rotate on use; presenting an old one revokes the
session (theft detection). Devices can be revoked from any other device, and every API
request checks that its session is still live, so revocation (and account recovery, which
signs everything out) takes effect immediately rather than when the access token expires.

### Stolen unlocked device / malware on the device
Out of scope. Auto-lock (default 15 min), clipboard wipe after 30 s and memory clearing on
lock reduce exposure but cannot defeat local malware.

### Stolen locked device (disk image)
The device stores the Secret Key and an Argon2id(64 MiB, t=3)-wrapped Account Key. An attacker
must guess the master password at Argon2id cost per guess. Use a strong master password.

### Phishing / look-alike domains (autofill)
The extension never autofills on page load, only on explicit user action. A login is filled
only into frames whose origin matches the saved URL by registrable domain (Public Suffix
List incl. private suffixes), never from https to http. Look-alikes such as
`example.com.evil.io` or `evil-example.com` do not match (tested).

### Online password guessing
OPAQUE makes each guess an online round trip; per-account and per-IP rate limits apply
(Durable Object counters). Unknown e-mails get a stable decoy response (no enumeration).

### Account takeover via e-mail / recovery
E-mail is never a recovery channel. The optional Recovery Kit is a printed 256-bit key: whoever
holds it can reset the master password (keeping the data), so it must be stored like a house
key. The server stores only a hash of a value derived from it under a separate label; it can't
use it to decrypt. Using it signs out every device, resets two-factor, sends an alert e-mail,
and replaces the key. Without the master password, the Emergency Kit and a Recovery Kit, the
data is gone — deliberately.

### Alias abuse
Unknown, disabled or suspended aliases are rejected at SMTP time; nothing is stored.

## Known limitations

- No external audit yet.
- JavaScript cannot guarantee secret erasure from memory.
- Ed25519 signatures are not post-quantum (forgery, not decryption, would be affected).
- Metadata listed above is visible to the server.
- Free-tier Email Sending only reaches verified addresses; alerts need each member's e-mail
  verified in Email Routing.
