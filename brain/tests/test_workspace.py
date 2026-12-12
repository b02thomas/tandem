"""T5.2 Workspace: frontmatter, snapshots, watching and file scopes."""

import json
import threading
import time

import pytest

from tandem_brain.errors import CommandError
from tandem_brain.workspace import load, scope, watch


def workspace(root):
    (root / "Agents" / "main").mkdir(parents=True)
    (root / "Harnesses" / "deepagents").mkdir(parents=True)
    (root / "Harnesses" / "deepagents" / "HARNESS.toml").write_text('name = "Deep Agents"\nadapter = "deepagents"\n')
    (root / "Harnesses" / "claude-code").mkdir()
    (root / "Harnesses" / "claude-code" / "HARNESS.toml").write_text('name = "Claude Code"\n')
    (root / "Agents" / "main" / "AGENT.md").write_text(
        "---\nname: Main\nharness: deepagents\nscope:\n  read: [Projekte/Verein]\n  write: [Projekte/Verein/_research]\n---\nMain instructions.\n"
    )
    return root


def test_load_parses_nested_frontmatter_and_known_skills_remain_unmodified(tmp_path):
    root = workspace(tmp_path)
    skill = root / "Skills" / "existing" / "SKILL.md"
    skill.parent.mkdir(parents=True)
    skill.write_text("---\nname: old-flat-skill\n---\nExisting skill.\n")

    snapshot = load(root)

    assert snapshot.agents[0]["name"] == "Main"
    assert snapshot.agents[0]["scope"] == {"read": ["Projekte/Verein"], "write": ["Projekte/Verein/_research"]}
    assert snapshot.agents[0]["instructions"] == "Main instructions."
    assert snapshot.agents[0].get("error") is None
    assert skill.read_text().startswith("---\nname: old-flat-skill")
    assert {h["id"] for h in snapshot.harnesses} == {"deepagents", "claude-code"}


def test_malformed_agent_is_kept_as_an_error_entry(tmp_path):
    root = workspace(tmp_path)
    broken = root / "Agents" / "broken"
    broken.mkdir()
    (broken / "AGENT.md").write_text("---\nname: [unterminated\nharness: deepagents\n---\n")

    entry = next(item for item in load(root).agents if item["id"] == "broken")

    assert "error" in entry
    assert entry["error"]


def test_frontmatter_is_bounded_before_yaml_parsing(tmp_path):
    root = workspace(tmp_path)
    file = root / "Agents" / "main" / "AGENT.md"
    file.write_text("---\nname: Main\nharness: deepagents\nextra: " + ("1:" * 5_000) + "1\n---\n")

    entry = load(root).agents[0]

    assert entry["error"] == "frontmatter exceeds 8192 bytes"


def test_required_and_unknown_harnesses_are_reported_per_entry(tmp_path):
    root = workspace(tmp_path)
    missing = root / "Agents" / "missing"
    unknown = root / "Agents" / "unknown"
    missing.mkdir()
    unknown.mkdir()
    (missing / "AGENT.md").write_text("---\nname: Missing Harness\n---\n")
    (unknown / "AGENT.md").write_text("---\nname: Unknown\nharness: absent\n---\n")

    entries = {item["id"]: item for item in load(root).agents}

    assert entries["missing"]["error"] == "missing required harness"
    assert entries["unknown"]["error"] == "unknown harness: absent"


def test_unknown_frontmatter_key_is_a_warning(tmp_path):
    root = workspace(tmp_path)
    file = root / "Agents" / "main" / "AGENT.md"
    file.write_text("---\nname: Main\nharness: deepagents\nfuture_setting: 7\n---\n")

    entry = load(root).agents[0]

    assert entry["warnings"] == ["Unknown keys: future_setting"]
    assert "error" not in entry


def test_templates_and_runs_are_never_agents(tmp_path):
    root = workspace(tmp_path)
    for name in ("_templates", "runs"):
        (root / "Agents" / name).mkdir()
        (root / "Agents" / name / "AGENT.md").write_text("---\nname: Skip\nharness: deepagents\n---\n")

    assert [entry["id"] for entry in load(root).agents] == ["main"]


def test_second_brain_locations_are_imported_from_senses_settings(tmp_path):
    root = workspace(tmp_path)
    brain = tmp_path / "notes"
    brain.mkdir()
    (root / "Data").mkdir()
    (root / "Data" / "settings.json").write_text(json.dumps({"secondBrain": {
        "root": str(brain), "raw": str(brain / "_raw"), "projects": str(brain / "Projekte"),
    }}))

    assert load(root).second_brain == {
        "root": str(brain.resolve()), "raw": str((brain / "_raw").resolve()), "projects": str((brain / "Projekte").resolve()),
    }


def test_scope_cannot_read_a_sibling_project_or_escape_via_parent(tmp_path):
    root = workspace(tmp_path / "Tandem")
    brain = tmp_path / "brain"
    allowed = brain / "Projekte" / "Verein"
    sibling = brain / "Projekte" / "Studium"
    allowed.mkdir(parents=True)
    sibling.mkdir(parents=True)
    (allowed / "note.md").write_text("member notes")
    (sibling / "private.md").write_text("study notes")
    agent = load(root).agents[0]
    agent["scope"]["read"] = ["Projekte/Verein"]
    agent["scope"]["write"] = []
    access = scope(root, agent, brain)

    assert access.read("Projekte/Verein/note.md") == "member notes"
    with pytest.raises(CommandError, match="outside its declared scope"):
        access.read("Projekte/Studium/private.md")
    with pytest.raises(CommandError, match="outside its declared scope"):
        access.read("Projekte/Verein/../../Studium/private.md")


def test_scope_resolves_symlinks_and_raw_is_read_only(tmp_path):
    root = workspace(tmp_path / "Tandem")
    brain = tmp_path / "brain"
    project = brain / "Projekte" / "Verein"
    (project / "_research").mkdir(parents=True)
    (brain / "_raw").mkdir()
    (brain / "_raw" / "source.txt").write_text("source")
    (project / "_research" / "note.md").write_text("draft")
    agent = load(root).agents[0]
    agent["scope"]["read"] = ["Projekte/Verein", "_raw"]
    agent["scope"]["write"] = ["Projekte/Verein"]
    access = scope(root, agent, brain)
    (brain / "linked").symlink_to(tmp_path / "outside", target_is_directory=True)
    (tmp_path / "outside").mkdir()
    (tmp_path / "outside" / "secret.md").write_text("secret")
    assert access.read("_raw/source.txt") == "source"
    assert access.write("Projekte/Verein/new.md", "new") == project / "new.md"
    with pytest.raises(CommandError, match="_raw is read-only"):
        access.write("_raw/source.txt", "changed")
    with pytest.raises(CommandError, match="outside its declared scope"):
        access.read("linked/secret.md")


def test_watch_debounces_add_and_delete_and_reports_the_new_snapshot(tmp_path):
    root = workspace(tmp_path)
    snapshots = []
    changed = threading.Event()
    watcher = watch(root, lambda snapshot: (snapshots.append(snapshot), changed.set()))
    try:
        new_agent = root / "Agents" / "x"
        new_agent.mkdir()
        (new_agent / "AGENT.md").write_text("---\nname: X\nharness: deepagents\n---\n")
        assert changed.wait(2)
        assert any(agent["id"] == "x" for agent in snapshots[-1].agents)

        changed.clear()
        (new_agent / "AGENT.md").unlink()
        assert changed.wait(2)
        assert all(agent["id"] != "x" for agent in snapshots[-1].agents)
    finally:
        watcher.stop()
