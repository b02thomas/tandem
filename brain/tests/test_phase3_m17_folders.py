"""Phase 3 M17: folder names without the underscore, read-only sources, and the approved migration (§17)."""

import json
from pathlib import Path

import pytest

from tandem_brain import folders
from tandem_brain.cards import Cards
from tandem_brain.connectors.local_files import LocalFilesConnector
from tandem_brain.errors import CommandError
from tandem_brain.harness.adapters.deepagents import _backend
from tandem_brain.store import Store
from tandem_brain.workspace import RESERVED_AGENT_DIRS, Scope
from tandem_brain.workspace import migrate_folders as mf
from tandem_brain.workspace.onboarding import TEMPLATE_ROOT, create_workspace


def open_store(home: Path) -> Store:
    (home / "Data").mkdir(parents=True, exist_ok=True)
    return Store(home / "Data" / "tandem.db")


# ---------- T17.1 / T17.2 / T17.4: new default names ----------

def test_template_has_no_underscore_folders():
    found = [p.relative_to(TEMPLATE_ROOT).as_posix() for p in TEMPLATE_ROOT.rglob("*") if p.is_dir() and p.name.startswith("_")]
    assert found == []
    assert (TEMPLATE_ROOT / "config").is_dir()
    assert (TEMPLATE_ROOT / "Agents" / "templates").is_dir()


def test_new_workspace_scaffolds_context_research_sources(tmp_path: Path):
    home = tmp_path / "Tandem"
    store = open_store(home)
    try:
        result = create_workspace(home, store, {"name": "Ada", "projects": ["Verein"]})
        project = Path(result["root"]) / "Verein"
        assert sorted(p.name for p in project.iterdir() if p.is_dir()) == ["context", "research", "sources"]
        rules = (project / "AGENTS.md").read_text(encoding="utf-8")
        assert "sources/" in rules and "_raw" not in rules and "_context" not in rules
        assert not (home / "_config").exists()
    finally:
        store.close()


def test_config_file_prefers_new_name_and_falls_back_to_legacy(tmp_path: Path):
    (tmp_path / "_config").mkdir()
    (tmp_path / "_config" / "owner.md").write_text("old", encoding="utf-8")
    assert folders.config_file(tmp_path, "owner.md") == tmp_path / "_config" / "owner.md"
    (tmp_path / "config").mkdir()
    (tmp_path / "config" / "owner.md").write_text("new", encoding="utf-8")
    assert folders.config_file(tmp_path, "owner.md") == tmp_path / "config" / "owner.md"
    assert folders.config_file(tmp_path / "missing", "x.md") == tmp_path / "missing" / "config" / "x.md"


def test_pick_reads_only_the_new_folder_when_both_exist(tmp_path: Path, caplog):
    (tmp_path / "_context").mkdir()
    assert folders.pick(tmp_path, folders.CONTEXT) == tmp_path / "_context"
    (tmp_path / "context").mkdir()
    with caplog.at_level("WARNING"):
        assert folders.pick(tmp_path, folders.CONTEXT) == tmp_path / "context"
    assert "Both" in caplog.text


def test_templates_folder_is_reserved():
    assert {"templates", "_templates", "runs"} <= RESERVED_AGENT_DIRS


# ---------- T17.3: sources/ and _raw/ are read-only in any letter case ----------

@pytest.mark.parametrize("name", ["sources", "Sources", "_raw", "_RAW"])
def test_local_files_refuses_writes_into_read_only_folders(tmp_path: Path, name: str):
    (tmp_path / "Verein" / name).mkdir(parents=True)
    lf = LocalFilesConnector(tmp_path)
    with pytest.raises(CommandError) as error:
        lf.write(f"Verein/{name}/a.txt", "x")
    assert error.value.code == "read_only"
    assert not (tmp_path / "Verein" / name / "a.txt").exists()
    assert lf.write("Verein/research/a.txt", "ok")["bytes"] == 2


@pytest.mark.parametrize("name", ["sources", "SOURCES", "_raw"])
def test_scope_refuses_writes_into_read_only_folders(tmp_path: Path, name: str):
    brain = tmp_path / "Brain"
    (brain / "Verein" / name).mkdir(parents=True)
    scope = Scope(tmp_path, {"id": "x", "scope": {"read": [str(brain)], "write": [str(brain)]}}, second_brain=brain)
    with pytest.raises(CommandError) as error:
        scope._resolve(f"Verein/{name}/a.txt", scope.write_roots, writing=True)
    assert error.value.code == "read_only"
    target = scope._resolve("Verein/research/a.txt", scope.write_roots, writing=True)
    assert target == (brain / "Verein" / "research" / "a.txt").resolve()


def test_a_folder_named_sources_above_the_brain_does_not_lock_it(tmp_path: Path):
    brain = tmp_path / "Sources" / "Brain"
    assert not folders.in_read_only(brain / "Verein" / "research" / "a.md", base=brain)
    assert folders.in_read_only(brain / "Verein" / "sources" / "a.md", base=brain)


@pytest.mark.parametrize("path, verdict", [
    ("/scope/0/sources/a.md", "deny"), ("/scope/0/Verein/sources/a.md", "deny"), ("/scope/0/Verein/SoUrCeS/a.md", "deny"),
    ("/scope/0/Verein/_raw/a.md", "deny"), ("/scope/0/Verein/_Raw/a.md", "deny"), ("/scope/0/Verein/research/a.md", "allow"),
    ("/scope/0/Verein/sourcesX/a.md", "allow"),
])
def test_deepagents_denies_writes_to_sources_and_raw_in_any_case(tmp_path: Path, path: str, verdict: str):
    class FakeScope:
        read_roots = [str(tmp_path)]
        write_roots = [str(tmp_path)]
        second_brain = tmp_path

    backend, permissions = _backend(tmp_path / "run", FakeScope())
    assert _verdict(backend, permissions, path) == verdict


# ---------- T17.5: migration only through an approved card ----------

def _verdict(backend, permissions, path: str) -> str:
    """What a deepagents write to `path` comes to: the permission rules first, then the backend that writes."""
    from deepagents.middleware.filesystem import _check_fs_permission

    if _check_fs_permission(permissions, "write", path) == "deny":
        return "deny"
    return "allow" if backend.write(path, "x").error is None else "deny"


def legacy_workspace(tmp_path: Path) -> tuple[Path, Path, Store]:
    home = tmp_path / "Tandem"
    root = tmp_path / "Desktop" / "Ada OS"
    (home / "_config").mkdir(parents=True)
    (home / "_config" / "owner.md").write_text("# Owner\n\nName: Ada\n", encoding="utf-8")
    (home / "Agents" / "_templates").mkdir(parents=True)
    (home / "AGENTS.md").write_text("Read `_config/owner.md` first.\n", encoding="utf-8")
    for slot in ("_raw", "_context", "_research"):
        (root / slot).mkdir(parents=True)
    verein = root / "Projekte" / "Verein"
    for slot in ("_raw", "_context", "_research"):
        (verein / slot).mkdir(parents=True)
    (verein / "_raw" / "protokoll.md").write_text("Original", encoding="utf-8")
    (verein / "AGENTS.md").write_text("Keep `_raw/` unchanged, notes in `_context/`, research in `_research/`.\n", encoding="utf-8")
    store = open_store(home)
    locations = {"root": str(root), "raw": str(root / "_raw"), "context": str(root / "_context"), "research": str(root / "_research"),
                 "projects": str(root / "Projekte"), "agents": ""}
    store.settings_set({"secondBrain": locations}, by="you")
    (home / "Data" / "settings.json").write_text(json.dumps({"secondBrain": locations}), encoding="utf-8")
    return home, root, store


def assert_inside(result: dict, tmp_path: Path) -> None:
    for item in result["renames"] + result["conflicts"]:
        assert Path(item["from"]).is_relative_to(tmp_path) and Path(item["to"]).is_relative_to(tmp_path)


def test_plan_lists_every_legacy_folder_and_is_read_only(tmp_path: Path):
    home, root, store = legacy_workspace(tmp_path)
    try:
        before = sorted(p.as_posix() for p in tmp_path.rglob("*"))
        result = mf.plan(home, store)
        assert sorted(p.as_posix() for p in tmp_path.rglob("*")) == before
        assert_inside(result, tmp_path)
        kinds = sorted((item["kind"], Path(item["to"]).name) for item in result["renames"])
        assert kinds == sorted([("config", "config"), ("templates", "templates"),
                                ("root_slot", "sources"), ("root_slot", "context"), ("root_slot", "research"),
                                ("project_slot", "sources"), ("project_slot", "context"), ("project_slot", "research")])
        assert {Path(r["file"]).parent.name for r in result["rewrites"]} == {"Tandem", "Verein"}
        assert result["conflicts"] == []
        assert mf.plan(home, store)["hash"] == result["hash"]
    finally:
        store.close()


def test_approval_renames_everything_and_a_second_plan_is_empty(tmp_path: Path):
    home, root, store = legacy_workspace(tmp_path)
    cards = Cards(home, store)
    try:
        card_id = mf.prepare_on_start(home, store, cards)
        assert card_id
        card = next(c for c in cards.list() if c["id"] == card_id)
        assert card["kind"] == "folder_migration"
        assert_inside(card["fields"], tmp_path)
        assert mf.prepare_on_start(home, store, cards) is None, "same list → no second card"

        outcome = mf.execute(home, store, card)
        assert outcome["status"] == "done" and outcome["failed"] == []
        verein = root / "Projekte" / "Verein"
        assert (verein / "sources" / "protokoll.md").read_text(encoding="utf-8") == "Original"
        assert not any(p.name.startswith("_") for p in tmp_path.rglob("*") if p.is_dir())
        assert "`sources/`" in (verein / "AGENTS.md").read_text(encoding="utf-8")
        assert "`config/owner.md`" in (home / "AGENTS.md").read_text(encoding="utf-8")
        saved = store.settings_get()["secondBrain"]
        assert saved["raw"] == str(root / "sources") and saved["context"] == str(root / "context")
        assert json.loads((home / "Data" / "settings.json").read_text(encoding="utf-8"))["secondBrain"] == saved
        assert mf.is_empty(mf.plan(home, store))
    finally:
        store.close()


def test_conflicts_are_reported_and_left_alone(tmp_path: Path):
    home, root, store = legacy_workspace(tmp_path)
    verein = root / "Projekte" / "Verein"
    (verein / "sources").mkdir()
    (verein / "sources" / "neu.md").write_text("neu", encoding="utf-8")
    try:
        result = mf.plan(home, store)
        assert [(Path(c["from"]).name, Path(c["to"]).name, c["reason"]) for c in result["conflicts"]] == [("_raw", "sources", "both_exist")]
        card = {"kind": mf.CARD_KIND, "fields": result}
        outcome = mf.execute(home, store, card)
        assert (verein / "_raw" / "protokoll.md").exists() and (verein / "sources" / "neu.md").exists()
        assert not (verein / "sources" / "protokoll.md").exists(), "never merged"
        assert outcome["conflicts"] and (verein / "context").is_dir()
    finally:
        store.close()


def test_dismissed_card_changes_nothing(tmp_path: Path):
    home, root, store = legacy_workspace(tmp_path)
    cards = Cards(home, store)
    try:
        before = sorted(p.as_posix() for p in tmp_path.rglob("*") if "Prepared" not in p.parts and "Data" not in p.parts)
        card_id = mf.prepare_on_start(home, store, cards)
        cards.decide(card_id, "dismiss")
        after = sorted(p.as_posix() for p in tmp_path.rglob("*") if "Prepared" not in p.parts and "Data" not in p.parts)
        assert after == before
        assert mf.prepare_on_start(home, store, cards) is None, "a dismissed list is not offered again unchanged"
    finally:
        store.close()


def test_user_named_locations_are_not_renamed(tmp_path: Path):
    home, root, store = legacy_workspace(tmp_path)
    (root / "Belege").mkdir()
    saved = store.settings_get()["secondBrain"]
    store.settings_set({"secondBrain": {**saved, "raw": str(root / "Belege")}}, by="you")
    (home / "Data" / "settings.json").write_text(json.dumps({"secondBrain": {**saved, "raw": str(root / "Belege")}}), encoding="utf-8")
    try:
        result = mf.plan(home, store)
        assert str(root / "Belege") not in {item["from"] for item in result["renames"]}
        assert [s["key"] for s in result["settings"]] == ["context", "research"]
    finally:
        store.close()


def test_execute_only_renames_entries_on_the_approved_card(tmp_path: Path):
    home, root, store = legacy_workspace(tmp_path)
    try:
        result = mf.plan(home, store)
        only = [item for item in result["renames"] if item["kind"] == "config"]
        mf.execute(home, store, {"kind": mf.CARD_KIND, "fields": {**result, "renames": only}})
        assert (home / "config").is_dir() and (root / "Projekte" / "Verein" / "_raw").is_dir()
    finally:
        store.close()


def test_a_failing_rename_is_reported_and_the_rest_continues(tmp_path: Path, monkeypatch):
    home, root, store = legacy_workspace(tmp_path)
    real = mf.os.rename

    def flaky(src, dst):
        if str(src).endswith("_config"):
            raise OSError("iCloud said no")
        return real(src, dst)

    monkeypatch.setattr(mf.os, "rename", flaky)
    try:
        result = mf.plan(home, store)
        outcome = mf.execute(home, store, {"kind": mf.CARD_KIND, "fields": result})
        assert outcome["status"] == "partial"
        assert [Path(f["from"]).name for f in outcome["failed"]] == ["_config"]
        assert (root / "Projekte" / "Verein" / "sources").is_dir()
    finally:
        store.close()


def test_project_index_follows_the_renamed_folders(tmp_path: Path):
    from tandem_brain.workspace.onboarding import sync_second_brain_projects

    home, root, store = legacy_workspace(tmp_path)
    try:
        sync_second_brain_projects(root / "Projekte", store)
        before = {r["path"]: r["lock"] for r in store.read({"entity": "project_file"})}
        assert before.get("_raw/protokoll.md") is True
        mf.execute(home, store, {"kind": mf.CARD_KIND, "fields": mf.plan(home, store)})
        after = {r["path"]: r["lock"] for r in store.read({"entity": "project_file"})}
        assert not any(path.startswith(("_raw/", "_context/", "_research/")) for path in after)
        assert after.get("sources/protokoll.md") is True and after.get("context/") is False
    finally:
        store.close()


async def test_composed_brain_carries_out_an_approved_migration_card(tmp_path: Path):
    from tandem_brain.config import Config
    from tandem_brain.events import Hub
    from tandem_brain.main import compose_modules

    home, root, store = legacy_workspace(tmp_path)
    try:
        modules = compose_modules(Config(token="ef" * 32, home=home, brain_port=4112, senses_port=0), store, Hub())
        from test_cards import FakeClock

        modules.cards.clock = FakeClock()
        card_id = mf.prepare_on_start(home, store, modules.cards)
        modules.cards.decide(card_id, "send")
        assert (root / "Projekte" / "Verein" / "_raw").is_dir(), "nothing moves during the 5 s undo window"
        await modules.cards.clock.advance(5.1)
        assert (home / "config" / "owner.md").is_file() and (root / "Projekte" / "Verein" / "sources").is_dir()
        card = next(c for c in store.read({"entity": "card"}) if c["id"] == card_id)
        assert card["status"] == "done"
        with pytest.raises(CommandError):
            modules.cards.decide(card_id, "send")
    finally:
        store.close()


def test_templates_fill_a_legacy_config_folder_instead_of_adding_a_second_one(tmp_path: Path):
    from tandem_brain.workspace.onboarding import copy_missing_templates

    (tmp_path / "_config").mkdir()
    (tmp_path / "Agents" / "_templates").mkdir(parents=True)
    copy_missing_templates(TEMPLATE_ROOT, tmp_path)
    assert not (tmp_path / "config").exists() and not (tmp_path / "Agents" / "templates").exists()
    assert (tmp_path / "_config" / "approvals.md").is_file()
    fresh = tmp_path / "fresh"
    copy_missing_templates(TEMPLATE_ROOT, fresh)
    assert (fresh / "config" / "approvals.md").is_file() and not (fresh / "_config").exists()



# ---------- regressions from the cold review (2026-12-15) ----------

def test_model_roles_follow_a_config_folder_renamed_while_running(tmp_path: Path):
    from tandem_brain.models_settings import ModelSettings

    (tmp_path / "_config").mkdir()
    (tmp_path / "_config" / "models.toml").write_text('[roles]\nchat = "a"\n', encoding="utf-8")
    settings = ModelSettings(tmp_path)
    assert settings.roles() == {"chat": "a"}
    (tmp_path / "_config").rename(tmp_path / "config")
    assert settings.roles() == {"chat": "a"}
    settings.set_role("chat", "b", ["a", "b"])
    assert not (tmp_path / "_config").exists() and "b" in (tmp_path / "config" / "models.toml").read_text()


def test_a_new_config_file_goes_into_the_legacy_folder_until_it_is_renamed(tmp_path: Path):
    (tmp_path / "_config").mkdir()
    assert folders.config_file(tmp_path, "owner.md") == tmp_path / "_config" / "owner.md"
    (tmp_path / "config").mkdir()
    assert folders.config_file(tmp_path, "owner.md") == tmp_path / "config" / "owner.md"


def test_workspace_create_keeps_the_legacy_slots_of_an_existing_project(tmp_path: Path):
    home = tmp_path / "Tandem"
    project = home / "Projekte" / "Verein"
    (project / "_context").mkdir(parents=True)
    (project / "_context" / "wichtig.md").write_text("x", encoding="utf-8")
    store = open_store(home)
    try:
        create_workspace(home, store, {"name": "Ada", "projects": ["Verein"]})
        assert sorted(p.name for p in project.iterdir() if p.is_dir()) == ["_context", "research", "sources"]
        assert folders.pick(project, folders.CONTEXT) == project / "_context"
    finally:
        store.close()


def test_agents_md_changes_only_for_folders_really_renamed(tmp_path: Path):
    home, root, store = legacy_workspace(tmp_path)
    verein = root / "Projekte" / "Verein"
    (verein / "context").mkdir()  # _context/ conflicts and stays
    (verein / "AGENTS.md").write_text("Keep `_raw/` unchanged, notes in `_context/`. See docs/_templates/ and ../_raw/x.\n", encoding="utf-8")
    try:
        result = mf.plan(home, store)
        mf.execute(home, store, {"kind": mf.CARD_KIND, "fields": result})
        text = (verein / "AGENTS.md").read_text(encoding="utf-8")
        assert "`sources/`" in text, "_raw was renamed"
        assert "`_context/`" in text, "_context was a conflict: its name stays"
        assert "docs/_templates/" in text and "../_raw/x" in text, "nested paths belong to someone else"
    finally:
        store.close()


def test_an_agents_md_edited_after_the_plan_is_left_alone(tmp_path: Path):
    home, root, store = legacy_workspace(tmp_path)
    try:
        result = mf.plan(home, store)
        (home / "AGENTS.md").write_text("Edited: `_config/owner.md`.\n", encoding="utf-8")
        outcome = mf.execute(home, store, {"kind": mf.CARD_KIND, "fields": result})
        assert outcome["status"] == "partial" and outcome["skipped"][0]["reason"] == "changed_since_plan"
        assert (home / "AGENTS.md").read_text(encoding="utf-8") == "Edited: `_config/owner.md`.\n"
    finally:
        store.close()


def test_store_and_settings_file_are_rewritten_each_on_their_own(tmp_path: Path):
    home, root, store = legacy_workspace(tmp_path)
    other = tmp_path / "OldBrain"
    (other / "_raw").mkdir(parents=True)
    store.settings_set({"secondBrain": {"root": str(other), "raw": str(other / "_raw"), "projects": str(other)}}, by="you")
    try:
        result = mf.plan(home, store)
        assert not any(str(other) in item["from"] for item in result["renames"]), "the active brain is settings.json"
        mf.execute(home, store, {"kind": mf.CARD_KIND, "fields": result})
        saved = json.loads((home / "Data" / "settings.json").read_text(encoding="utf-8"))["secondBrain"]
        assert saved["root"] == str(root) and saved["raw"] == str(root / "sources")
        assert store.settings_get()["secondBrain"]["root"] == str(other), "the store's other brain is not switched"
    finally:
        store.close()


def test_an_agent_named_templates_stays_listed_and_is_a_named_conflict(tmp_path: Path):
    from tandem_brain.workspace import load as load_workspace

    home, root, store = legacy_workspace(tmp_path)
    agent = home / "Agents" / "templates"
    agent.mkdir(parents=True)
    (agent / "AGENT.md").write_text("---\nname: Templates\nharness: deepagents\n---\nHelps with templates.\n", encoding="utf-8")
    try:
        assert "templates" in {a["id"] for a in load_workspace(home).agents}
        conflict = [c for c in mf.plan(home, store)["conflicts"] if c["kind"] == "templates"]
        assert conflict and conflict[0]["reason"] == "agent_named_templates"
    finally:
        store.close()


def test_a_user_folder_called_templates_stays_searchable(tmp_path: Path):
    brain = tmp_path / "Brain"
    (brain / "Verein" / "templates").mkdir(parents=True)
    (brain / "Verein" / "templates" / "brief.md").write_text("Briefvorlage Beitrag", encoding="utf-8")
    (brain / "Agents" / "templates" / "x").mkdir(parents=True)
    (brain / "Agents" / "templates" / "x" / "AGENT.md").write_text("Briefvorlage shelf", encoding="utf-8")
    scope = Scope(tmp_path, {"id": "x", "scope": {"read": [str(brain)], "write": []}}, second_brain=brain)
    hits = scope.search("Briefvorlage")
    assert any(h.endswith("Verein/templates/brief.md") for h in hits)
    assert not any("Agents/templates" in h for h in hits)


def test_a_partial_migration_is_reported_as_a_warning(tmp_path: Path):
    from tandem_brain.config import Config
    from tandem_brain.events import Hub
    from tandem_brain.main import compose_modules

    class RecordingHub(Hub):
        def __init__(self):
            super().__init__()
            self.seen = []

        def publish(self, event, data):
            self.seen.append((event, data))
            super().publish(event, data)

    home, root, store = legacy_workspace(tmp_path)
    hub = RecordingHub()
    try:
        modules = compose_modules(Config(token="ab" * 32, home=home, brain_port=4113, senses_port=0), store, hub)
        result = mf.plan(home, store)
        (home / "AGENTS.md").write_text("Edited after the plan: `_config/owner.md`.\n", encoding="utf-8")
        outcome = modules.cards.resume_run({"kind": mf.CARD_KIND, "fields": result})
        assert outcome["status"] == "partial"
        assert any(e == "notify" and d["kind"] == "warn" for e, d in hub.seen)
    finally:
        store.close()


# ---------- regressions from the cold review, round 2 (2026-12-15) ----------

def test_the_long_s_is_denied_like_any_other_spelling(tmp_path: Path):
    class FakeScope:
        read_roots = [str(tmp_path)]
        write_roots = [str(tmp_path)]
        second_brain = tmp_path

    backend, permissions = _backend(tmp_path / "run", FakeScope())
    assert _verdict(backend, permissions, "/scope/0/Verein/ſources/a.md") == "deny"
    assert folders.in_read_only(tmp_path / "Verein" / "ſources" / "a.md", tmp_path)


def test_a_sources_folder_outside_the_brain_is_writable(tmp_path: Path):
    brain, repo = tmp_path / "Brain", tmp_path / "Code" / "Sources" / "app"
    brain.mkdir()
    repo.mkdir(parents=True)

    class FakeScope:
        read_roots = [str(repo), str(tmp_path)]
        write_roots = [str(repo), str(tmp_path)]
        second_brain = brain

    backend, permissions = _backend(tmp_path / "run", FakeScope())
    assert _verdict(backend, permissions, "/scope/0/Sources/main.swift") == "allow", "a Swift package keeps its Sources/"
    assert _verdict(backend, permissions, "/scope/1/Brain/Verein/sources/a.md") == "deny", "a scope above the brain is denied inside it"
    assert _verdict(backend, permissions, "/scope/1/Code/Sources/app/x.swift") == "allow", "and nowhere else"
    scope = Scope(tmp_path / "Tandem", {"id": "x", "scope": {"read": [], "write": [str(repo)]}}, second_brain=brain)
    assert scope._resolve(str(repo / "main.swift"), scope.write_roots, writing=True) == (repo / "main.swift").resolve()


def test_a_conflicting_root_slot_keeps_its_saved_location(tmp_path: Path):
    home, root, store = legacy_workspace(tmp_path)
    (root / "research").mkdir()
    try:
        result = mf.plan(home, store)
        assert not any(s["key"] == "research" for s in result["settings"])
        mf.execute(home, store, {"kind": mf.CARD_KIND, "fields": result})
        saved = json.loads((home / "Data" / "settings.json").read_text(encoding="utf-8"))["secondBrain"]
        assert saved["research"] == str(root / "_research") and saved["raw"] == str(root / "sources")
    finally:
        store.close()


def test_agents_md_paths_follow_every_renamed_folder(tmp_path: Path):
    home, root, store = legacy_workspace(tmp_path)
    (home / "AGENTS.md").write_text("Read `_config/owner.md`. Treat `_raw/` as source material. Templates: Agents/_templates/x.\n", encoding="utf-8")
    (root / "AGENTS.md").write_text("Minutes: Projekte/Verein/_raw/protokoll.md, inbox ./_raw/, theirs ../_raw/.\n", encoding="utf-8")
    (root / "Projekte" / "Verein" / "AGENTS.md").write_text("See ./_raw/ and `_context/`.\n", encoding="utf-8")
    try:
        result = mf.plan(home, store)
        mf.execute(home, store, {"kind": mf.CARD_KIND, "fields": result})
        assert (home / "AGENTS.md").read_text(encoding="utf-8") == "Read `config/owner.md`. Treat `sources/` as source material. Templates: Agents/templates/x.\n"
        assert (root / "AGENTS.md").read_text(encoding="utf-8") == "Minutes: Projekte/Verein/sources/protokoll.md, inbox ./sources/, theirs ../_raw/.\n"
        assert (root / "Projekte" / "Verein" / "AGENTS.md").read_text(encoding="utf-8") == "See ./sources/ and `context/`.\n"
    finally:
        store.close()


def test_approving_again_finishes_what_an_earlier_attempt_left(tmp_path: Path):
    home, root, store = legacy_workspace(tmp_path)
    try:
        result = mf.plan(home, store)
        card = {"kind": mf.CARD_KIND, "fields": result}
        (root / "_raw").rename(root / "sources")  # the first attempt got this far, then stopped
        mf.execute(home, store, card)
        saved = json.loads((home / "Data" / "settings.json").read_text(encoding="utf-8"))["secondBrain"]
        assert saved["raw"] == str(root / "sources")
        assert "`sources/`" in (root / "Projekte" / "Verein" / "AGENTS.md").read_text(encoding="utf-8")
    finally:
        store.close()


def test_a_changed_plan_replaces_the_older_card(tmp_path: Path):
    home, root, store = legacy_workspace(tmp_path)
    cards = Cards(home, store, resume_run=lambda card: None)
    try:
        first = mf.prepare_on_start(home, store, cards)
        assert mf.prepare_on_start(home, store, cards) is None, "same plan, no second card"
        (root / "Projekte" / "Neu" / "_raw").mkdir(parents=True)
        second = mf.prepare_on_start(home, store, cards)
        open_ids = {c["id"] for c in cards.list() if c["status"] == "open"}
        assert second in open_ids and first not in open_ids
    finally:
        store.close()


# ---------- regressions from the cold review, round 3 (2026-12-16) ----------

def _locked_workspace(tmp_path: Path) -> tuple[Path, Path, Path, Path]:
    """A brain below a parent folder, with the sources location and the projects folder outside the root."""
    home, docs = tmp_path / "Tandem", tmp_path / "Docs"
    brain, raw, projects = docs / "Brain", tmp_path / "Belege", tmp_path / "Projekte"
    for folder in (brain / "Proj" / "sources", raw, projects / "X" / "sources", home / "Data"):
        folder.mkdir(parents=True)
    (brain / "Proj" / "sources" / "beleg.md").write_text("ORIGINAL", encoding="utf-8")
    (home / "Data" / "settings.json").write_text(json.dumps({"secondBrain": {"root": str(brain), "raw": str(raw), "projects": str(projects)}}), encoding="utf-8")
    return home, docs, brain, tmp_path


@pytest.mark.parametrize("rel", ["Docs/brain/Proj/sources/beleg.md", "Docs/BRAIN/Proj/SOURCES/beleg.md", "Belege/new.md", "Projekte/X/sources/new.md"])
def test_scope_locks_sources_in_any_spelling_and_where_it_is_set(tmp_path: Path, monkeypatch, rel: str):
    monkeypatch.setenv("HOME", str(tmp_path))  # locations count inside the home folder only, as in senses
    home, docs, brain, top = _locked_workspace(tmp_path)
    scope = Scope(home, {"id": "x", "scope": {"read": [], "write": [str(top)]}}, second_brain=brain)
    with pytest.raises(CommandError, match="read-only"):
        scope._resolve(str(top / rel), scope.write_roots, writing=True)
    assert (brain / "Proj" / "sources" / "beleg.md").read_text(encoding="utf-8") == "ORIGINAL"


@pytest.mark.parametrize("path, verdict", [
    ("/scope/0/Docs/brain/Proj/sources/x.md", "deny"), ("/scope/0/Docs/BRAIN/Proj/sources/x.md", "deny"),
    ("/scope/0/Belege/x.md", "deny"), ("/scope/0/Projekte/X/Sources/x.md", "deny"),
    ("/scope/0/Docs/Brain/Proj/research/x.md", "allow"), ("/scope/0/Code/Sources/x.swift", "allow"),
])
def test_deepagents_follows_the_same_rule(tmp_path: Path, monkeypatch, path: str, verdict: str):
    monkeypatch.setenv("HOME", str(tmp_path))  # locations count inside the home folder only, as in senses
    home, docs, brain, top = _locked_workspace(tmp_path)
    scope = Scope(home, {"id": "x", "scope": {"read": [], "write": [str(top)]}}, second_brain=brain)
    backend, permissions = _backend(tmp_path / "run", scope)
    assert _verdict(backend, permissions, path) == verdict


def test_the_vaults_own_templates_folder_keeps_its_name(tmp_path: Path):
    home, root, store = legacy_workspace(tmp_path)
    (root / "_templates").mkdir()
    (root / "AGENTS.md").write_text("Daily notes: `_templates/daily.md`. Evidence: `_raw/`.\n", encoding="utf-8")
    try:
        mf.execute(home, store, {"kind": mf.CARD_KIND, "fields": mf.plan(home, store)})
        assert (root / "AGENTS.md").read_text(encoding="utf-8") == "Daily notes: `_templates/daily.md`. Evidence: `sources/`.\n"
    finally:
        store.close()


def test_a_slot_left_unset_is_found_in_the_root(tmp_path: Path):
    home, root, store = legacy_workspace(tmp_path)
    locations = {"root": str(root), "raw": "", "context": "", "research": "", "projects": str(root / "Projekte")}
    (home / "Data" / "settings.json").write_text(json.dumps({"secondBrain": locations}), encoding="utf-8")
    try:
        result = mf.plan(home, store)
        assert {str(root / "_raw"), str(root / "_context"), str(root / "_research")} <= {r["from"] for r in result["renames"]}
        assert result["settings"] == [], "an unset location stays unset"
    finally:
        store.close()


def test_a_snoozed_older_card_makes_way_too(tmp_path: Path):
    home, root, store = legacy_workspace(tmp_path)
    cards = Cards(home, store, resume_run=lambda card: None)
    try:
        first = mf.prepare_on_start(home, store, cards)
        cards.snooze(first, "2099-01-01T08:00:00+00:00")
        (root / "Projekte" / "Neu" / "_raw").mkdir(parents=True)
        second = mf.prepare_on_start(home, store, cards)
        status = {c["id"]: c["status"] for c in cards.list()}
        assert status[second] == "open" and status[first] == "dismissed"
    finally:
        store.close()


def test_a_location_saved_with_a_tilde_follows_the_rename(tmp_path: Path, monkeypatch):
    home, root, store = legacy_workspace(tmp_path)
    monkeypatch.setenv("HOME", str(tmp_path))
    tilde = "~/" + (root / "_raw").relative_to(tmp_path).as_posix()
    locations = {"root": str(root), "raw": tilde, "context": str(root / "_context"), "research": str(root / "_research"), "projects": str(root / "Projekte")}
    (home / "Data" / "settings.json").write_text(json.dumps({"secondBrain": locations}), encoding="utf-8")
    try:
        mf.execute(home, store, {"kind": mf.CARD_KIND, "fields": mf.plan(home, store)})
        saved = json.loads((home / "Data" / "settings.json").read_text(encoding="utf-8"))["secondBrain"]
        assert saved["raw"] == str(root / "sources")
        assert mf.is_empty(mf.plan(home, store))
    finally:
        store.close()


# ---------- regressions from the cold review, round 4 (2026-12-16) ----------

def test_a_decomposed_path_is_the_same_folder(tmp_path: Path, monkeypatch):
    import unicodedata

    monkeypatch.setenv("HOME", str(tmp_path))
    home, brain = tmp_path / "Tandem", tmp_path / "Gehirn Über"
    (brain / "Proj" / "sources").mkdir(parents=True)
    (home / "Data").mkdir(parents=True)
    (home / "Data" / "settings.json").write_text(json.dumps({"secondBrain": {"root": str(brain)}}), encoding="utf-8")
    scope = Scope(home, {"id": "x", "scope": {"read": [], "write": [str(tmp_path)]}}, second_brain=brain)
    backend, permissions = _backend(tmp_path / "run", scope)
    nfd = unicodedata.normalize("NFD", "/scope/0/Gehirn Über/Proj/sources/n.md")
    assert _verdict(backend, permissions, nfd) == "deny"
    with pytest.raises(CommandError, match="read-only"):
        scope._resolve(unicodedata.normalize("NFD", str(brain / "Proj" / "sources" / "n.md")), scope.write_roots, writing=True)
    assert sorted(p.name for p in (brain / "Proj" / "sources").iterdir()) == []


def test_a_folder_without_sources_can_be_removed_and_one_with_sources_cannot(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path))
    home, docs, brain, top = _locked_workspace(tmp_path)
    (brain / "Proj2" / "notes").mkdir(parents=True)
    scope = Scope(home, {"id": "x", "scope": {"read": [], "write": [str(top)]}}, second_brain=brain)
    backend, _ = _backend(tmp_path / "run", scope)
    assert backend.delete("/scope/0/Docs/Brain/Proj2/notes").error is None
    assert backend.delete("/scope/0/Docs/Brain/Proj").error is not None
    assert backend.delete("/scope/0/Docs").error is not None, "a folder above the brain that holds sources/"
    assert (brain / "Proj" / "sources" / "beleg.md").read_text(encoding="utf-8") == "ORIGINAL"
    assert backend.upload_files([("/scope/0/Docs/Brain/Proj/sources/u.md", b"x")])[0].error == "permission_denied"


def test_a_saved_raw_location_already_renamed_stays_locked(tmp_path: Path):
    rule = folders.ReadOnly({"root": str(tmp_path / "Brain"), "raw": str(tmp_path / "Ev" / "_raw")}, home=tmp_path)
    (tmp_path / "Ev" / "sources").mkdir(parents=True)
    assert rule.locks(tmp_path / "Ev" / "sources" / "x.md")


@pytest.mark.parametrize("raw", ["~nosuchuser-tandem/x", "with\0nul", "relative/raw", "~"])
def test_odd_saved_locations_neither_crash_nor_lock_everything(tmp_path: Path, monkeypatch, raw: str):
    monkeypatch.setenv("HOME", str(tmp_path))
    home, brain = tmp_path / "Tandem", tmp_path / "Brain"
    brain.mkdir()
    (home / "Data").mkdir(parents=True)
    (home / "Data" / "settings.json").write_text(json.dumps({"secondBrain": {"root": str(brain), "raw": raw}}), encoding="utf-8")
    scope = Scope(home, {"id": "x", "scope": {"read": [], "write": [str(tmp_path / "Code")]}}, second_brain=brain)
    (tmp_path / "Code").mkdir()
    assert scope._resolve(str(tmp_path / "Code" / "x.py"), scope.write_roots, writing=True) == (tmp_path / "Code" / "x.py").resolve()


def test_project_context_is_read_from_the_configured_projects_root(tmp_path):
    """M22 acceptance: a Second Brain keeps its projects in `Projekte/` under its root; the agent context reads
    `context/` there (and `_context/` before the migration)."""
    from tandem_brain.icm import build_context

    home, brain = tmp_path / "Tandem", tmp_path / "Second Brain"
    (brain / "Projekte" / "Studium" / "context").mkdir(parents=True)
    (brain / "Projekte" / "Studium" / "context" / "brief.md").write_text("Seminar on Friday.\n", encoding="utf-8")
    (brain / "Projekte" / "Verein" / "_context").mkdir(parents=True)
    (brain / "Projekte" / "Verein" / "_context" / "brief.md").write_text("Board meeting.\n", encoding="utf-8")
    (home / "Data").mkdir(parents=True)
    (home / "Data" / "settings.json").write_text(json.dumps({"secondBrain": {
        "root": str(brain), "projects": str(brain / "Projekte"), "raw": "", "context": "", "research": "", "agents": ""}}), encoding="utf-8")
    assert "Seminar on Friday." in build_context(home, project="Studium")["text"]
    assert "Board meeting." in build_context(home, project="Verein")["text"]


@pytest.mark.parametrize("nested", [False, True])
def test_one_time_move_to_tandem_requires_own_approval(tmp_path, nested):
    home = tmp_path / "Tandem"
    source = tmp_path / "Desktop" / "Ada OS"
    if not nested:
        source /= "Projekte"
    projects = source / "Projekte" if nested else source
    (projects / "Study" / "sources").mkdir(parents=True)
    (projects / "Study/sources/a.txt").write_text("original")
    (source / "context").mkdir()
    store = open_store(home)
    try:
        create_workspace(home, store, {"name": "Ada", "existing": str(source), "projects": []})
        cards = Cards(home, store)
        cid = mf.prepare_on_start(home, store, cards)
        assert cid and source.is_dir()
        assert mf.prepare_on_start(home, store, cards) is None
        card = next(c for c in cards.list() if c["id"] == cid)
        target = home / ("Second Brain" if nested else "Projekte")
        with pytest.raises(CommandError):
            mf.execute(home, store, {**card, "id": "unissued"})
        target.mkdir()
        with pytest.raises(CommandError):
            mf.execute(home, store, card)
        assert source.is_dir()
        target.rmdir()
        assert mf.execute(home, store, card)["status"] == "done"
        saved = json.loads((home / "Data/settings.json").read_text())["secondBrain"]
        assert saved == store.settings_get()["secondBrain"]
        assert saved["root"] == str(target) and saved["context"] == str(target / "context")
        assert (Path(saved["projects"]) / "Study/sources/a.txt").read_text() == "original"
        assert not source.exists() and mf.prepare_on_start(home, store, cards) is None
    finally:
        store.close()


def test_move_preserves_independent_store_and_honours_a_cleared_link(tmp_path):
    home = tmp_path / "Tandem"
    source = tmp_path / "Desktop/Ada/Projekte"
    source.mkdir(parents=True)
    store = open_store(home)
    try:
        create_workspace(home, store, {"name": "Ada", "existing": str(source), "projects": []})
        cards = Cards(home, store)
        cid = mf.prepare_on_start(home, store, cards)
        card = next(c for c in cards.list() if c["id"] == cid)
        path = home / "Data/settings.json"
        original = path.read_text()
        path.write_text(json.dumps({"secondBrain": None}))
        with pytest.raises(CommandError):
            mf.execute(home, store, card)
        assert source.exists()
        path.write_text(original)
        independent = {"root": str(tmp_path / "Other"), "raw": str(tmp_path / "share")}
        store.settings_set({"secondBrain": independent}, by="you")
        mf.execute(home, store, card)
        assert store.settings_get()["secondBrain"] == independent
        assert json.loads(path.read_text())["secondBrain"]["root"] == str(home / "Projekte")
    finally:
        store.close()
