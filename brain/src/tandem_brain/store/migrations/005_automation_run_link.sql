-- Automations v2, second step (Phase 3 M18, CONTRACTS §23): link each run log row to its automation and its harness run.
-- A run that waits for an approval finishes later, also after a brain restart; the log row follows it through these
-- links instead of the automation's (renamable) name.
-- Additive only: two nullable columns, no backfill (older rows simply have no link). 004 stays as committed.

ALTER TABLE automation_run ADD COLUMN "automation" TEXT;
ALTER TABLE automation_run ADD COLUMN "run" TEXT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('automation_run', 'automation', 'text', 0, 6),
  ('automation_run', 'run', 'text', 0, 7);
