-- Account keys: owner-level keys made in the dashboard, sent in the x-ws-service header.
-- Only a hash is stored. The key is shown once, when it is made.
CREATE TABLE IF NOT EXISTS account_keys (
  key_id TEXT PRIMARY KEY,
  label TEXT,
  key_hash BLOB NOT NULL,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  last_used_day TEXT,
  revoked_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_account_keys_hash ON account_keys (key_hash);
