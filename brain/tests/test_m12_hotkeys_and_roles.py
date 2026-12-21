"""Tests for Phase 2 M12: unified hotkeys (CONTRACTS §11) and configurable model roles (§13)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from tandem_brain.memory import Memory
from tandem_brain.models_settings import ModelSettings
from tandem_brain.store import Store
from tandem_brain.store.commands import store_commands


def test_hotkeys_single_source_of_truth_syncs_with_settings_json(tmp_path: Path):
    home = tmp_path / "Tandem"
    (home / "Data").mkdir(parents=True)
    (home / "Data" / "settings.json").write_text(
        json.dumps({"keys": {"talk": ["option", "command"], "write": ["option", "shift"], "highlight": ["control", "command"]}}),
        encoding="utf-8",
    )
    store = Store(home / "Data" / "tandem.db")
    try:
        cmds = store_commands(store, home=home)
        loaded = cmds["settings.get"]({})
        assert loaded["hotkeys"]["talk"] == ["option", "command"]
        assert loaded["hotkeys"]["type"] == ["option", "shift"]
        assert loaded["hotkeys"]["area"] == ["control", "command"]
        assert loaded["hotkeys"]["workspace"]

        updated = cmds["settings.set"]({
            "values": {
                "hotkeys": {
                    "talk": ["control", "option"],
                    "type": ["option", "command"],
                    "area": ["control", "command"],
                    "workspace": "Control+Alt+KeyT",
                }
            }
        })
        assert updated["hotkeys"]["talk"] == ["control", "option"]
        assert updated["hotkeys"]["workspace"] == "Control+Alt+KeyT"

        disk = json.loads((home / "Data" / "settings.json").read_text(encoding="utf-8"))
        assert disk["keys"]["talk"] == ["control", "option"]
        assert disk["keys"]["write"] == ["option", "command"]
        assert disk["keys"]["highlight"] == ["control", "command"]
        assert disk["hotkeys"]["workspace"] == "Control+Alt+KeyT"
    finally:
        store.close()


@pytest.mark.asyncio
async def test_model_roles_support_smaller_heartbeat_and_dreaming_models_with_chat_fallback(tmp_path: Path):
    settings = ModelSettings(tmp_path)
    avail = ["claude:opus-4.7", "gemini:flash", "ollama:qwen3:8b"]
    settings.set_role("chat", "claude:opus-4.7", avail)
    settings.set_role("voice", "gemini-live", avail)
    settings.set_role("heartbeat", "ollama:qwen3:8b", avail)
    settings.set_role("dreaming", "gemini:flash", avail)
    settings.set_role("fast", "gemini:flash", avail)

    roles, notices = settings.resolve(avail, has_gemini=True)
    assert notices == []
    assert roles["chat"] == "claude:opus-4.7"
    assert roles["voice"] == "gemini-live"
    assert roles["heartbeat"] == "ollama:qwen3:8b"
    assert roles["dreaming"] == "gemini:flash"
    assert roles["fast"] == "gemini:flash"

    # Memory.dream() resolves the configured dreaming model role.
    mem = Memory(tmp_path, dream_model=lambda: settings.resolve_role("dreaming", avail))
    mem.note("Fact from voice", "voice:gemini-live")
    await mem.dream()
    assert mem.last_dream_model == "gemini:flash"

    # When ollama goes offline, heartbeat deterministically falls back to chat and emits a notice.
    reduced = ["claude:opus-4.7", "gemini:flash"]
    hb_model, notice = settings.resolve_role("heartbeat", reduced)
    assert hb_model == "claude:opus-4.7"
    assert notice and "heartbeat" in notice and "claude:opus-4.7" in notice

    # When Gemini key is removed, voice falls back to parakeet+chat and dreaming/fast fall back to chat.
    only_claude = ["claude:opus-4.7"]
    resolved, fallbacks = settings.resolve(only_claude, has_gemini=False)
    assert resolved["voice"] == "parakeet+chat"
    assert resolved["dreaming"] == "claude:opus-4.7"
    assert resolved["fast"] == "claude:opus-4.7"
    assert any("voice" in n for n in fallbacks)
    assert any("dreaming" in n for n in fallbacks)


@pytest.mark.asyncio
async def test_live_requires_confirmation_and_reports_actual_mode(tmp_path):
    from tandem_brain.errors import CommandError
    from tandem_brain.main import _model_commands

    class Senses:
        mode = "classic"
        accept = False

        async def call(self, method, path, body):
            if path == "/v1/models":
                return {"data": [{"id": "gemini:test"}]}
            assert path == "/voice/mode"
            if method == "POST" and self.accept:
                self.mode = body["mode"]
            return {"ok": True, "voiceMode": self.mode}

    senses = Senses()
    commands = _model_commands(tmp_path, senses)
    args = {"role": "voice", "model": "gemini-live"}
    assert (await commands["models.roles"]({}))["roles"]["voice"] == "parakeet+chat"
    with pytest.raises(CommandError, match="voice"):
        await commands["models.set_role"](args)
    assert "voice" not in ModelSettings(tmp_path).roles()
    senses.accept = True
    await commands["models.set_role"](args)
    assert senses.mode == "live"
    assert ModelSettings(tmp_path).roles()["voice"] == "gemini-live"


@pytest.mark.asyncio
async def test_live_voice_is_independent_of_chat_catalog_and_recovers_on_write_error(tmp_path, monkeypatch):
    from tandem_brain.errors import CommandError
    from tandem_brain.main import _model_commands

    class Senses:
        mode = "live"

        async def call(self, method, path, body):
            if path == "/v1/models":
                return {"data": [{"id": "openai:test"}]}
            if method == "POST":
                self.mode = body["mode"]
            return {"ok": True, "voiceMode": self.mode}

    settings = ModelSettings(tmp_path)
    settings.set_role("voice", "gemini-live", [])
    settings.set_role("chat", "old:model", ["old:model"])
    senses = Senses()
    commands = _model_commands(tmp_path, senses)
    result = await commands["models.roles"]({})
    assert result["roles"]["voice"] == settings.roles()["voice"] == "gemini-live"
    assert not any("voice" in n for n in result["notifications"])

    def denied(self, values):
        raise PermissionError()

    monkeypatch.setattr(ModelSettings, "_write", denied)
    with pytest.raises(CommandError, match="save"):
        await commands["models.set_role"]({"role": "voice", "model": "parakeet+chat"})
    assert senses.mode == "live"
