-- Updates (Phase 3 M23, CONTRACTS §22): the existing `notification` entity gets an area, a follow-up action and an
-- ISO creation time. Additive only: three nullable columns, nothing renamed, nothing dropped. Old rows keep
-- area NULL, so the bell still shows them and the Updates page (area IS NOT NULL) does not.

ALTER TABLE "notification" ADD COLUMN "area" TEXT CHECK ("area" IS NULL OR "area" IN ('fitness', 'health', 'finance', 'agents', 'system'));
ALTER TABLE "notification" ADD COLUMN "action" TEXT CHECK ("action" IS NULL OR json_valid("action"));
ALTER TABLE "notification" ADD COLUMN "created_at" TEXT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('notification', 'area', 'text', 0, 8),
  ('notification', 'action', 'json', 0, 9),
  ('notification', 'created_at', 'text', 0, 10);
