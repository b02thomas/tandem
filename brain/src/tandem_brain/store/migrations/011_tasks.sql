-- Tasks as their own entity, so the Tasks page, the agent tools and the briefing share one list.
-- Tasks the agent tools kept in the setting `workspace.tasks` are copied over (the setting stays untouched).
-- project.folder is the folder's name on disk (a rename in the app keeps the link), project.missing marks a folder that is gone.

CREATE TABLE "task" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "title" TEXT NOT NULL,
  "status" TEXT NOT NULL CHECK ("status" IN ('open', 'done')),
  "project" TEXT,
  "due" TEXT CHECK ("due" IS NULL OR "due" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  "important" INTEGER CHECK ("important" IS NULL OR "important" IN (0, 1)),
  "waiting" TEXT,
  "waiting_since" TEXT,
  "notes" TEXT,
  "src" TEXT,
  "src_label" TEXT,
  "thread" TEXT,
  "run" TEXT,
  "created_at" TEXT NOT NULL,
  "done_at" TEXT
) STRICT;

CREATE INDEX idx_task_status_due ON "task" ("status", "due");

ALTER TABLE "project" ADD COLUMN "folder" TEXT;
ALTER TABLE "project" ADD COLUMN "missing" INTEGER CHECK ("missing" IS NULL OR "missing" IN (0, 1));

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('task', 'id', 'text', 1, 0),
  ('task', 'title', 'text', 1, 1),
  ('task', 'status', 'text', 1, 2),
  ('task', 'project', 'text', 0, 3),
  ('task', 'due', 'text', 0, 4),
  ('task', 'important', 'bool', 0, 5),
  ('task', 'waiting', 'text', 0, 6),
  ('task', 'waiting_since', 'text', 0, 7),
  ('task', 'notes', 'text', 0, 8),
  ('task', 'src', 'text', 0, 9),
  ('task', 'src_label', 'text', 0, 10),
  ('task', 'thread', 'text', 0, 11),
  ('task', 'run', 'text', 0, 12),
  ('task', 'created_at', 'text', 1, 13),
  ('task', 'done_at', 'text', 0, 14),
  ('project', 'folder', 'text', 0, 5),
  ('project', 'missing', 'bool', 0, 6);

INSERT OR IGNORE INTO "task" ("id", "title", "status", "project", "due", "notes", "created_at", "done_at")
  SELECT
    COALESCE(NULLIF(json_extract(j.value, '$.id'), ''), lower(hex(randomblob(4)))),
    CAST(json_extract(j.value, '$.title') AS TEXT),
    CASE WHEN json_extract(j.value, '$.status') = 'done' THEN 'done' ELSE 'open' END,
    (SELECT p."id" FROM "project" p WHERE p."id" = json_extract(j.value, '$.project') OR lower(p."name") = lower(json_extract(j.value, '$.project')) LIMIT 1),
    CASE WHEN json_extract(j.value, '$.due') GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' THEN json_extract(j.value, '$.due') END,
    NULLIF(CAST(json_extract(j.value, '$.notes') AS TEXT), ''),
    COALESCE(CAST(json_extract(j.value, '$.createdAt') AS TEXT), strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    CAST(json_extract(j.value, '$.completedAt') AS TEXT)
  FROM setting s, json_each(s."value") j
  WHERE s."key" = 'workspace.tasks' AND json_type(s."value") = 'array' AND j.type = 'object'
    AND NULLIF(CAST(json_extract(j.value, '$.title') AS TEXT), '') IS NOT NULL;

INSERT INTO search (entity, id, text)
  SELECT 'task', "id", "title" || ' ' || COALESCE("notes", '') FROM "task";
