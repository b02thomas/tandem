import tomllib

import pytest

from tandem_brain.models_settings import ModelSettings
from tandem_brain.server.app import CommandError


def test_role_write_is_valid_toml_and_only_accepts_available_models(tmp_path):
    settings = ModelSettings(tmp_path)
    roles = settings.set_role("chat", "local:vendor/model", ["local:vendor/model", "codex"])
    with settings.path.open("rb") as file:
        assert tomllib.load(file) == {"roles": {"chat": "local:vendor/model"}}
    assert roles == {"chat": "local:vendor/model"}
    assert settings.set_role("background", "codex", ["local:vendor/model", "codex"]) == {
        "chat": "local:vendor/model", "background": "codex",
    }
    with pytest.raises(CommandError, match="not available"):
        settings.set_role("cheap", "no-longer-served", ["local:vendor/model", "codex"])
    with pytest.raises(CommandError, match="Unknown model role"):
        settings.set_role("admin", "codex", ["codex"])


def test_missing_role_target_falls_back_to_first_available_and_reports_why(tmp_path):
    settings = ModelSettings(tmp_path)
    settings.set_role("chat", "openai:retired", ["openai:retired"])
    roles, notices = settings.resolve(["ollama:qwen3", "deepagents", "codex"])
    assert roles["chat"] == "ollama:qwen3"
    assert notices == ["chat now uses ollama:qwen3 because openai:retired is unavailable"]
    assert settings.roles()["chat"] == "ollama:qwen3"
