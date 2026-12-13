ALTER TABLE card ADD COLUMN snooze_until TEXT;
INSERT INTO store_column (entity, name, kind, required, pos)
VALUES ('card', 'snooze_until', 'text', 0, 20);
