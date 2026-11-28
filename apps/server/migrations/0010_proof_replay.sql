-- Replay cache for device proofs of state-changing requests (and other one-time values such as
-- WebAuthn challenges). jti = SHA-256 of the proof signature; rows are purged by the cron after exp.
CREATE TABLE proof_jti (
  jti  TEXT PRIMARY KEY,
  exp  INTEGER NOT NULL
);
CREATE INDEX proof_jti_exp ON proof_jti(exp);
