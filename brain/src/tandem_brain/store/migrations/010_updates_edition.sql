-- Phase 8 M35: Add `newsletter` to notification.area and additive JSON columns `bullets` + `edition`.
-- Preserves all existing notification rows unchanged.

CREATE TABLE "notification_v2" (
  "id" TEXT PRIMARY KEY,
  "kind" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "time" TEXT NOT NULL,
  "go" TEXT,
  "read" INTEGER NOT NULL DEFAULT 0,
  "thread" TEXT,
  "area" TEXT CHECK ("area" IS NULL OR "area" IN ('fitness', 'health', 'finance', 'agents', 'system', 'newsletter')),
  "action" TEXT CHECK ("action" IS NULL OR json_valid("action")),
  "created_at" TEXT,
  "bullets" TEXT CHECK ("bullets" IS NULL OR json_valid("bullets")),
  "edition" TEXT CHECK ("edition" IS NULL OR json_valid("edition"))
);

INSERT INTO "notification_v2" ("id", "kind", "title", "body", "time", "go", "read", "thread", "area", "action", "created_at")
  SELECT "id", "kind", "title", "body", "time", "go", "read", "thread", "area", "action", "created_at" FROM "notification";

DROP TABLE "notification";
ALTER TABLE "notification_v2" RENAME TO "notification";

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('notification', 'bullets', 'json', 0, 11),
  ('notification', 'edition', 'json', 0, 12);
