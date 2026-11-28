-- PaoPass schema v1. Every column that holds user secrets holds ciphertext produced on
-- the client (see docs/crypto-spec.md). The server can read ids, sizes, timestamps,
-- membership and the e-mail address used to log in; nothing else.

CREATE TABLE users (
  id                    TEXT PRIMARY KEY,                -- UUID, OPAQUE user identifier
  email                 TEXT NOT NULL UNIQUE COLLATE NOCASE,
  role                  TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
  opaque_record         TEXT NOT NULL,                   -- OPAQUE registration record (b64u)
  wrapped_ak            TEXT NOT NULL,                   -- enc(KEK, AK)
  wrapped_private_keys  TEXT NOT NULL,                   -- enc(AK, {xwing sk, ed25519 sk})
  enc_pk                TEXT NOT NULL,                   -- X-Wing public key
  sign_pk               TEXT NOT NULL,                   -- Ed25519 public key
  self_sig              TEXT NOT NULL,
  account_rev           INTEGER NOT NULL DEFAULT 1,      -- bumps when memberships/keys change
  created_at            INTEGER NOT NULL,
  updated_at            INTEGER NOT NULL,
  disabled_at           INTEGER
);

CREATE TABLE invites (
  code_hash   TEXT PRIMARY KEY,                          -- sha256(code), code shown once
  email       TEXT NOT NULL COLLATE NOCASE,
  role        TEXT NOT NULL CHECK (role IN ('admin', 'member')),
  created_by  TEXT NOT NULL REFERENCES users(id),
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  used_at     INTEGER,
  used_by     TEXT REFERENCES users(id)
);

CREATE TABLE devices (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  jkt           TEXT NOT NULL,                           -- RFC 7638 thumbprint of device key
  jwk           TEXT NOT NULL,                           -- device ECDSA P-256 public key
  created_at    INTEGER NOT NULL,
  last_seen_at  INTEGER NOT NULL,
  revoked_at    INTEGER,
  UNIQUE (user_id, jkt)
);
CREATE INDEX devices_user ON devices(user_id);

CREATE TABLE sessions (
  id                 TEXT PRIMARY KEY,
  user_id            TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id          TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  refresh_hash       TEXT NOT NULL UNIQUE,               -- sha256(current refresh token)
  prev_refresh_hash  TEXT,                               -- reuse of this => token theft => revoke
  created_at         INTEGER NOT NULL,
  last_used_at       INTEGER NOT NULL,
  expires_at         INTEGER NOT NULL,
  revoked_at         INTEGER
);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX sessions_prev ON sessions(prev_refresh_hash);

CREATE TABLE vaults (
  id                TEXT PRIMARY KEY,
  owner_id          TEXT NOT NULL REFERENCES users(id),
  kind              TEXT NOT NULL CHECK (kind IN ('personal', 'shared')),
  rev               INTEGER NOT NULL DEFAULT 1,          -- bumps on every change inside the vault
  key_version       INTEGER NOT NULL DEFAULT 1,
  meta              TEXT NOT NULL,                       -- enc(VK, {name, icon, ...})
  manifest          TEXT,                                -- signed membership manifest (shared)
  manifest_version  INTEGER NOT NULL DEFAULT 0,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  deleted_at        INTEGER
);

CREATE TABLE vault_members (
  vault_id     TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role         TEXT NOT NULL CHECK (role IN ('owner', 'manage', 'write', 'read')),
  key_version  INTEGER NOT NULL,
  sealed_key   TEXT NOT NULL,                            -- seal(member X-Wing pk, VK)
  added_by     TEXT NOT NULL REFERENCES users(id),
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (vault_id, user_id)
);
CREATE INDEX vault_members_user ON vault_members(user_id);

CREATE TABLE items (
  id           TEXT PRIMARY KEY,                         -- client-generated UUID (bound in AAD)
  vault_id     TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
  rev          INTEGER NOT NULL,                         -- vault rev at last change (sync cursor)
  version      INTEGER NOT NULL,                         -- client edit counter (bound in AAD)
  key_version  INTEGER NOT NULL,
  wrapped_key  TEXT,                                     -- NULL for tombstones
  content      TEXT,                                     -- NULL for tombstones
  size         INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  trashed_at   INTEGER,                                  -- in trash, auto-purged after 30 days
  deleted_at   INTEGER                                   -- tombstone, kept for sync
);
CREATE INDEX items_vault_rev ON items(vault_id, rev);

CREATE TABLE item_history (
  item_id      TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  version      INTEGER NOT NULL,
  key_version  INTEGER NOT NULL,
  wrapped_key  TEXT NOT NULL,
  content      TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (item_id, version)
);

CREATE TABLE audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    TEXT,
  at         INTEGER NOT NULL,
  event      TEXT NOT NULL,
  device_id  TEXT,
  ip         TEXT,
  country    TEXT,
  ua         TEXT,
  detail     TEXT
);
CREATE INDEX audit_user_at ON audit_log(user_id, at);
