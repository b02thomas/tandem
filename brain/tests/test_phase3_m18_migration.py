"""T18.4 Migration 004_automations_v2: additive columns on a store that already holds Phase 2 data."""

import shutil
import sqlite3

import pytest

from tandem_brain.errors import CommandError
from tandem_brain.store import MIGRATIONS, Store, migrate

PHASE2 = ("001_init.sql", "002_card_snooze.sql", "003_outcomes.sql")
NEW = {
    "automation": {"project", "category", "model", "agent", "paused_by_archive"},
    "automation_suggestion": {"project", "category"},
    "card": {"project"},
    "automation_run": {"automation", "run"},  # 005_automation_run_link
}


def auto(id, tk, on=True, last="Today 07:00"):
    return {"id": id, "n": id, "tk": tk, "tl": "07:00", "act": "do it", "ap": "Always ask", "box": "read-only",
            "last": last, "on": on}


@pytest.fixture
def phase2_db(tmp_path):
    """A store at version 3 with two automations, one suggestion and one card, as Phase 2 left it."""
    folder = tmp_path / "phase2"
    folder.mkdir()
    for name in PHASE2:
        shutil.copy(MIGRATIONS / name, folder)
    path = tmp_path / "t.db"
    old = Store(path, folder)
    assert old.version == 3
    old.apply({"entity": "automation", "op": "insert", "data": auto("a-mail", "mail", on=True, last="Mon 08:00")})
    old.apply({"entity": "automation", "op": "insert", "data": auto("a-brief", "schedule", on=False, last="Never")})
    old.apply({"entity": "automation_suggestion", "op": "insert", "data": {
        "id": "s1", "title": "File invoices", "why": "3 times", "ev": ["a", "b"], "tl": "mail", "tk": "mail", "act": "x"}})
    old.close()
    return path


def test_phase2_rows_survive_and_get_their_category(phase2_db):
    s = Store(phase2_db)
    assert s.version >= 4
    rows = {r["id"]: r for r in s.read({"entity": "automation"})}
    assert rows["a-mail"]["on"] is True and rows["a-mail"]["ap"] == "Always ask" and rows["a-mail"]["last"] == "Mon 08:00"
    assert rows["a-brief"]["on"] is False and rows["a-brief"]["last"] == "Never"
    assert rows["a-mail"]["category"] == "mail"
    assert rows["a-brief"]["category"] == "system"
    assert "project" not in rows["a-mail"] and "model" not in rows["a-mail"]  # read leaves NULL fields out
    assert rows["a-mail"]["paused_by_archive"] is False and "agent" not in rows["a-mail"]
    sug = s.read({"entity": "automation_suggestion", "id": "s1"})[0]
    assert "project" not in sug and "category" not in sug and sug["ev"] == ["a", "b"]
    s.close()


def test_running_the_migrations_again_changes_nothing(phase2_db):
    db = sqlite3.connect(phase2_db, isolation_level=None)
    first = migrate(db)
    before = db.execute('SELECT * FROM automation ORDER BY id').fetchall()
    assert migrate(db) == first
    assert db.execute('SELECT * FROM automation ORDER BY id').fetchall() == before
    db.close()


def test_store_column_matches_the_tables(phase2_db):
    s = Store(phase2_db)
    for entity, added in NEW.items():
        table = {r[1] for r in s.db.execute(f'PRAGMA table_info("{entity}")')}
        listed = {name for name, _, _ in s.columns[entity]}
        assert added <= table and added <= listed
        assert listed == table, entity
    s.close()


def test_new_inserts_without_the_new_fields_still_work_and_bad_category_is_refused(phase2_db):
    s = Store(phase2_db)
    s.apply({"entity": "automation", "op": "insert", "data": auto("a-new", "calendar")})
    assert s.read({"entity": "automation", "id": "a-new"})[0]["category"] == "system"
    s.apply({"entity": "automation", "op": "insert", "data": {**auto("a-fit", "schedule"), "category": "fitness",
                                                              "project": "verein", "model": "anthropic:claude-sonnet-5-5"}})
    row = s.read({"entity": "automation", "id": "a-fit"})[0]
    assert (row["category"], row["project"], row["model"]) == ("fitness", "verein", "anthropic:claude-sonnet-5-5")
    with pytest.raises((CommandError, sqlite3.IntegrityError)):
        s.apply({"entity": "automation", "op": "insert", "data": {**auto("a-bad", "schedule"), "category": "games"}})
    assert not s.read({"entity": "automation", "id": "a-bad"})
    s.close()


def test_card_project_is_stored(phase2_db):
    s = Store(phase2_db)
    assert ("project", "text", False) in s.columns["card"]
    s.close()


def test_a_store_that_already_ran_004_gets_the_run_link_from_005(tmp_path):
    """004 was committed and applied before the run link existed; the link arrives through 005, never by editing 004."""
    folder = tmp_path / "upto4"
    folder.mkdir()
    for name in (*PHASE2, "004_automations_v2.sql"):
        shutil.copy(MIGRATIONS / name, folder)
    path = tmp_path / "v4.db"
    old = Store(path, folder)
    assert old.version == 4
    old.apply({"entity": "automation_run", "op": "insert", "data": {"id": "r1", "t": "Mon", "n": "A", "st": "ok", "d": "1 s", "x": "done"}})
    old.close()
    s = Store(path)
    assert s.version >= 5
    table = {r[1] for r in s.db.execute('PRAGMA table_info("automation_run")')}
    assert {"automation", "run"} <= table
    s.apply({"entity": "automation_run", "op": "update", "id": "r1", "data": {"run": "run_x", "automation": "a1"}})
    row = s.read({"entity": "automation_run", "id": "r1"})[0]
    assert (row["x"], row["run"], row["automation"]) == ("done", "run_x", "a1")
    s.close()
