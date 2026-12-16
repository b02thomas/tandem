"""T20.1 Migration 006_wearables: health_daily, wearable_source and the workout columns (CONTRACTS §19)."""

import shutil
import sqlite3
from datetime import date, timedelta

import pytest

from tandem_brain.errors import CommandError
from tandem_brain.store import MIGRATIONS, Store, migrate

BEFORE = ("001_init.sql", "002_card_snooze.sql", "003_outcomes.sql", "004_automations_v2.sql")
NEW = {
    "health_daily": {"id", "date", "source", "sleep_min", "deep_min", "rem_min", "light_min", "awake_min", "bed_at",
                     "wake_at", "hrv_ms", "rhr_bpm", "steps", "readiness", "strain", "raw", "synced_at"},
    "wearable_source": {"id", "kind", "label", "interval_min", "last_sync", "watermark", "error", "on"},
    "workout": {"date", "source", "external_id", "start_at"},
}


def workout(id, day, **extra):
    return {"id": id, "done": True, "day": day, "sport": "run", "title": id, "dur": 40, **extra}


@pytest.fixture
def v4_db(tmp_path):
    """A store at version 4 (Phase 2 plus M18) with three manual workouts, as M20 finds it."""
    folder = tmp_path / "v4"
    folder.mkdir()
    for name in BEFORE:
        shutil.copy(MIGRATIONS / name, folder)
    path = tmp_path / "t.db"
    old = Store(path, folder)
    assert old.version == 4
    for id, day in (("w-mon", 0), ("w-wed", 2), ("w-sun", 6)):
        old.apply({"entity": "workout", "op": "insert", "data": workout(id, day, km=8.2)})
    old.close()
    return path


def test_fresh_store_has_the_wearable_tables(tmp_path):
    s = Store(tmp_path / "fresh.db")
    assert s.version >= 5
    for entity, added in NEW.items():
        table = {r[1] for r in s.db.execute(f'PRAGMA table_info("{entity}")')}
        listed = {name for name, _, _ in s.columns[entity]}
        assert added <= table, entity
        assert listed == table, entity  # every column, old and new, is in store_column
    strict = {r[0]: r[1] for r in s.db.execute("SELECT name, strict FROM pragma_table_list WHERE schema = 'main'")}
    assert strict["health_daily"] == 1 and strict["wearable_source"] == 1
    s.close()


def test_existing_workouts_survive_and_get_a_date_in_the_current_week(v4_db):
    s = Store(v4_db)
    today = date.today()
    monday = today - timedelta(days=today.weekday())
    rows = {r["id"]: r for r in s.read({"entity": "workout"})}
    assert set(rows) == {"w-mon", "w-wed", "w-sun"}
    for id, day in (("w-mon", 0), ("w-wed", 2), ("w-sun", 6)):
        assert rows[id]["day"] == day and rows[id]["km"] == 8.2 and rows[id]["done"] is True
        assert rows[id]["date"] == (monday + timedelta(days=day)).isoformat(), id
        assert "source" not in rows[id] and "external_id" not in rows[id]  # NULL = manual
    s.close()


def test_running_the_migrations_again_changes_nothing(v4_db):
    db = sqlite3.connect(v4_db, isolation_level=None)
    first = migrate(db)
    before = db.execute("SELECT * FROM workout ORDER BY id").fetchall()
    assert migrate(db) == first
    assert db.execute("SELECT * FROM workout ORDER BY id").fetchall() == before
    db.close()


def daily(source, day, **extra):
    return {"id": f"{source}:{day}", "date": day, "source": source, "synced_at": "2026-12-16T07:00:00+01:00", **extra}


def test_one_health_row_per_source_and_date(tmp_path):
    s = Store(tmp_path / "u.db")
    s.apply({"entity": "health_daily", "op": "insert", "data": daily("garmin", "2026-12-15", sleep_min=452, raw={"a": 1})})
    # A second row for the same source and date under another id is refused by the unique index, not stored twice.
    with pytest.raises(CommandError, match="UNIQUE"):
        s.apply({"entity": "health_daily", "op": "insert", "data": {**daily("garmin", "2026-12-15"), "id": "other"}})
    # Another source on the same date is its own row.
    s.apply({"entity": "health_daily", "op": "insert", "data": daily("whoop", "2026-12-15", readiness=71)})
    assert len(s.read({"entity": "health_daily"})) == 2
    assert s.read({"entity": "health_daily", "id": "garmin:2026-12-15"})[0]["raw"] == {"a": 1}
    s.close()


def test_one_workout_per_source_and_external_id_but_manual_rows_are_free(tmp_path):
    s = Store(tmp_path / "w.db")
    s.apply({"entity": "workout", "op": "insert", "data": workout("strava:1", 1, source="strava", external_id="1")})
    with pytest.raises(CommandError, match="UNIQUE"):
        s.apply({"entity": "workout", "op": "insert", "data": workout("x", 1, source="strava", external_id="1")})
    s.apply({"entity": "workout", "op": "insert", "data": workout("garmin:1", 1, source="garmin", external_id="1")})
    s.apply({"entity": "workout", "op": "insert", "data": workout("m1", 1)})
    s.apply({"entity": "workout", "op": "insert", "data": workout("m2", 1)})
    assert len(s.read({"entity": "workout"})) == 4
    s.close()


def test_wearable_source_defaults_and_checks(tmp_path):
    s = Store(tmp_path / "s.db")
    s.apply({"entity": "wearable_source", "op": "insert", "data": {"id": "garmin", "kind": "garmin_direct", "label": "Garmin Connect"}})
    row = s.read({"entity": "wearable_source", "id": "garmin"})[0]
    assert row["interval_min"] == 60 and row["on"] is True and "error" not in row
    with pytest.raises(sqlite3.IntegrityError):
        s.db.execute('UPDATE wearable_source SET "on" = 2 WHERE id = ?', ("garmin",))
    s.close()
