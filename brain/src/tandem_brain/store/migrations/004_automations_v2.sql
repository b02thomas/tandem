-- Automations v2 (Phase 3 M18, CONTRACTS §23) plus the card project (§22) and the agent link (§18, T19.6).
-- Additive only: new columns with a default or NULL, nothing renamed, nothing dropped.
-- category and paused_by_archive are NOT NULL with a default, so existing inserts that leave them out keep working;
-- store_column marks them not required for the same reason.
-- model NULL on an existing row means "the default the automation ran with before Phase 3".

ALTER TABLE automation ADD COLUMN "project" TEXT;
ALTER TABLE automation ADD COLUMN "category" TEXT NOT NULL DEFAULT 'system'
  CHECK ("category" IN ('mail', 'fitness', 'health', 'finance', 'projects', 'system'));
ALTER TABLE automation ADD COLUMN "model" TEXT;
ALTER TABLE automation ADD COLUMN "agent" TEXT;
ALTER TABLE automation ADD COLUMN "paused_by_archive" INTEGER NOT NULL DEFAULT 0
  CHECK ("paused_by_archive" IN (0, 1));

ALTER TABLE automation_suggestion ADD COLUMN "project" TEXT;
ALTER TABLE automation_suggestion ADD COLUMN "category" TEXT;

ALTER TABLE card ADD COLUMN "project" TEXT;

-- Bounded backfill: the automation table holds a handful of user-made rows (no scale path), and the category of a
-- mail-triggered automation is the only one its trigger kind settles; everything else stays 'system' until edited.
UPDATE automation SET "category" = 'mail' WHERE "tk" = 'mail';

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('automation', 'project', 'text', 0, 9),
  ('automation', 'category', 'text', 0, 10),
  ('automation', 'model', 'text', 0, 11),
  ('automation', 'agent', 'text', 0, 12),
  ('automation', 'paused_by_archive', 'bool', 0, 13),
  ('automation_suggestion', 'project', 'text', 0, 7),
  ('automation_suggestion', 'category', 'text', 0, 8),
  ('card', 'project', 'text', 0, 21);
