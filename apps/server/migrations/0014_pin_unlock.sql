-- PIN unlock (crypto-spec §5.4): the server half of a device's PIN wrap. The device keeps the
-- Account Key wrapped under HKDF(Argon2id(PIN) ‖ share); `share` lives only here and is released
-- after the device proves the PIN (a hash of an HKDF output of Argon2id(PIN)). Each attempt is
-- counted before it is checked; the fifth wrong one deletes the row, and the PIN is gone.
CREATE TABLE device_pins (
  device_id      TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  verifier_hash  TEXT NOT NULL,                  -- b64u(sha256(verifier))
  share          TEXT NOT NULL,                  -- b64u, 32 random bytes from the client
  failures       INTEGER NOT NULL DEFAULT 0,
  created_at     INTEGER NOT NULL
);
CREATE INDEX device_pins_user ON device_pins(user_id);
