-- Second factor for logins on NEW devices. The TOTP secret must be readable by the server
-- to verify codes, so it is encrypted at rest with a key derived from the TOKEN_KEY secret
-- (it protects the login, not vault data, which stays end-to-end encrypted).
CREATE TABLE twofa (
  user_id         TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  totp_secret     TEXT NOT NULL,              -- enc(server key, secret)
  last_step       INTEGER NOT NULL DEFAULT 0, -- replay protection
  recovery_codes  TEXT NOT NULL,              -- JSON array of sha256(code), single use
  enabled_at      INTEGER NOT NULL
);
