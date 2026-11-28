-- E-mail aliases (hide-my-email). The alias address and its destination must be readable by
-- the server to route mail; everything the user writes about an alias lives in an
-- encrypted vault item instead.
CREATE TABLE aliases (
  address            TEXT PRIMARY KEY COLLATE NOCASE,
  user_id            TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  destination        TEXT NOT NULL COLLATE NOCASE,
  enabled            INTEGER NOT NULL DEFAULT 1,
  created_at         INTEGER NOT NULL,
  forwarded          INTEGER NOT NULL DEFAULT 0,
  blocked            INTEGER NOT NULL DEFAULT 0,
  last_forwarded_at  INTEGER
);
CREATE INDEX aliases_user ON aliases(user_id);
