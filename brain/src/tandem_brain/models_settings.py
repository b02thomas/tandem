"""Per-role model defaults stored in the workspace's `config/models.toml` (Phase 2 CONTRACTS §13, §17: legacy `_config/`)."""

import json
import os
import tomllib
from pathlib import Path
from typing import Iterable

from tandem_brain.errors import CommandError
from tandem_brain.folders import config_file

# §13 canonical roles (chat, voice, heartbeat, dreaming, fast) + Phase-1 roles (background, cheap, local).
ROLES = frozenset({"chat", "voice", "heartbeat", "dreaming", "fast", "background", "cheap", "local"})
VOICE_MODES = ("parakeet+chat", "gemini-live")


class ModelSettings:
    def __init__(self, root: str | Path):
        self.root = Path(root)

    @property
    def path(self) -> Path:
        # Looked up on every access: the folder migration may rename _config/ while the brain runs (§17).
        return config_file(self.root, "models.toml")

    def roles(self) -> dict[str, str]:
        try:
            with self.path.open("rb") as file:
                values = tomllib.load(file).get("roles", {})
        except FileNotFoundError:
            return {}
        except (OSError, tomllib.TOMLDecodeError) as error:
            raise CommandError("invalid_models", f"{self.path.parent.name}/models.toml is invalid") from error
        return {key: value for key, value in values.items() if key in ROLES and isinstance(value, str)} if isinstance(values, dict) else {}

    def set_role(self, role: str, model: str, available: Iterable[str]) -> dict[str, str]:
        if not isinstance(role, str) or role not in ROLES:
            raise CommandError("bad_args", f"Unknown model role {role}")
        choices = list(VOICE_MODES) if role == "voice" else list(available)
        if model not in choices:
            raise CommandError("model_unavailable", f"Model {model} is not available")
        values = {**self.roles(), role: model}
        self._write(values)
        return values

    def resolve(self, available: Iterable[str], *, has_gemini: bool | None = None) -> tuple[dict[str, str], list[str]]:
        choices = list(available)
        saved = self.roles()
        default = choices[0] if choices else ""
        values: dict[str, str] = {}
        notices: list[str] = []

        # Resolve chat first so every other model role can fall back deterministically to chat (CONTRACTS §13).
        chat_saved = saved.get("chat")
        if choices:
            if chat_saved and chat_saved in choices:
                values["chat"] = chat_saved
            else:
                values["chat"] = default
                if chat_saved:
                    notices.append(f"chat now uses {default} because {chat_saved} is unavailable")
        else:
            values["chat"] = chat_saved or ""

        # Resolve voice role (gemini-live or parakeet+chat).
        voice_saved = saved.get("voice")
        if voice_saved == "gemini-live" and has_gemini is False and choices:
            values["voice"] = "parakeet+chat"
            notices.append("voice now uses parakeet+chat because gemini-live requires a Gemini key")
        elif voice_saved in VOICE_MODES:
            values["voice"] = voice_saved
        else:
            values["voice"] = "gemini-live" if has_gemini else "parakeet+chat"

        chat_fallback = values["chat"] or default
        for role in sorted(ROLES - {"chat", "voice"}):
            model = saved.get(role, chat_fallback)
            if not choices:
                values[role] = model
                continue
            if model not in choices:
                values[role] = chat_fallback
                if role in saved:
                    notices.append(f"{role} now uses {chat_fallback} because {model} is unavailable")
            else:
                values[role] = model

        if notices:
            # A chat catalog cannot establish whether a dedicated Live key exists.
            persisted = values.copy()
            if has_gemini is None and not voice_saved:
                persisted.pop("voice")
            self._write(persisted)
        return values, notices

    def resolve_role(self, role: str, available: Iterable[str] | None = None) -> tuple[str | None, str | None]:
        """Resolve a single model role (e.g. heartbeat, dreaming, fast), falling back to chat with a notice if missing."""
        saved = self.roles()
        chat_model = saved.get("chat")
        chosen = saved.get(role) or chat_model
        if available is None:
            return chosen, None
        choices = list(available)
        if not choices:
            return chosen, None
        fallback = chat_model if chat_model in choices else choices[0]
        if chosen and chosen in choices:
            return chosen, None
        notice = f"{role} fell back to {fallback} because {chosen} is unavailable" if chosen else None
        return fallback, notice

    def _write(self, values: dict[str, str]) -> None:
        body = "[roles]\n" + "".join(f"{key} = {json.dumps(values[key], ensure_ascii=False)}\n" for key in sorted(values))
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temp = self.path.with_name(self.path.name + ".tmp")
        try:
            temp.write_text(body, encoding="utf-8")
            os.replace(temp, self.path)
        finally:
            temp.unlink(missing_ok=True)
