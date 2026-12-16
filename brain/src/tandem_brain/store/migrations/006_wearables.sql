-- Wearables (Phase 3 M20, CONTRACTS §19): one row per source and day of health numbers, one row per connected
-- wearable source, and the columns an imported workout needs. Additive only: two new tables and four nullable
-- workout columns, nothing renamed, nothing dropped.
-- interval_min and on are NOT NULL with a default, so store_column marks them not required (as 004 does).

CREATE TABLE "health_daily" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "date" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "sleep_min" INTEGER,
  "deep_min" INTEGER,
  "rem_min" INTEGER,
  "light_min" INTEGER,
  "awake_min" INTEGER,
  "bed_at" TEXT,
  "wake_at" TEXT,
  "hrv_ms" REAL,
  "rhr_bpm" INTEGER,
  "steps" INTEGER,
  "readiness" INTEGER,
  "strain" REAL,
  "raw" TEXT CHECK ("raw" IS NULL OR json_valid("raw")),
  "synced_at" TEXT NOT NULL
) STRICT;

CREATE UNIQUE INDEX idx_health_daily_src_date ON health_daily ("source", "date");

CREATE TABLE "wearable_source" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "kind" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "interval_min" INTEGER NOT NULL DEFAULT 60,
  "last_sync" TEXT,
  "watermark" TEXT,
  "error" TEXT,
  "on" INTEGER NOT NULL DEFAULT 1 CHECK ("on" IN (0, 1))
) STRICT;

-- "day" stays the weekday 0-6 (Monday 0); "date" is the real local date; "source" NULL means entered by hand;
-- "start_at" (ISO-8601 with offset) is the start time the Strava/Garmin dedupe compares (plus or minus 5 minutes).
ALTER TABLE workout ADD COLUMN "date" TEXT;
ALTER TABLE workout ADD COLUMN "source" TEXT;
ALTER TABLE workout ADD COLUMN "external_id" TEXT;
ALTER TABLE workout ADD COLUMN "start_at" TEXT;

CREATE UNIQUE INDEX idx_workout_ext ON workout ("source", "external_id") WHERE "external_id" IS NOT NULL;

-- Bounded backfill: the workout table holds one planned week of hand-made rows (no scale path). Their "day" is a
-- weekday of the week the user is planning, so the date is that weekday of the current local week.
UPDATE workout SET "date" = date('now', 'localtime', 'weekday 0', '-6 days', '+' || "day" || ' days')
  WHERE "date" IS NULL;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('health_daily', 'id', 'text', 1, 0),
  ('health_daily', 'date', 'text', 1, 1),
  ('health_daily', 'source', 'text', 1, 2),
  ('health_daily', 'sleep_min', 'int', 0, 3),
  ('health_daily', 'deep_min', 'int', 0, 4),
  ('health_daily', 'rem_min', 'int', 0, 5),
  ('health_daily', 'light_min', 'int', 0, 6),
  ('health_daily', 'awake_min', 'int', 0, 7),
  ('health_daily', 'bed_at', 'text', 0, 8),
  ('health_daily', 'wake_at', 'text', 0, 9),
  ('health_daily', 'hrv_ms', 'real', 0, 10),
  ('health_daily', 'rhr_bpm', 'int', 0, 11),
  ('health_daily', 'steps', 'int', 0, 12),
  ('health_daily', 'readiness', 'int', 0, 13),
  ('health_daily', 'strain', 'real', 0, 14),
  ('health_daily', 'raw', 'json', 0, 15),
  ('health_daily', 'synced_at', 'text', 1, 16),
  ('wearable_source', 'id', 'text', 1, 0),
  ('wearable_source', 'kind', 'text', 1, 1),
  ('wearable_source', 'label', 'text', 1, 2),
  ('wearable_source', 'interval_min', 'int', 0, 3),
  ('wearable_source', 'last_sync', 'text', 0, 4),
  ('wearable_source', 'watermark', 'text', 0, 5),
  ('wearable_source', 'error', 'text', 0, 6),
  ('wearable_source', 'on', 'bool', 0, 7),
  ('workout', 'date', 'text', 0, 11),
  ('workout', 'source', 'text', 0, 12),
  ('workout', 'external_id', 'text', 0, 13),
  ('workout', 'start_at', 'text', 0, 14);
