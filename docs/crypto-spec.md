# PaoPass cryptography specification — v1

Status: version 1, implemented in `packages/core/src/crypto/`; production data uses it, and the
stored formats are frozen by golden vectors (§1.1). Not externally reviewed. Every construction here has
test vectors or property tests in `packages/core/test/`. Any change to this document that
alters bytes on the wire or at rest MUST bump the relevant version byte/label.

## 0. Goals and threat model (summary — full version in `threat-model.md`)

- **Zero knowledge**: the server (and Cloudflare, which terminates TLS) never learns the master
  password, the Secret Key, any key that decrypts vault data, or any plaintext item field.
- **Database theft is not enough**: an attacker holding a full copy of D1 + R2 + Worker secrets
  cannot run an offline dictionary attack, because every password-derived value also depends on
  a 128-bit Secret Key that never leaves the user's devices (two-secret key derivation, 2SKD).
- **Malicious server resistance**: a server that rewrites, swaps, replays or reorders stored
  ciphertexts is detected by clients (AEAD with context binding, per-item version counters,
  signed vault membership manifests). A malicious server can still deny service or delete data.
- **Harvest-now-decrypt-later**: all key transport between users is hybrid post-quantum
  (X-Wing = ML-KEM-768 + X25519). Symmetric primitives are 256-bit.
- **Out of scope**: compromised client device/OS/browser, malicious browser extensions with full
  page access, a malicious web-vault JS bundle served by a compromised server or by Cloudflare
  (mitigated by the browser extension, which never loads code from the server and is the
  recommended client on computers; builds are reproducible, so a served bundle can be compared
  with your own build of the same commit). See threat-model.md, "Malicious web-vault JavaScript".

## 1. Primitives

| Use                                      | Primitive                                                   | Implementation                           |
| ---------------------------------------- | ----------------------------------------------------------- | ---------------------------------------- |
| Password authentication + key stretching | OPAQUE (RFC 9807), ristretto255 + SHA-512, Argon2id KSF     | `opaque-ke` via `@serenity-kit/opaque`   |
| Argon2id parameters                      | m = 64 MiB, t = 3, p = 4 (RFC 9106 §4 "second recommended") | serenity `memory-constrained`            |
| Symmetric AEAD                           | AES-256-GCM, 96-bit random nonce, 128-bit tag               | WebCrypto                                |
| KDF                                      | HKDF-SHA-256                                                | WebCrypto                                |
| Hybrid KEM                               | X-Wing (draft-connolly-cfrg-xwing-kem), ML-KEM-768 + X25519 | `@noble/post-quantum` `ml_kem768_x25519` |
| Signatures                               | Ed25519                                                     | `@noble/curves`                          |
| Hash                                     | SHA-256                                                     | WebCrypto / `@noble/hashes`              |
| Randomness                               | `crypto.getRandomValues`                                    | platform CSPRNG                          |

Binary values are encoded as unpadded base64url (RFC 4648 §5) in JSON. Text is UTF-8.
(Exception: attachment contents inside an export, §6, are standard padded base64.)

### 1.1 Review status of the implementations

Read from each package's README in `node_modules` at the pinned version (2026-11-29). The
versions of `@serenity-kit/opaque`, `@noble/post-quantum`, `@noble/curves`, `@noble/hashes` and
`hash-wasm` are pinned exactly (no caret) and the stored formats have frozen vectors: what the
server stores and exports in `packages/core/test/fixtures/v1-golden.json`, and what a device
keeps (§5.3 local unlock, sealed refresh token, pins, confirmed safety numbers, vault pins,
versions seen, vault caches) in `packages/core/test/fixtures/device-state-v1.json`, unlocked
through `LockedDevice`. So an upgrade that changes bytes fails a test before it can strand
production data. Not frozen: the device signing key (a non-extractable `CryptoKey`, never
serialised) and the device's activity-log pin, which is only compared with the server's log.

| Library                            | Version | Review status                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@serenity-kit/opaque` (OPAQUE)    | 1.1.0   | WebAssembly build of Meta's `opaque-ke` (Rust). `opaque-ke` was reviewed by NCC Group at v0.5.0 (2021); later versions, including the RFC 9807 one bundled here, have no published independent audit. The package README cites a 7ASecurity penetration test and white-box review of `@serenity-kit/opaque` (OTF Red Team Lab). |
| `@noble/post-quantum` (X-Wing)     | 0.7.1   | `ml_kem768_x25519`, tested against draft-connolly-cfrg-xwing-kem-10: X-Wing is an Internet-Draft, not an RFC, and may still change. README: "The library has not been independently audited yet." (self-audited at 0.6.1, Apr 2026).                                                                                            |
| `@noble/curves` (Ed25519)          | 2.4.0   | README: audited by Trail of Bits at 2.3.0 (Aug 2026, scope "everything") and by Cure53 at 1.6.0 (Sep 2024, ed25519 in scope). 2.4.0 is a release after the last audit.                                                                                                                                                          |
| `@noble/hashes` (SHA-2)            | 2.4.0   | README: audited by Cure53 at 1.0.0 (Jan 2022), `argon2` excluded from that scope; AI-assisted self-audits since Apr 2026.                                                                                                                                                                                                       |
| `hash-wasm` (Argon2id, §5.3 §6 §7) | 4.13.0  | README mentions no audit. Cross-checked: PPX1 files written with it decrypt with `node:crypto`'s Argon2id (OpenSSL) in `scripts/test/decrypt-export.test.mjs`.                                                                                                                                                                  |
| WebCrypto (AES-GCM, HKDF, HMAC)    | —       | The platform's native implementation (BoringSSL in Chromium and workerd, NSS in Firefox), not shipped by PaoPass.                                                                                                                                                                                                               |

## 2. Encodings

### 2.1 Associated data (`aad`)

Every AEAD operation binds a _context_ so a ciphertext produced for one purpose, user, vault,
item, field or version cannot be accepted in another:

```
aad(purpose, f1, …, fn) = "paopass/v1" ‖ lp(purpose) ‖ lp(f1) ‖ … ‖ lp(fn)
lp(x) = u32be(len(utf8(x))) ‖ utf8(x)
```

Length prefixing makes the encoding injective (no `("ab","c")` vs `("a","bc")` collisions).

### 2.2 Sealed box (`enc`)

```
enc(K, pt, aad) = 0x01 ‖ nonce[12] ‖ AES-256-GCM(K, nonce, pt, aad)   (ciphertext ‖ tag)
```

`0x01` is the format version. Decryption rejects any other version, any input shorter than
1 + 12 + 16 bytes, and any authentication failure, with a single generic error.

Nonces are random. With 96-bit random nonces, NIST's 2^32-messages-per-key bound is far above
our usage (one key per item; account and vault keys encrypt at most a few thousand messages).

## 3. Account secrets

### 3.1 Master password

Normalised with Unicode NFKC before use. Never sent to the server, never stored.

### 3.2 Secret Key (SK)

16 random bytes generated on the first device at sign-up. Displayed and stored as

```
PP1-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX     (Crockford base32 of SK ‖ checksum)
checksum = SHA-256("paopass/v1/secret-key" ‖ SK)[0..2]
```

16 + 2 = 18 bytes = 144 bits → 29 base32 characters (the last group shorter). Parsing is
case-insensitive, ignores spaces/dashes and maps `O→0`, `I/L→1`. A wrong checksum is reported
as a typo, never silently accepted.

SK is stored on each trusted device (extension storage / IndexedDB) and in the user's printed
**Emergency Kit**. It is never sent to the server.

### 3.3 OPAQUE password input

```
opaque_password = NFKC(master_password) ‖ U+0000 ‖ base64url(SK)
```

Because SK is mixed in _before_ Argon2id and OPAQUE, the OPAQUE registration record stored on
the server cannot be attacked offline even by someone who also holds the server's OPAQUE setup
secret: they would have to guess 128 random bits in addition to the password.

The OPAQUE `userIdentifier` is the immutable user id (UUID), not the e-mail, so e-mail changes
do not invalidate the registration record. Client and server identifiers are bound
(`identifiers = { client: user_id, server: <instance origin> }`). The client takes the server
identifier from the server's `login/start` answer and does not compare it with the URL it
connected to; a record is still useless on another instance, which lacks this instance's
`OPAQUE_SERVER_SETUP`.

### 3.4 Key Encryption Key (KEK)

```
KEK = HKDF-SHA256(ikm = OPAQUE export_key, salt = utf8(user_id), info = "paopass/v1/kek", L = 32)
```

`export_key` is only available to the client after a successful OPAQUE registration or login.

### 3.5 Account Key (AK) and user key pairs

- `AK` = 32 random bytes, generated once. Rotating the master password re-wraps AK; it does not
  change AK.
- Encryption key pair: X-Wing, `xw_sk` (32-byte seed), `xw_pk` (1216 bytes).
- Signing key pair: Ed25519, `sig_sk` (32 bytes), `sig_pk` (32 bytes).

Stored on the server:

```
wrapped_ak        = enc(KEK, AK,                         aad("account-key", user_id))
wrapped_privkeys  = enc(AK,  json{xw_sk, sig_sk, pv},    aad("user-private-keys", user_id))
                    (pv = personal vault id: authenticated, so the server can't swap the personal vault)
public_keys       = { xw_pk, sig_pk, self_sig }
self_sig          = Ed25519(sig_sk, "paopass/v1/public-keys" ‖ lp(user_id) ‖ xw_pk ‖ sig_pk)
```

Fingerprint shown to humans for out-of-band verification:

```
h = SHA-512("paopass/v1/fingerprint" ‖ lp(user_id) ‖ xw_pk ‖ sig_pk)
fingerprint = for i in 0..7: u40be(h[5i .. 5i+5]) mod 100000, zero-padded to 5 digits, space-joined
              (Signal-style safety number, 8 groups of 5 digits)
```

### 3.6 Recovery key (optional, Recovery Kit)

32 random bytes `RK`, printed as `PPR1-` + Crockford base32 of `RK ‖ SHA-256("paopass/v1/recovery-key" ‖ RK)[0..2]`.

```
wrapped_ak_recovery = enc(HKDF(RK, salt="", info="paopass/v1/recovery"), AK, aad("account-key-recovery", user_id))
recovery_auth       = HKDF(RK, salt="", info="paopass/v1/recovery-auth")          (sent once, to reset)
recovery_verifier   = SHA-256(recovery_auth)                                         (stored by the server)
```

Reset: the client proves `recovery_auth`, receives `wrapped_ak_recovery`, unwraps AK, registers
a new OPAQUE record with a new master password and a **new Secret Key**, re-wraps AK under the
new KEK, and installs a **new** RK. The server revokes every session and clears two-factor.

### 3.7 Changing the master password

The Secret Key and AK stay; only the password-derived layer changes. After a fresh OPAQUE
re-authentication (which also yields the current `export_key`, hence `KEK_old`), the client runs a
new OPAQUE registration with `opaque_password(new_password, SK)`, derives `KEK_new` from its
`export_key` and sends

```
wrapped_ak' = enc(KEK_new, dec(KEK_old, wrapped_ak), aad("account-key", user_id))
```

with the new registration record and the `wrapped_ak` it started from. The server replaces record
and wrapped key in one batch only if its stored `wrapped_ak` still equals that value (otherwise
409), signs out every other session, logs `password.changed` and e-mails the user. The device then
re-wraps its local copy of AK (§5.3) with the new password. Other devices keep their old local
wrap until they log in again with the new password.

### 3.8 Device setup code

A convenience to set up another device: everything needed except the master password.

```
PPS1-<b64u(0x01 ‖ lp16(origin) ‖ lp16(email) ‖ lp16(SK) ‖ checksum)>
lp16(x)  = u16be(len(x)) ‖ x            (UTF-8 for text, the 16 raw bytes for SK)
checksum = SHA-256("paopass/v1/setup-code" ‖ everything before it)[0..2]
```

It contains the Secret Key, so it is as sensitive as the Emergency Kit (and caught by the
`paopass-setup-code` gitleaks rule). Parsing rejects a wrong prefix, version, length, encoding or
checksum. It never contains the master password.

## 4. Vaults and items

### 4.1 Vault key (VK)

32 random bytes per vault, with an integer `key_version` (starts at 1, incremented on rotation,
e.g. after removing a member).

**Vaults you own**: your copy of VK is wrapped with your Account Key,
`enc(AK, VK, aad("vault-key-self", vault_id, user_id, key_version))`. A public-key seal can be
produced by anyone (including the server), so it is never accepted as the key of a vault you own.

**Vaults owned by someone else**: VK is delivered by hybrid sealing:

```
seal(pk_xw, pt, aad):
  (ct_kem, ss) = XWing.Encapsulate(pk_xw)
  K            = HKDF-SHA256(ikm = ss, salt = "", info = "paopass/v1/seal", L = 32)
  return ct_kem[1120] ‖ enc(K, pt, aad)

vault_key_for_member = seal(member.xw_pk, VK, aad("vault-key", vault_id, member_id, key_version))
```

### 4.2 Item key (IK) and item content

Each item has its own random 32-byte IK, so a ciphertext leak is scoped to one item and an item
can be shared/moved by re-wrapping a single key.

```
wrapped_ik = enc(VK, IK,                 aad("item-key", vault_id, item_id, key_version))
content    = enc(IK, json(item_payload), aad("item",     vault_id, item_id, str(item_version)))
```

A **fresh IK is generated for every version**, so someone who once held an item key (e.g. a
member removed from a shared vault) can't read later versions.

`item_version` is a client-maintained counter, incremented on every edit and also stored inside
`item_payload`. Clients remember the highest version they have seen per item and refuse to
display a lower one (rollback protection); the decrypted inner version must equal the AAD
version.

**Everything user-visible is inside `item_payload`**: title, URLs, usernames, notes, folder,
tags, icon hint, custom fields, TOTP secrets, passkeys. The server sees only ids, sizes,
timestamps and the vault an item belongs to.

### 4.3 Attachments

Attachment key `FK` (32 bytes, one per file) is stored inside the item payload. The file is
split into 64 KiB segments; segment _i_ is `enc(FK, seg_i, aad("attachment", attachment_id, str(i), last?"1":"0"))`
and the stored object is the concatenation. The `last` flag prevents truncation; the index
prevents reordering; the attachment id prevents splicing between files. Moving an item to
another vault re-encrypts its attachments under new ids.

### 4.4 Vault membership manifest (shared vaults)

```
manifest = json{ vault_id, version, prev_hash, members: [{ user_id, role, fingerprint }] }
signature = Ed25519(owner.sig_sk, "paopass/v1/manifest" ‖ canonical_json(manifest))
```

The manifest also carries `keyVersion` and `keyCommit = HMAC-SHA256(VK, "paopass/v1/vault-key-commit" ‖ lp(vault_id) ‖ lp(key_version))`.
A member uses a sealed VK only if it matches the commitment in a valid owner-signed manifest
that lists them; otherwise the vault is treated as untrusted (no reads, no writes).

Canonical form: JSON with fixed key order `{vaultId, version, ownerId, prevHash, keyVersion, keyCommit, members}`,
members sorted by `userId`, each `{userId, role, fingerprint}`. Only the owner changes
membership; every change is version + 1 with `prevHash = b64u(SHA-256(canonical(previous)))`.

Clients verify the manifest of every shared vault after each sync against the owner's public
keys (`sig_pk` and `xw_pk`), pinned on first use (TOFU) — a later change of those keys raises a
warning instead of being trusted. The owner's entry in `members` must carry the fingerprint
(§3.5) recomputed from the keys that verified the signature; displayed safety numbers are always
recomputed from keys, never read from a manifest. A manifest that fails verification, omits the
current user, or whose version is lower than the highest seen raises an integrity warning and
makes a vault owned by someone else unusable. Each vault's owner and kind are pinned on first
sight. The owner only builds a new manifest on top of one that verifies under their own key,
seals to a new member only after the user confirms the safety number (the client re-checks it
against a fresh directory copy, which only catches keys changing in between: the human
comparison is what defeats a substituted key), and at rotation seals only to keys whose
fingerprint equals the one recorded (and signed) in the manifest.

TOFU alone would let a server introduce a vault whose key it chose, owned by an account it
controls or by a real user with substituted keys. So a member writes into a vault owned by
someone else only after confirming that owner's safety number on this device: the client
stores the confirmed fingerprint locally (with the pins) and refuses to encrypt anything under
that vault's key (`vault_unverified`) while the owner's pinned fingerprint differs from it;
reading is allowed and marked unverified. Confirmation happens by comparing the number in
person or on a call, by sharing a vault with that person after comparing it, or from an invite
link whose `#fp=` fragment (never sent to the server) carries the inviter's fingerprint and
matches exactly one directory entry.

**Removing a member rotates the vault key** (`key_version + 1`): a fresh VK is sealed to each
remaining member, every item key is re-wrapped under it (item content is untouched), the vault
metadata is re-encrypted, and item history encrypted under the old key is discarded. Anything
the removed member already decrypted may have been copied; the UI tells the owner to change
those passwords.

## 5. Sessions and device binding

- On first login each device creates a non-extractable ECDSA P-256 key pair (WebCrypto) and
  registers its public key (JWK thumbprint, RFC 7638) with the session.
- The server issues an access token (5 min) and a refresh token (rotating). Both are bound to
  the device key thumbprint. A session ends when its refresh token goes unused for 14 days, and in
  any case `SESSION_MAX_DAYS` (default 90) after login.
- Access tokens are `pp2.<kid>.<claims>.<HMAC>`, with keys derived from `TOKEN_KEY` by HKDF.
  During a key rotation `TOKEN_KEY_PREVIOUS` is accepted for verifying tokens and opening sealed
  tickets and server-side secrets (TOTP seeds are re-sealed under the new key on use), never for
  issuing.
- Every API request carries `PP-Proof`, a compact signature by the device key over
  `"paopass/v1/proof" ‖ lp(method) ‖ lp(path+query) ‖ lp(iat) ‖ lp(sha256(access_token)) ‖ lp(sha256(body))`
  (`"stream"` instead of the body hash for streamed attachment uploads). The server rejects
  proofs more than 30 s off, signed by another key, or for a different body. Proofs of
  state-changing requests (POST/PUT/PATCH/DELETE, except the read-only `POST /sync`) are single
  use: the server records SHA-256 of the signature until the proof would be stale anyway. A
  stolen token alone is useless, and every request also checks that its session is still live.
- At `login/finish` the device also signs `"paopass/v1/device-login" ‖ lp(sha256(ticket)) ‖ lp(user_id)`:
  knowing a device's public key is not enough to be treated as that (already trusted) device.
- The refresh token is stored on the device encrypted under AK, so a locked device can't call
  the API at all.
- Step-up: recovery-kit changes, two-factor and security-key changes, revoking a device,
  deleting a vault, admin invites, disabling, role changes and deletions, changing the master
  password and deleting the account require a fresh OPAQUE re-authentication on the same session
  (within 5 minutes).
- Realtime: the WebSocket ticket (30 s, single use, consumed by the user's hub object) is offered
  as the subprotocol `paopass.ticket.<ticket>` next to `paopass.v1`, never in the URL.
- The OPAQUE `session_key` is used once, to authenticate the device-key registration message at
  `login/finish` (HMAC), binding the device key to the authenticated OPAQUE exchange.

### 5.1 Second factors

Required only when a login comes from a device the server doesn't know yet. TOTP (RFC 6238,
seed encrypted at rest under a `TOKEN_KEY`-derived key, each time step usable once, plus ten
single-use recovery codes) or WebAuthn. For WebAuthn the relying party is the instance: RP ID =
hostname of `INSTANCE_ORIGIN`, expected origin = `INSTANCE_ORIGIN`, attestation `none`, user
verification preferred. The assertion challenge travels inside the sealed login ticket, is
accepted once, and the stored sign counter must grow (when the authenticator keeps one), so an
assertion phished on another origin or replayed, or a cloned key, is refused. Two-factor protects
the login; vault data never depends on it.

### 5.2 Activity log hash chain

Each audit row of a user stores `prev_hash` and

```
hash = b64u(SHA-256(lp("paopass/v1/audit") ‖ lp(prev_hash) ‖ lp(json[user_id, at, event, device_id, ip, country, ua, detail])))
```

with `prev_hash = ""` for the first row. A database trigger aborts any insert whose `prev_hash`
is not the current chain head (the writer re-reads the head and retries), so concurrent writers
can neither fork a chain nor silently drop an event. Clients check every hash and link they
fetch and pin the newest verified row on the device. Rows without a hash (written before
chaining existed) are accepted only before the first hashed row, which must then have
`prev_hash = ""`. A device with a pin pages back until the pinned row is included and requires
it unchanged with an unbroken chain from it to the head; a missing pinned row is a break unless
it is older than the 365-day retention. So editing, deleting or truncating history the device
has seen is visible. The server holds no key here: rows written after a device's last check can
be rewritten until some device verifies them.

### 5.3 Local unlock

Each trusted device keeps `enc(Argon2id(opaque_password, salt), AK, aad("local-account-key", user_id))`
(m = 64 MiB, t = 3, p = 4) to unlock offline, plus SK and the refresh token encrypted under AK.

### 5.4 PIN unlock

Optional, per device, in place of the master password (also after a restart). A 6-digit PIN has
10⁶ values, so it never protects a key alone: half of the wrapping key lives on the server, which
counts attempts.

Setting it (unlocked, master password checked locally and by a step-up):

```
salt  = random(16)                       share = random(32)            (client)
P     = Argon2id(PIN, salt)              same cost as §5.3
V     = HKDF(P, salt, "paopass/v1/pin-verifier")
W     = HKDF(P ‖ share, salt, "paopass/v1/pin-wrap")
device keeps  pin = { salt, enc(W, AK, aad("pin-account-key", user_id, device_jkt)) }
server keeps  device_pins = { device_id, sha256(V), share, failures = 0 }   (PUT /account/pin)
```

`share` is never stored on the device. Unlocking, the device sends `{user_id, device_jkt, V}` to
`POST /auth/pin/unlock` with a `PP-Proof` over the label `"paopass/v1/pin-unlock:" ‖ user_id` in
place of an access token (a locked device can't open its refresh token); the proof is single use.
The server requires a non-revoked device of an enabled user **with a live session** (not revoked,
expired or idle), then atomically spends an attempt (`failures + 1`, only while below 5) before
comparing `sha256(V)` in constant time. A match resets the count and returns `share`; the device
derives `W`, opens AK and resumes as in §5.3. A miss returns the attempts left; the fifth deletes
the row (`pin.erased` in the activity log and an e-mail), and the device drops its `pin` wrap. A
share that doesn't open the wrap is refused (`pin_mismatch`) without erasing anything.

The row is also deleted by turning the PIN off, logout, revoking the device, a new login on it,
a master password change (every device of the account) and recovery. PIN unlock needs the
network; offline, the master password (§5.3) still works.

## 6. Exports

An export is the user's own copy of everything they can read, made and opened on the client.
It does not depend on the server, its secrets or its domain: with the export password (encrypted
form) a third-party program can read it. Implementations: `packages/core/src/import/paopass.ts`
(PaoPass), `scripts/decrypt-export.mjs` (independent, offline, `node:crypto` only).

### 6.1 Encrypted export (`.ppx`)

```
offset  length  field
0       4       magic "PPX1" (50 50 58 31)
4       16      salt, random
20      4       u32be  m  Argon2id memory in KiB      (PaoPass writes 65536 = 64 MiB)
24      4       u32be  t  Argon2id iterations          (3)
28      4       u32be  p  Argon2id parallelism (lanes) (4)
32      1       0x01   enc version (§2.2)
33      12      nonce, random
45      n       AES-256-GCM ciphertext of utf8(JSON), §6.2
45+n    16      GCM tag (128 bits)
```

```
K   = Argon2id(password = utf8(NFKC(export password)), salt, m, t, p, tag length = 32 bytes)
      (Argon2 version 0x13, no secret, no associated data)
AAD = aad("export") = "paopass/v1" ‖ u32be(6) ‖ "export"            (§2.1)
    = 70616f706173732f7631 00000006 6578706f7274                     (hex, 20 bytes)
pt  = AES-256-GCM-Decrypt(K, nonce, ciphertext ‖ tag, AAD)
```

The password is normalised with Unicode NFKC before UTF-8 encoding (so "ﬁ" and "fi" are the same
password); PaoPass requires at least 8 characters. Everything after the magic is authenticated
(the salt and the parameters through K, the rest by GCM): any change fails decryption with the
same error as a wrong password. Readers MUST refuse hostile parameters before running Argon2id:
`m > 262144` (256 MiB), `t ∉ [1, 10]`, `p ∉ [1, 8]` or `m < 8·p`. Writers today always use
m = 65536, t = 3, p = 4; the parameters are in the header so they can grow without a new magic.

### 6.2 Export JSON (the plaintext, or the whole file for a plaintext export)

```
{
  "format":     "paopass-export",
  "version":    1,
  "exportedAt": <ms since the Unix epoch>,
  "vaults": [ { "name": <vault name>,
                "unverified": true   (optional, additive: shared with the exporter, owner not confirmed §4.4; importers skip it unless asked)
                "items": [ <item payload (§4.2)> + optional "trashed": true ] } ],
  "files":  [ { "attachmentId": <uuid>, "name": <file name>, "mime": <media type>,
                "size": <bytes>, "data": <standard padded base64, RFC 4648 §4> } ]   (optional)
}
```

- One entry per vault the user can read (their own and shared ones), each with all its items,
  including those in the Trash (`"trashed": true`).
- An item is the decrypted payload of §4.2 as defined in `packages/core/src/items/model.ts`:
  common fields `type` (`login`, `note`, `card`, `identity`, `sshKey`, `wifi`, `alias`, `custom`),
  `title`, `note`, `favorite`, `totpFavorite`, `folder`, `tags`, `fields` (`[{ name, kind, value }]`, kind
  `text|hidden|totp|date|url|email|phone`), `attachments` (`[{ id, name, size, mime, key, chunks }]`; `chunks` is reserved, always 0, and readers ignore it),
  `createdAt`, `updatedAt` (ms), `importedFrom`; plus per type: login `username`, `email`,
  `password`, `urls` (`[{ url, match? }]`), `totp` (otpauth URI or base32), `passkeys`
  (`[{ credentialId, rpId, rpName?, userHandle, userName, userDisplayName?, privateKey?
(PKCS#8, base64url), algorithm, signCount, createdAt }]`), `alias`, `passwordUpdatedAt`; card
  `cardholder`, `number`, `expMonth`, `expYear`, `cvv`, `pin`, `brand`; identity `fullName`,
  `firstName`, `middleName`, `lastName`, `email`, `phone`, `birthdate`, `gender`, `company`,
  `jobTitle`, `address1`, `address2`, `city`, `state`, `postalCode`, `country`; sshKey
  `privateKey`, `publicKey`, `fingerprint`; wifi `ssid`, `password`, `security`; alias `address`.
  Absent fields are omitted. `attachments[].key` is the file key on the old server (§4.3): useless
  without that server's ciphertext, and dropped by importers.
- `files` (added later, **additive**): the plaintext of attachments, present only when the user
  ticked "Include attachment files" (the default when they have any). Each entry belongs to the
  item whose `attachments[].id` equals `attachmentId`, and writers reference each file from one
  item only: attachment ids aren't secret (any member reads a vault's attachment records, the
  server knows them all), so when several items reference one id the exporter keeps the reference
  of the item the server stored the file for (its vault, and its item when the server's
  attachment listing names it), preferring a vault the exporter owns, then one they verified, and
  leaves the others' references out (the export screen lists them). References it can't tell
  apart (a server that doesn't name the item, both in one vault) all stay. Readers MUST NOT give
  a file whose id more than one item references to any of them: they keep the item without it
  and say the file is in the export. Exports made before this rule may carry such references
  (a hostile member could plant a victim's id in an item of a vault that sorts first).
  At most 100 MiB of files per export
  (`EXPORT_FILES_LIMIT`). An export without `files` (made without the option, or before it
  existed) is the original v1 format and imports unchanged; `version` stays 1, and readers MUST
  ignore fields they don't know.

**Not included:** Send links (§7), the activity log (§5.2), signed-in devices and sessions,
two-factor and security-key settings, the Recovery Kit, vault membership and sharing (manifests
§4.4), and the server-side state of aliases (an alias item keeps its address, but forwarding
lives on the server). Item version history is not exported.

**Import** (`fromPaoPassExport`): every item is re-validated as untrusted input, attachment
references are removed, and each file in `files` is encrypted again under a fresh key and id and
uploaded with its item when the target server has attachment storage; otherwise the item is
imported and the user is told how many files were not. A file that more than one item claims is
attached to none and counted apart (`ambiguousFiles`) from references whose file isn't in the
export.

A **plaintext export** is the same JSON written directly to a `.json` file, behind a warning.
The **Bitwarden-compatible export** (`packages/core/src/import/bitwarden-export.ts`) is a different,
lossy format for leaving PaoPass: Bitwarden's unencrypted JSON, no attachments, Trash or passkeys.
It can't mark a vault `unverified`, so shared vaults whose owner the exporter never confirmed are
left out (and counted) unless they tick "Include shared vaults you haven't verified".

### 6.3 Reading an export without PaoPass

```
pnpm decrypt-export <file.ppx> [--out file.json | --out -] [--files <dir>]
```

`scripts/decrypt-export.mjs` re-implements §6.1 on `node:crypto` (Node ≥ 24.7 for Argon2id),
makes no network request, reads the password without echo (or from piped stdin), writes the
JSON with mode 0600 without overwriting anything, and with `--files` writes each attachment to
`<dir>/<vault>/<item>/<name>`, or to `<dir>/_ambiguous/<attachmentId>/<name>` when more than one
item claims it (§6.2). Its test decrypts a frozen export written by PaoPass
(`scripts/test/fixtures/export-v1-files.ppx`) and the PPX1 golden vector. On Node older than
24.7 it falls back to `hash-wasm` for Argon2id (after `pnpm install`). Another implementation must
support Argon2id with 4 lanes (`p = 4`): libsodium's `crypto_pwhash` fixes parallelism at 1 and
can't read these files; the reference C implementation (for example Python's `argon2-cffi`) can.

## 7. Send links

`https://host/send#<id>.<key>` — `id` is 16 random bytes and `key` 32 random bytes, both chosen
by the client; the fragment never reaches the server.

```
M      = key                                                   (no password)
M      = HKDF(key ‖ Argon2id(password, salt), info="paopass/v1/send-password")   (with password)
body   = enc(HKDF(M, info="paopass/v1/send-enc"), json{text, title}, aad("send", id))
auth   = HKDF(M, info="paopass/v1/send-auth");  server stores SHA-256(auth)
```

Opening is a POST that must present `auth`; only then is a view counted, so someone who only
knows the id (or a link-preview bot doing GETs) can neither read nor burn the link, and a wrong
password costs no view. Ten wrong keys or passwords within an hour lock the Send for an hour
(`apps/server/src/lib/ratelimit.ts`); bot protection, when on, keeps scripts from doing that.
Views and expiry are enforced by the server.

## 8. Known limitations (documented on purpose)

- JavaScript cannot guarantee secret erasure from memory; keys live as long as the unlocked
  session. Auto-lock clears references and, where possible, uses non-extractable `CryptoKey`s.
- Ed25519 signatures are not post-quantum. A future quantum adversary could forge _new_
  manifests, but could not decrypt recorded traffic. Upgrade path: hybrid Ed25519 + ML-DSA-65.
- PIN unlock (§5.4) trusts the server to count attempts: whoever holds both the server database
  and a copy of the device's storage can try all 10⁶ PINs offline. Either one alone can't.
- The server learns metadata: number of items, sizes, timestamps, vault membership graph, alias
  addresses (needed to route mail), and IP addresses.
