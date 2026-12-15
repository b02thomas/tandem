"""Tests for Phase 2 M13 T13.3: legacy ~/Jarvis/ migration and AGPL-3.0 license compliance."""

from __future__ import annotations

import json
from pathlib import Path

from tandem_brain.memory import Memory
from tandem_brain.scheduler import LoopClock, Scheduler
from tandem_brain.store import Store
from tandem_brain.store.commands import store_commands


def test_legacy_jarvis_fixture_migrates_memory_jobs_and_hotkeys_without_data_loss(tmp_path: Path):
    home = tmp_path / "Tandem"
    data = home / "Data"
    data.mkdir(parents=True)

    # 1. Legacy memory.json fixture
    (data / "memory.json").write_text(
        json.dumps({"version": 1, "commitments": [], "facts": [{"id": "f1", "text": "Benedikt runs marathons", "source": "chat"}]}),
        encoding="utf-8",
    )
    # 2. Legacy jobs.json fixture
    (data / "jobs.json").write_text(
        json.dumps({"version": 1, "jobs": [{"id": "j1", "title": "Morning Brief", "brief": "Summarize today", "due": 1797408000000, "repeat": "daily"}]}),
        encoding="utf-8",
    )
    # 3. Legacy settings.json fixture
    (data / "settings.json").write_text(
        json.dumps({"keys": {"talk": ["option", "command"], "write": ["option", "shift"], "highlight": ["control", "command"]}}),
        encoding="utf-8",
    )

    store = Store(data / "tandem.db")
    try:
        mem = Memory(home, store)
        mem.import_legacy()
        recalled = mem.recall("marathons")
        assert any("marathons" in hit["text"] for hit in recalled)

        sched = Scheduler(home, LoopClock())
        sched.import_legacy_jobs()
        assert (data / "jobs-imported.json").exists()

        cmds = store_commands(store, home=home)
        cfg = cmds["settings.get"]({})
        assert cfg["hotkeys"]["talk"] == ["option", "command"]
        assert cfg["hotkeys"]["type"] == ["option", "shift"]
    finally:
        store.close()


def test_agpl_license_and_third_party_notices_are_present_and_bundled():
    repo_root = Path(__file__).resolve().parents[2]
    license_text = (repo_root / "LICENSE").read_text(encoding="utf-8")
    notices_text = (repo_root / "THIRD_PARTY_NOTICES.md").read_text(encoding="utf-8")
    tauri_conf = json.loads((repo_root / "desktop" / "tauri.conf.json").read_text(encoding="utf-8"))

    assert "GNU AFFERO GENERAL PUBLIC LICENSE" in license_text
    assert "Version 3" in license_text
    assert "Readex Pro" in notices_text
    assert "Martian Mono" in notices_text
    resources = tauri_conf["bundle"]["resources"]
    assert resources.get("../LICENSE") == "LICENSE"
    assert resources.get("../THIRD_PARTY_NOTICES.md") == "THIRD_PARTY_NOTICES.md"
