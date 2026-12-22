"""Phase 8 backend tests: M35 (exercises normalization + workout cleanup), M36 (project onboarding + approval card),
and M37 (SQLite performance indexes migration 009)."""

import json
import sqlite3
from pathlib import Path

from tandem_brain.cards import Cards
from tandem_brain.cli import run_cli
from tandem_brain.fitness import cleanup_workouts
from tandem_brain.store import Store
from tandem_brain.tools.registry import create_registry
from tandem_brain.workspace.project_onboarding import CARD_KIND, execute_card, plan_project, prepare_card


def _handlers(store: Store):
    return {fn.__name__: fn for fn in create_registry(store).functions}


def test_m35_log_workout_normalizes_exercises_tuples_and_dicts():
    store = Store(":memory:")
    log_workout = _handlers(store)["log_workout"]
    res = log_workout(
        day=1,
        date="2026-12-22",
        sport="strength",
        title="Full-Body Strength A",
        duration_min=60,
        exercises=[["Squat", 4, 6, 100]],
    )
    assert res["ex"] == [["Squat", 4, 6, 100]]
    # Dict input is normalized cleanly to tuple array as well.
    res2 = log_workout(
        day=3,
        date="2026-12-24",
        sport="strength",
        title="Full-Body Strength B",
        duration_min=60,
        exercises=[{"name": "Bench", "sets": 3, "reps": 8, "weight_kg": 80, "rpe": 8}],
    )
    assert res2["ex"] == [["Bench", 3, 8, 80, 8]]
    store.close()


def test_m35_cleanup_workouts_dry_run_and_apply():
    store = Store(":memory:")
    store.apply({"entity": "workout", "op": "insert", "data": {"id": "plan:2026-12-22", "done": True, "day": 1, "date": "2026-12-22", "sport": "strength", "title": "Full-Body Strength A", "dur": 60}})
    store.apply({"entity": "workout", "op": "insert", "data": {"id": "dup-1", "done": False, "day": 1, "date": "2026-12-22", "sport": "strength", "title": "Full-body strength", "dur": 45}})
    store.apply({"entity": "workout", "op": "insert", "data": {"id": "rest-1", "done": False, "day": 1, "date": "2026-12-22", "sport": "mobility", "title": "Rest day — no time for sports", "dur": 0}})

    preview = cleanup_workouts(store, apply=False)
    assert preview["applied"] is False
    assert preview["rest_days"] == ["rest-1"]
    assert preview["duplicates"] == ["dup-1"]
    assert len(store.read({"entity": "workout"})) == 3

    applied = cleanup_workouts(store, apply=True)
    assert applied["applied"] is True and applied["deleted"] == 2
    remaining = store.read({"entity": "workout"})
    assert [w["id"] for w in remaining] == ["plan:2026-12-22"]
    store.close()


def test_m35_cli_fitness_cleanup(tmp_path: Path):
    home = tmp_path / "Tandem"
    db_path = home / "Data" / "tandem.db"
    db_path.parent.mkdir(parents=True)
    store = Store(db_path)
    store.apply({"entity": "workout", "op": "insert", "data": {"id": "rest-cli", "done": False, "day": 1, "date": "2026-12-22", "sport": "mobility", "title": "Rest day", "dur": 0}})
    store.close()

    code, out = run_cli(["--home", str(home), "fitness", "cleanup"])
    assert code == 0
    assert json.loads(out)["rest_days"] == ["rest-cli"]

    code2, out2 = run_cli(["--home", str(home), "fitness", "cleanup", "--apply"])
    assert code2 == 0
    assert json.loads(out2)["deleted"] == 1


def test_m36_project_onboarding_card_and_claude_import(tmp_path: Path):
    home = tmp_path / "Tandem"
    home.mkdir()
    store = Store(tmp_path / "p.db")
    cards = Cards(home, store)

    plan = plan_project(home, "Client Portal", project_type="client", goal="Customer dashboard")
    assert not (home / "projects" / "client-portal").exists()

    card_id = prepare_card(cards, plan)
    card = next(c for c in cards.list() if c["id"] == card_id)
    assert card["kind"] == CARD_KIND
    assert not (home / "projects" / "client-portal").exists()

    res = execute_card(home, store, card)
    assert res["status"] == "onboarded"
    pdir = home / "projects" / "client-portal"
    assert (pdir / "AGENTS.md").is_file()
    assert (pdir / "CLAUDE.md").read_text(encoding="utf-8").startswith("@AGENTS.md")
    assert (pdir / "CONTEXT.md").is_file()
    for sub in ("sources", "research", "notes"):
        assert (pdir / sub).is_dir()

    # Re-running without force skips existing files.
    res2 = execute_card(home, store, card)
    assert sorted(res2["skipped_files"]) == ["AGENTS.md", "CLAUDE.md", "CONTEXT.md"]
    store.close()


def test_m36_cli_project_onboard_dry_run_and_apply(tmp_path: Path):
    home = tmp_path / "Tandem"
    home.mkdir()
    code, out = run_cli(["--home", str(home), "project", "onboard", "Demo App", "--type", "code", "--goal", "Build API", "--dry-run"])
    assert code == 0
    assert json.loads(out)["slug"] == "demo-app"
    assert not (home / "projects" / "demo-app").exists()

    code2, out2 = run_cli(["--home", str(home), "project", "onboard", "Demo App", "--type", "code", "--goal", "Build API"])
    assert code2 == 0
    assert json.loads(out2)["status"] == "onboarded"
    assert (home / "projects" / "demo-app" / "CLAUDE.md").read_text(encoding="utf-8").startswith("@AGENTS.md")


def test_m37_sqlite_indexes_migration_009(tmp_path: Path):
    db_path = tmp_path / "idx.db"
    store = Store(db_path)
    store.close()
    conn = sqlite3.connect(db_path)
    indexes = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='index'")}
    conn.close()
    assert {"idx_workout_date", "idx_workout_sport_date", "idx_card_status_kind", "idx_thread_unread_src"} <= indexes


def test_m36_project_onboard_tool_always_creates_approval_card(tmp_path: Path):
    home = tmp_path / "Tandem"
    home.mkdir()
    store = Store(tmp_path / "tool.db")
    tools = {fn.__name__: fn for fn in create_registry(store, home=home).functions}
    res = tools["project.onboard"](name="Tool Demo", project_type="research", goal="Test approval flow")
    assert res["status"] == "approval_required"
    assert res["slug"] == "tool-demo"
    assert not (home / "projects" / "tool-demo").exists()
    cards = store.read({"entity": "card", "id": res["card_id"]})
    assert cards and cards[0]["kind"] == CARD_KIND and cards[0]["status"] == "open"
    store.close()


def test_security_hardening_shell_env_app_open_and_onboarding(tmp_path: Path, monkeypatch):
    import os
    import pytest
    from tandem_brain.errors import CommandError
    from tandem_brain.safety.policy import sanitize_env
    from tandem_brain.workspace.project_onboarding import apply_onboarding

    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-secret")
    monkeypatch.setenv("MY_CUSTOM_TOKEN", "tok-test-secret")
    monkeypatch.setenv("TANDEM_TOKEN", "tandem-secret")
    env = sanitize_env(os.environ)
    assert "OPENAI_API_KEY" not in env
    assert "MY_CUSTOM_TOKEN" not in env
    assert "TANDEM_TOKEN" not in env

    store = Store(":memory:")
    app_open = _handlers(store)["app.open"]
    with pytest.raises(CommandError):
        app_open(target="--reveal")
    with pytest.raises(CommandError):
        app_open(target="https://example.com", app="-evil")
    store.close()

    home = tmp_path / "Tandem"
    home.mkdir()
    plan = plan_project(home, "Demo\n## Injected", goal="Line1\nLine2")
    assert "\n## Injected" not in plan["files"]["AGENTS.md"]
    assert "Line1 Line2" in plan["files"]["AGENTS.md"]

    with pytest.raises(CommandError):
        apply_onboarding(home, None, {**plan, "path": str(tmp_path / "escape")})
