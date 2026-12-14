"""Per-role model defaults stored in the workspace's `_config/models.toml`."""

import json
import os
import tomllib
from pathlib import Path
from typing import Iterable

from tandem_brain.errors import CommandError

ROLES = frozenset({"chat", "background", "cheap", "local"})


class ModelSettings:
    def __init__(self, root: str | Path):
        self.path = Path(root) / "_config" / "models.toml"

    def roles(self) -> dict[str, str]:
        try:
            with self.path.open("rb") as file:
                values = tomllib.load(file).get("roles", {})
        except FileNotFoundError:
            return {}
        except (OSError, tomllib.TOMLDecodeError) as error:
            raise CommandError("invalid_models", "_config/models.toml is invalid") from error
        return {key: value for key, value in values.items() if key in ROLES and isinstance(value, str)} if isinstance(values, dict) else {}

    def set_role(self, role: str, model: str, available: Iterable[str]) -> dict[str, str]:
        if not isinstance(role, str) or role not in ROLES:
            raise CommandError("bad_args", f"Unknown model role {role}")
        if model not in available:
            raise CommandError("model_unavailable", f"Model {model} is not available")
        values = {**self.roles(), role: model}
        self._write(values)
        return values

    def resolve(self, available: Iterable[str]) -> tuple[dict[str, str], list[str]]:
        choices = list(available)
        saved = self.roles()
        default = choices[0] if choices else ""
        values = {role: saved.get(role, default) for role in sorted(ROLES)}
        notices = []
        if not choices:
            return values, notices
        for role, model in tuple(values.items()):
            if model not in choices:
                values[role] = choices[0]
                if role in saved:
                    notices.append(f"{role} now uses {choices[0]} because {model} is unavailable")
        if notices:
            self._write(values)
        return values, notices

    def _write(self, values: dict[str, str]) -> None:
        body = "[roles]\n" + "".join(f"{key} = {json.dumps(values[key], ensure_ascii=False)}\n" for key in sorted(values))
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temp = self.path.with_name(self.path.name + ".tmp")
        try:
            temp.write_text(body, encoding="utf-8")
            os.replace(temp, self.path)
        finally:
            temp.unlink(missing_ok=True)
