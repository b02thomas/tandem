-- Phase 8 (M37): Performance indexes for common workout, card, and thread queries.
CREATE INDEX IF NOT EXISTS idx_workout_date ON "workout" ("date");
CREATE INDEX IF NOT EXISTS idx_workout_sport_date ON "workout" ("sport", "date");
CREATE INDEX IF NOT EXISTS idx_card_status_kind ON "card" ("status", "kind");
CREATE INDEX IF NOT EXISTS idx_thread_unread_src ON "thread" ("unread", "src");
