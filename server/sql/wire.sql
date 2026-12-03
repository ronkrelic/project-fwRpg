-- Private wire plumbing; no new framework system or saved authority.
CREATE TABLE IF NOT EXISTS admin_accounts (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  credential_salt TEXT NOT NULL,
  credential_hash TEXT NOT NULL,
  singleton INTEGER UNIQUE CHECK(singleton=1)
);
-- Marker 1 belongs permanently to the bootstrap founder; ordinary admins use NULL.
CREATE TRIGGER IF NOT EXISTS admin_founder_immutable
BEFORE UPDATE OF singleton ON admin_accounts WHEN OLD.singleton IS NOT NEW.singleton
BEGIN SELECT RAISE(ABORT, 'Founder marker is immutable'); END;
CREATE TRIGGER IF NOT EXISTS admin_founder_permanent
BEFORE DELETE ON admin_accounts WHEN OLD.singleton=1
BEGIN SELECT RAISE(ABORT, 'Founder is permanent'); END;
-- A whole opaque world SaveGame; never a character projection.
CREATE TABLE IF NOT EXISTS world_save (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  data TEXT NOT NULL CHECK(json_valid(data))
);
