-- Tamper evidence: every audit row carries SHA-256(prev_hash ‖ canonical row), chained per user
-- (crypto-spec §5.2). Rows written before this migration keep NULL and are not verifiable.
ALTER TABLE audit_log ADD COLUMN prev_hash TEXT;
ALTER TABLE audit_log ADD COLUMN hash TEXT;
CREATE INDEX audit_user_id ON audit_log(user_id, id);
