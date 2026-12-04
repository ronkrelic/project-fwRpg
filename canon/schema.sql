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
INSERT INTO canon_definition VALUES ('creator-palette', 'default', '{"colors":["#111111","#3b2417","#70452b","#a66a3f","#d9b382","#fff2d5","#ffffff","#b8bec7","#646b78","#3b263f","#6f2545","#b8393f","#e05a35","#ee8b32","#f3c84b","#b8c94a","#6b9b45","#2f6e50","#2c9b8f","#55c4c6","#3979b8","#304c86","#6652a3","#a367b1"]}');
INSERT INTO canon_definition VALUES ('creator-look', 'default', '{"hair":"short","colors":{"hair":"#3b2417","shirt":"#3979b8","pants":"#646b78","shoes":"#70452b"}}');

-- Per-race authored skin shelves; all defaults are explicit data, not client guesses.
INSERT INTO canon_definition VALUES ('creator-skin', 'human', '{"colors":["#f6dfcc","#eac4a6","#d8a37f","#c58b64","#ad714b","#8d5536","#693d29","#45291f"],"default":"#c58b64"}');
INSERT INTO canon_definition VALUES ('creator-skin', 'elf', '{"colors":["#f6dfcc","#eac4a6","#d8a37f","#c58b64","#ad714b","#8d5536","#693d29","#45291f"],"default":"#eac4a6"}');
INSERT INTO canon_definition VALUES ('creator-skin', 'dwarf', '{"colors":["#f6dfcc","#eac4a6","#d8a37f","#c58b64","#ad714b","#8d5536","#693d29","#45291f"],"default":"#ad714b"}');
INSERT INTO canon_definition VALUES ('creator-skin', 'orc', '{"colors":["#b1c88d","#8dac70","#668954","#426b4b","#2b5144","#75b6ad","#4b929c","#326a8c"],"default":"#668954"}');
