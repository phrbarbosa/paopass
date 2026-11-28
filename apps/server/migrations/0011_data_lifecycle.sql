-- R2 objects to delete. Rows that point at an object (attachments, purged vaults, deleted accounts)
-- enqueue its key in the same batch that deletes them; the cron drains the queue in bounded steps.
CREATE TABLE r2_deletions (
  key          TEXT PRIMARY KEY,
  enqueued_at  INTEGER NOT NULL
);
CREATE INDEX r2_deletions_at ON r2_deletions(enqueued_at);

-- Highest rev of a tombstone purged from this vault: a client whose cursor is older missed a
-- deletion and must resync the vault from scratch.
ALTER TABLE vaults ADD COLUMN purged_rev INTEGER NOT NULL DEFAULT 0;

-- Small persistent cursors for bounded cron work (e.g. the R2 reconciliation listing).
CREATE TABLE maintenance_state (
  k  TEXT PRIMARY KEY,
  v  TEXT NOT NULL
);

CREATE INDEX items_deleted ON items(deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX vaults_deleted ON vaults(deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX attachments_vault ON attachments(vault_id);
