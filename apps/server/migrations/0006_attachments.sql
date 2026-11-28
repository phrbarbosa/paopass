-- Encrypted attachments live in R2 at v/<vault_id>/<attachment_id>; this table tracks
-- ownership, size (quota) and the item they belong to. Names/types/keys are in the item.
CREATE TABLE attachments (
  id          TEXT PRIMARY KEY,
  vault_id    TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
  item_id     TEXT NOT NULL,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  size        INTEGER NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX attachments_item ON attachments(item_id);
CREATE INDEX attachments_user ON attachments(user_id);
