-- Send: short-lived encrypted links. The key lives only in the link's #fragment.
CREATE TABLE sends (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ciphertext     TEXT NOT NULL,
  auth_hash      TEXT NOT NULL,        -- sha256(HKDF(key[, password], "send-auth"))
  password_salt  TEXT,                 -- present when a password is required
  max_views      INTEGER NOT NULL,
  views          INTEGER NOT NULL DEFAULT 0,
  expires_at     INTEGER NOT NULL,
  created_at     INTEGER NOT NULL
);
CREATE INDEX sends_user ON sends(user_id);
CREATE INDEX sends_expiry ON sends(expires_at);
