-- Public canon only. Runtime ledgers and SaveGame never enter this database.
-- Arbitrary authored finite JSON retains extra fields, arrays and nulls losslessly.
CREATE TABLE canon_definition (
  kind TEXT NOT NULL CHECK(length(kind) > 0),
  id TEXT NOT NULL CHECK(length(id) > 0),
  data TEXT NOT NULL CHECK(json_valid(data) AND json_type(data) = 'object'),
  PRIMARY KEY (kind, id)
) WITHOUT ROWID;
