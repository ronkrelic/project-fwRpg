-- Public canon only. Runtime ledgers and SaveGame never enter this database.
-- Arbitrary authored finite JSON retains extra fields, arrays and nulls losslessly.
CREATE TABLE canon_definition (
  kind TEXT NOT NULL CHECK(length(kind) > 0),
  id TEXT NOT NULL CHECK(length(id) > 0),
  data TEXT NOT NULL CHECK(json_valid(data) AND json_type(data) = 'object'),
  PRIMARY KEY (kind, id)
) WITHOUT ROWID;

-- Shared public character-slot policy. Solo reads this pulled value; no account is implied.
INSERT INTO canon_definition VALUES ('character-slots', 'default', '{"default":3}');

-- Example-project birth labels and additive tables. No rolls or gameplay effects.
INSERT INTO canon_definition VALUES ('birth-stat', 'strength', '{"label":"Strength","base":10}');
INSERT INTO canon_definition VALUES ('birth-stat', 'intelligence', '{"label":"Intelligence","base":10}');
INSERT INTO canon_definition VALUES ('birth-stat', 'wisdom', '{"label":"Wisdom","base":10}');
INSERT INTO canon_definition VALUES ('birth-stat', 'endurance', '{"label":"Endurance","base":10}');
INSERT INTO canon_definition VALUES ('birth-stat', 'agility', '{"label":"Agility","base":10}');
INSERT INTO canon_definition VALUES ('birth-stat', 'vitality', '{"label":"Vitality","base":10}');
INSERT INTO canon_definition VALUES ('birth-race', 'human', '{"label":"Human","adjustments":{"strength":0,"intelligence":0,"wisdom":0,"endurance":0,"agility":0,"vitality":0}}');
INSERT INTO canon_definition VALUES ('birth-race', 'orc', '{"label":"Orc","adjustments":{"strength":3,"intelligence":-2,"wisdom":-1,"endurance":2,"agility":0,"vitality":0}}');
INSERT INTO canon_definition VALUES ('birth-race', 'elf', '{"label":"Elf","adjustments":{"strength":0,"intelligence":2,"wisdom":0,"endurance":-1,"agility":2,"vitality":-1}}');
INSERT INTO canon_definition VALUES ('birth-race', 'dwarf', '{"label":"Dwarf","adjustments":{"strength":1,"intelligence":0,"wisdom":0,"endurance":2,"agility":-1,"vitality":2}}');
INSERT INTO canon_definition VALUES ('birth-class', 'warrior', '{"label":"Warrior","adjustments":{"strength":2,"intelligence":0,"wisdom":0,"endurance":2,"agility":0,"vitality":1}}');
INSERT INTO canon_definition VALUES ('birth-class', 'hunter', '{"label":"Hunter","adjustments":{"strength":0,"intelligence":0,"wisdom":2,"endurance":1,"agility":2,"vitality":0}}');
INSERT INTO canon_definition VALUES ('birth-class', 'rogue', '{"label":"Rogue","adjustments":{"strength":0,"intelligence":1,"wisdom":1,"endurance":0,"agility":3,"vitality":0}}');
INSERT INTO canon_definition VALUES ('birth-class', 'mage', '{"label":"Mage","adjustments":{"strength":-1,"intelligence":3,"wisdom":2,"endurance":0,"agility":0,"vitality":0}}');

-- Procedural creator offerings: labels/shape recipes and shared neutral swatches.
INSERT INTO canon_definition VALUES ('creator-hair', 'short', '{"label":"Short","shape":"short"}');
INSERT INTO canon_definition VALUES ('creator-hair', 'long', '{"label":"Long","shape":"long"}');
INSERT INTO canon_definition VALUES ('creator-hair', 'topknot', '{"label":"Topknot","shape":"topknot"}');
INSERT INTO canon_definition VALUES ('creator-hair', 'bald', '{"label":"Bald","shape":"bald"}');
INSERT INTO canon_definition VALUES ('creator-palette', 'default', '{"colors":["#000000","#1c1c1c","#383838","#555555","#717171","#8d8d8d","#aaaaaa","#c6c6c6","#e2e2e2","#ffffff"]}');
INSERT INTO canon_definition VALUES ('creator-look', 'default', '{"hair":"short","colors":{"hair":"#383838","shirt":"#8d8d8d","pants":"#555555","boots":"#1c1c1c"}}');
