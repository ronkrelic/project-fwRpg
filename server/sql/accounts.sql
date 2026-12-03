-- Private online truth only. Never loaded by the public canon seam.
-- ASCII usernames are canonical lowercase; UNIQUE enforces race-safe identity.
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY NOT NULL,
  username TEXT NOT NULL UNIQUE CHECK(username = lower(username)),
  created_at TEXT NOT NULL,
  credential_salt TEXT NOT NULL CHECK(length(credential_salt) = 32),
  credential_hash TEXT NOT NULL CHECK(length(credential_hash) = 128)
) STRICT;
-- Future private record kinds share this transactional ledger, not public canon.
CREATE TABLE IF NOT EXISTS private_records (
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  data TEXT NOT NULL CHECK(json_valid(data)),
  PRIMARY KEY(kind, id)
) STRICT;
