-- Private character identity and opaque whole SaveGame output; never public canon.
-- Names and usernames are separate globally unique namespaces (owner ruling).
CREATE TABLE IF NOT EXISTS characters (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  canonical_name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS characters_by_account ON characters(account_id, id);
-- Migrate the legacy literal cap; every connection supplies the public-canon reader.
-- Replacing the trigger is atomic; existing identities and saves are never touched.
DROP TRIGGER IF EXISTS characters_cap;
CREATE TRIGGER characters_cap BEFORE INSERT ON characters
WHEN (SELECT count(*) FROM characters WHERE account_id = NEW.account_id) >= character_slots()
BEGIN SELECT RAISE(ABORT, 'Character limit is ' || CAST(character_slots() AS INTEGER) || ' per account'); END;
CREATE TABLE IF NOT EXISTS character_saves (
  character_id TEXT PRIMARY KEY NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  data TEXT NOT NULL CHECK(json_valid(data))
) STRICT;
-- data is exactly SaveGame.save(): {authorityKey: completeSnapshot}.
-- No extracted stats, parallel authority records, protocol envelopes or versions.
