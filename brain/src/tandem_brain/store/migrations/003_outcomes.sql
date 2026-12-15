-- Observational outcomes table (Phase 2 M16 T16.5): pure factual records, never instructions.
CREATE TABLE IF NOT EXISTS outcomes (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    ref_id TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '',
    result TEXT NOT NULL,
    recorded_at TEXT NOT NULL,
    payload TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_outcomes_kind_time ON outcomes (kind, recorded_at DESC);
