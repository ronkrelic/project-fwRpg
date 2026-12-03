-- Private wire plumbing; no new framework system or saved authority.
CREATE TABLE IF NOT EXISTS admin_accounts (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  credential_salt TEXT NOT NULL,
  credential_hash TEXT NOT NULL,
  singleton INTEGER NOT NULL DEFAULT 1 UNIQUE CHECK(singleton=1)
);
-- A whole opaque world SaveGame; never a character projection.
CREATE TABLE IF NOT EXISTS world_save (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  data TEXT NOT NULL CHECK(json_valid(data))
);
