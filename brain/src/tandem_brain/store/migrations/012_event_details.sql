-- What the owner keeps with an event: notes, its project, a follow-up and whether it is done. These were only in the
-- window's own storage, so no agent saw them. They stay on this Mac; a calendar sync never writes them.

ALTER TABLE "event" ADD COLUMN "notes" TEXT;
ALTER TABLE "event" ADD COLUMN "project" TEXT;
ALTER TABLE "event" ADD COLUMN "followup" TEXT;
ALTER TABLE "event" ADD COLUMN "done" INTEGER CHECK ("done" IS NULL OR "done" IN (0, 1));

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('event', 'notes', 'text', 0, 15),
  ('event', 'project', 'text', 0, 16),
  ('event', 'followup', 'text', 0, 17),
  ('event', 'done', 'bool', 0, 18);
