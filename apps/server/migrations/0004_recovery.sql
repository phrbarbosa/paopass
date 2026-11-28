-- Recovery Kit (crypto-spec §3.6): a printed recovery key RK wraps the Account Key.
-- The server stores only SHA-256(HKDF(RK, "recovery-auth")) to authorise a reset.
ALTER TABLE users ADD COLUMN wrapped_ak_recovery TEXT;
ALTER TABLE users ADD COLUMN recovery_verifier TEXT;
