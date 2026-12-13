"""Workspace creation used by the onboarding Bridge command."""

from __future__ import annotations

import json
import shutil
from pathlib import Path
from typing import Any

from tandem_brain.errors import CommandError
from tandem_brain.store import Store

TEMPLATE_ROOT = Path(__file__).resolve().parents[4] / "templates" / "workspace"


def workspace_commands(
    home: str | Path,
    store: Store,
    *,
    desktop_root: str | Path | None = None,
    template_root: str | Path = TEMPLATE_ROOT,
) -> dict[str, Any]:
    def finish(args):
        name = args.get("name")
        if not isinstance(name, str) or not name.strip() or len(name.splitlines()) != 1:
            raise CommandError("bad_args", "Enter a name on one line")
        owner = Path(home) / "_config" / "owner.md"
        owner.parent.mkdir(parents=True, exist_ok=True)
        existing = owner.read_text(encoding="utf-8") if owner.exists() else "# Owner\n"
        if not any(line.strip().startswith("Name:") and line.strip()[5:].strip() for line in existing.splitlines()):
            owner.write_text(f"{existing.rstrip()}\n\nName: {name.strip()}\n", encoding="utf-8")
        return {"completed": True}

    return {
        "workspace.create": lambda args: create_workspace(home, store, args, desktop_root=desktop_root, template_root=template_root),
        "onboarding.finish": finish,
    }


def create_workspace(
    home: str | Path,
    store: Store,
    args: dict[str, Any],
    *,
    desktop_root: str | Path | None = None,
    template_root: str | Path = TEMPLATE_ROOT,
) -> dict[str, Any]:
    if not isinstance(args, dict):
        raise CommandError("bad_args", "Workspace details must be an object")
    name = args.get("name")
    projects = _projects(args.get("projects"))
    if not isinstance(name, str) or not name.strip():
        raise CommandError("bad_args", "Enter your name")

    home_path = Path(home).expanduser().resolve()
    existing = args.get("existing")
    if existing is not None:
        if not isinstance(existing, str) or not existing.strip():
            raise CommandError("bad_args", "Choose an existing folder")
        root = Path(existing).expanduser().resolve()
        if not root.is_dir():
            raise CommandError("not_found", "The selected folder does not exist")
    else:
        folder_name = _folder_name(name)
        desktop = Path(desktop_root).expanduser().resolve() if desktop_root else Path.home() / "Desktop"
        root = (desktop / folder_name / "Projekte").resolve()
        copy_missing_templates(Path(template_root).expanduser().resolve(), home_path)
        root.mkdir(parents=True, exist_ok=True)
        for project in projects:
            project_root = root / project
            if not project_root.resolve().is_relative_to(root):
                raise CommandError("bad_args", "Project folder must stay inside the Second Brain")
            project_root.mkdir(parents=True, exist_ok=True)
            for child in ("_context", "_research", "_raw"):
                (project_root / child).mkdir(exist_ok=True)
            rules = project_root / "AGENTS.md"
            if not rules.exists():
                rules.write_text(
                    "# Project workspace\n\n"
                    "Keep source evidence in `_raw/` unchanged. Put working notes in `_context/`, "
                    "research in `_research/`, and follow project-specific instructions.\n",
                    encoding="utf-8",
                )

    locations = _locations(root)
    _save_settings(home_path / "Data" / "settings.json", locations)
    if store.settings_get().get("secondBrain") != locations:
        store.settings_set({"secondBrain": locations}, by="you")
    return {"root": str(root), "projects": projects}


def _projects(value: Any) -> list[str]:
    if not isinstance(value, list) or any(not isinstance(item, str) for item in value):
        raise CommandError("bad_args", "Choose a list of project names")
    out: list[str] = []
    seen: set[str] = set()
    for item in value:
        project = item.strip()
        if not project or project in {".", ".."} or any(char in project for char in "/\\<>:\"|?*") or any(ord(char) < 32 for char in project):
            raise CommandError("bad_args", "Project names must be folder names")
        if project.casefold() not in seen:
            seen.add(project.casefold())
            out.append(project)
    return out


def _folder_name(name: str) -> str:
    first = name.strip().split()[0]
    if first in {".", ".."} or first.endswith((".", " ")) or any(char in first for char in "/\\<>:\"|?*") or any(ord(char) < 32 for char in first):
        raise CommandError("bad_args", "Choose a valid name for the Desktop folder")
    return first


def copy_missing_templates(source: Path, destination: Path) -> None:
    if not source.is_dir():
        raise CommandError("not_ready", "Workspace templates are unavailable")
    destination.mkdir(parents=True, exist_ok=True)
    for item in source.rglob("*"):
        relative = item.relative_to(source)
        if relative == Path("_config") / "owner.md":
            continue
        target = destination / relative
        if target.is_symlink():
            raise CommandError("bad_workspace", f"Workspace template target is a symbolic link: {target.name}")
        if item.is_dir():
            target.mkdir(parents=True, exist_ok=True)
        elif not target.exists():
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(item, target)


def _locations(root: Path) -> dict[str, str]:
    children = {item.name.casefold(): item for item in root.iterdir() if item.is_dir()}
    return {
        "root": str(root),
        "raw": str(children.get("_raw", "")) if children.get("_raw") else "",
        "context": str(children.get("_context", "")) if children.get("_context") else "",
        "research": str(children.get("_research", "")) if children.get("_research") else "",
        "projects": str(children.get("projekte") or children.get("projects") or root),
        "agents": str(children.get(".agents", "")) if children.get(".agents") else "",
    }


def _save_settings(path: Path, locations: dict[str, str]) -> None:
    try:
        current = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
        if not isinstance(current, dict):
            current = {}
        if current.get("secondBrain") == locations:
            return
        current["secondBrain"] = locations
        path.parent.mkdir(parents=True, exist_ok=True)
        temp = path.with_name(path.name + ".tmp")
        temp.write_text(json.dumps(current, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        temp.replace(path)
    except (OSError, UnicodeError, ValueError) as error:
        raise CommandError("settings_write_failed", f"Could not save Second Brain locations: {error}") from error
