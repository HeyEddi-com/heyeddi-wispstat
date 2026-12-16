-- One-time set-password links for people invited to a site. The token is stored as a hash.
CREATE TABLE invites (
  token_hash BLOB PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_invites_user ON invites(user_id);

-- One account per email, whatever the capitalisation.
CREATE UNIQUE INDEX idx_users_email_ci ON users(lower(email)) WHERE email IS NOT NULL;
