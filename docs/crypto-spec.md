# PaoPass cryptography specification — v1

Status: draft, implemented in `packages/core/src/crypto/`. Every construction here has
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
  page access, a malicious web-vault JS bundle served by a compromised server (mitigated by the
  store-signed extension being the recommended client; reproducible builds are planned).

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
(`identifiers = { client: user_id, server: <instance origin> }`) so a record cannot be replayed
against another PaoPass instance.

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

Clients verify the manifest of every shared vault after each sync against the owner's signing
key, pinned on first use (TOFU) — a later change of that key raises a warning instead of being
trusted. A manifest that fails verification, omits the current user, or whose version is lower
than the highest seen raises an integrity warning and makes a vault owned by someone else
unusable. Each vault's owner and kind are pinned on first sight. The owner only builds a new
manifest on top of one that verifies under their own key, seals to a new member only after the
user confirms the safety number, and at rotation seals only to keys whose fingerprint equals
the one recorded (and signed) in the manifest.

**Removing a member rotates the vault key** (`key_version + 1`): a fresh VK is sealed to each
remaining member, every item key is re-wrapped under it (item content is untouched), the vault
metadata is re-encrypted, and item history encrypted under the old key is discarded. Anything
the removed member already decrypted may have been copied; the UI tells the owner to change
those passwords.

## 5. Sessions and device binding

- On first login each device creates a non-extractable ECDSA P-256 key pair (WebCrypto) and
  registers its public key (JWK thumbprint, RFC 7638) with the session.
- The server issues an access token (5 min) and a refresh token (rotating, 30 days idle). Both
  are bound to the device key thumbprint (`cnf.jkt`).
- Every API request carries `PP-Proof`, a compact signature by the device key over
  `"paopass/v1/proof" ‖ lp(method) ‖ lp(path+query) ‖ lp(iat) ‖ lp(sha256(access_token)) ‖ lp(sha256(body))`
  (`"stream"` instead of the body hash for streamed attachment uploads). The server rejects
  proofs older than 60 s, signed by another key, or for a different body. A stolen token alone
  is useless, and every request also checks that its session hasn't been revoked.
- At `login/finish` the device also signs `"paopass/v1/device-login" ‖ lp(sha256(ticket)) ‖ lp(user_id)`:
  knowing a device's public key is not enough to be treated as that (already trusted) device.
- The refresh token is stored on the device encrypted under AK, so a locked device can't call
  the API at all.
- Recovery-kit changes and enabling/disabling two-factor require a fresh OPAQUE
  re-authentication on the same session (within 5 minutes).
- The OPAQUE `session_key` is used once, to authenticate the device-key registration message at
  `login/finish` (HMAC), binding the device key to the authenticated OPAQUE exchange.

## 6. Exports

Encrypted export: `PPX1` magic ‖ salt[16] ‖ Argon2id(m=64 MiB, t=3, p=4) params ‖ `enc(K, json(export), aad("export"))`.
Plaintext export is JSON and the UI warns about it.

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
password costs nothing. Views and expiry are enforced by the server.

## 8. Known limitations (documented on purpose)

- JavaScript cannot guarantee secret erasure from memory; keys live as long as the unlocked
  session. Auto-lock clears references and, where possible, uses non-extractable `CryptoKey`s.
- Ed25519 signatures are not post-quantum. A future quantum adversary could forge _new_
  manifests, but could not decrypt recorded traffic. Upgrade path: hybrid Ed25519 + ML-DSA-65.
- The server learns metadata: number of items, sizes, timestamps, vault membership graph, alias
  addresses (needed to route mail), and IP addresses.
