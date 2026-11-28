-- Step-up authentication: sensitive account changes need a fresh OPAQUE proof on this session.
ALTER TABLE sessions ADD COLUMN reauth_at INTEGER;
