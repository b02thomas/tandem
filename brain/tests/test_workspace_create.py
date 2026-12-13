import json
from pathlib import Path

import pytest

from tandem_brain.errors import CommandError
from tandem_brain.store import Store
from tandem_brain.workspace.onboarding import create_workspace, workspace_commands


def open_store(tmp_path: Path) -> Store:
    data = tmp_path / "Data"
    data.mkdir(exist_ok=True)
    return Store(data / "tandem.db")


def test_workspace_create_copies_template_and_creates_projects_idempotently(tmp_path: Path):
    template = tmp_path / "template"
    (template / "Agents" / "main").mkdir(parents=True)
    (template / "_config").mkdir()
    (template / "AGENTS.md").write_text("template rules\n", encoding="utf-8")
    (template / "_config" / "owner.md").write_text("template owner\n", encoding="utf-8")
    (template / "Agents" / "main" / "AGENT.md").write_text("template agent\n", encoding="utf-8")
    home = tmp_path / "Tandem"
    desktop = tmp_path / "Desktop"
    store = open_store(tmp_path)
    try:
        command = workspace_commands(home, store, desktop_root=desktop, template_root=template)["workspace.create"]
        args = {"name": "Ada Lovelace", "projects": ["Studies", "Finance"]}
        result = command(args)
        root = desktop / "Ada" / "Projekte"
        assert result == {"root": str(root), "projects": ["Studies", "Finance"]}
        for project in args["projects"]:
            project_root = root / project
            assert (project_root / "AGENTS.md").is_file()
            assert all((project_root / part).is_dir() for part in ("_context", "_research", "_raw"))
        assert (home / "AGENTS.md").read_text(encoding="utf-8") == "template rules\n"
        assert not (home / "_config" / "owner.md").exists(), "onboarding finish writes the owner file"

        edited = home / "AGENTS.md"
        edited.write_text("owner edit\n", encoding="utf-8")
        before = {path.relative_to(tmp_path): path.stat().st_mtime_ns for path in tmp_path.rglob("*") if path.is_file()}
        again = command(args)
        after = {path.relative_to(tmp_path): path.stat().st_mtime_ns for path in tmp_path.rglob("*") if path.is_file()}
        assert again == result
        assert before == after
        assert edited.read_text(encoding="utf-8") == "owner edit\n"
        saved = json.loads((home / "Data" / "settings.json").read_text(encoding="utf-8"))
        assert saved["secondBrain"] == store.settings_get()["secondBrain"]
        assert saved["secondBrain"]["root"] == str(root)
    finally:
        store.close()


def test_workspace_create_uses_existing_folder_without_copying(tmp_path: Path):
    home = tmp_path / "Tandem"
    existing = tmp_path / "Vault"
    existing.mkdir()
    (existing / "notes.md").write_text("keep", encoding="utf-8")
    template = tmp_path / "template"
    template.mkdir()
    (template / "AGENTS.md").write_text("workspace template", encoding="utf-8")
    store = open_store(tmp_path)
    try:
        result = create_workspace(home, store, {"name": "Ada", "projects": ["Studies"], "existing": str(existing)}, template_root=template)
        assert result == {"root": str(existing), "projects": ["Studies"]}
        assert (existing / "notes.md").read_text(encoding="utf-8") == "keep"
        assert not (home / "AGENTS.md").exists()
        assert store.settings_get()["secondBrain"]["root"] == str(existing)
    finally:
        store.close()


@pytest.mark.parametrize("args", [
    {"name": "", "projects": []},
    {"name": "Ada", "projects": ["../escape"]},
    {"name": "Ada", "projects": "Studies"},
    {"name": "Ada", "projects": [], "existing": "missing-folder"},
])
def test_workspace_create_rejects_bad_inputs(tmp_path: Path, args: dict):
    store = open_store(tmp_path)
    try:
        with pytest.raises(CommandError):
            create_workspace(tmp_path / "Tandem", store, args, desktop_root=tmp_path / "Desktop", template_root=tmp_path / "template")
    finally:
        store.close()


def test_finish_writes_owner_only_once_and_preserves_notes(tmp_path):
    store = open_store(tmp_path)
    try:
        finish = workspace_commands(tmp_path, store)["onboarding.finish"]
        owner = tmp_path / "_config/owner.md"
        owner.parent.mkdir()
        owner.write_text("# Owner\n\nKeep my notes.\n")
        with pytest.raises(CommandError):
            finish({"name": "  "})
        assert finish({"name": "Ada"}) == {"completed": True}
        finish({"name": "Ada"})
        assert owner.read_text() == "# Owner\n\nKeep my notes.\n\nName: Ada\n"
    finally:
        store.close()
