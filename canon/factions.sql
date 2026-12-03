-- Original production faction rank thresholds, in authored order.
-- null is the existing negative-infinity sentinel, not a numeric replacement.
INSERT INTO canon_definition(kind, id, data) VALUES
('faction-ranks', 'default', '{"default":[{"min":null,"label":"hostile"},{"min":-50,"label":"wary"},{"min":0,"label":"neutral"},{"min":50,"label":"friendly"},{"min":100,"label":"honored"}]}'),
('faction-initial', 'default', '{"default":0}'),
('faction-bounds', 'default', '{"default":{}}');

