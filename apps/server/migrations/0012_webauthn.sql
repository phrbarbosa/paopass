-- WebAuthn credentials used as a second factor on new devices (phishing-resistant: bound to the
-- instance origin). Only public keys are stored; sign counters detect cloned authenticators.
CREATE TABLE webauthn_credentials (
  id            TEXT PRIMARY KEY,                -- credential id (b64u)
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  public_key    TEXT NOT NULL,                   -- COSE public key (b64u)
  counter       INTEGER NOT NULL DEFAULT 0,
  transports    TEXT,                            -- JSON array of authenticator transports
  backed_up     INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL,
  last_used_at  INTEGER
);
CREATE INDEX webauthn_user ON webauthn_credentials(user_id);
