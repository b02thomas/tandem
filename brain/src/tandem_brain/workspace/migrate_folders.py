"""Folder migration to the names without an underscore (Phase 3 §17).

`plan` only reads and is idempotent. `prepare` puts the plan on a Prepared card (`kind: folder_migration`). Folders are
renamed only when that card is approved: `execute` renames each entry that is on the card and still planned, rewrites
in the listed AGENTS.md files the paths to the folders that really were renamed, and points saved Second Brain
locations at them, in the store and in settings.json each on its own. A conflict (old and new folder both exist) is
reported and never merged. A failed rename is reported on its entry and the rest goes on; what is left shows up on the
next card. A run that stopped with an error reopens its card, and approving it again finishes the job: folders renamed
in the stopped attempt still get their AGENTS.md and settings.
"""

from __future__ import annotations

import difflib
import hashlib
import json
import os
import re
from pathlib import Path
from typing import Any

from tandem_brain import folders
from tandem_brain.errors import CommandError
from tandem_brain.workspace.onboarding import _save_settings, sync_second_brain_projects

CARD_KIND = "folder_migration"
SETTING_KEY = "folderMigration"
LOCATION_SLOTS = {"raw": folders.SOURCES, "context": folders.CONTEXT, "research": folders.RESEARCH}
_SKIP_PROJECTS = {".git", "node_modules", "skills", "code"} | set(folders.SLOT_NAMES)
_NEW_BY_LEGACY = {legacy: new for new, legacy in folders.LEGACY.items()}


def rewrite_text(text: str, pairs: list[tuple[str, str]]) -> str:
    """Replace each old relative path (`_raw`, `Projekte/Verein/_raw`, `Agents/_templates`) followed by `/` with its
    new one, only where it starts a path (`./` allowed), so `docs/_templates/` or `../_raw/` (someone else's folder)
    stay as they are. Longer paths first, so a nested path is not cut by its last part."""
    for old, new in sorted(pairs, key=lambda pair: -len(pair[0])):
        pattern = re.compile(r"(?<![A-Za-z0-9._/-])(\./)?" + re.escape(old) + "/")
        text = pattern.sub(lambda m, new=new: (m.group(1) or "") + new + "/", text)
    return text


_BRAIN_KINDS = {"root_slot", "project_slot"}


def _pairs(directory: Path, moved: list[dict[str, str]], generic: set[str]) -> list[tuple[str, str]]:
    """What an AGENTS.md in `directory` should say differently: the path from there to every renamed folder below it,
    and the bare old names of the renamed kinds in `generic` (the Tandem home and the brain root describe the folders
    in general; the brain root only its own slot names, so a vault's own `_templates/` keeps its name)."""
    pairs = []
    for item in moved:
        source, target = Path(item["from"]), Path(item["to"])
        if source.is_relative_to(directory):
            pairs.append((source.relative_to(directory).as_posix(), target.relative_to(directory).as_posix()))
    pairs.extend({(Path(item["from"]).name, Path(item["to"]).name) for item in moved if item["kind"] in generic})
    return list(dict.fromkeys(pairs))


def _agents_files(home: Path, root: Path | None, moved: list[dict[str, str]]) -> dict[Path, set[str]]:
    """The AGENTS.md files to look at, each with the kinds whose bare old names it may mention in general."""
    dirs: dict[Path, set[str]] = {home: {"config", "templates"} | _BRAIN_KINDS}
    if root is not None:
        dirs.setdefault(root, set()).update(_BRAIN_KINDS)
    for item in moved:
        dirs.setdefault(Path(item["from"]).parent, set())
    return {directory / "AGENTS.md": kinds for directory, kinds in dirs.items()}


def _child(parent: Path, name: str) -> Path | None:
    """The child of `parent` called `name` in any letter case, as it is spelled on disk."""
    try:
        for entry in parent.iterdir():
            if entry.name.casefold() == name.casefold() and entry.is_dir() and not entry.is_symlink():
                return entry
    except OSError:
        return None
    return None


def _file_locations(home: Path) -> dict[str, Any] | None:
    try:
        data = json.loads((home / "Data" / "settings.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    value = data.get("secondBrain") if isinstance(data, dict) else None
    return value if isinstance(value, dict) else None


def _store_locations(store: Any) -> dict[str, Any] | None:
    value = store.settings_get().get("secondBrain") if store is not None else None
    return value if isinstance(value, dict) else None


def _locations(home: Path, store: Any) -> dict[str, str]:
    # settings.json is what senses (the chat) uses and rewrites; the store copy can be older (workspace.create).
    saved = _file_locations(home) or _store_locations(store) or {}
    return {k: v for k, v in saved.items() if isinstance(v, str)}


def _entry(source: Path, target: Path, kind: str, renames: list, conflicts: list, reason: str = "both_exist") -> bool:
    item = {"from": str(source), "to": str(target), "kind": kind}
    if target.exists():
        conflicts.append({**item, "reason": reason})
        return False
    renames.append(item)
    return True


def _brain_root(locations: dict[str, str]) -> Path | None:
    root = Path(locations["root"]).expanduser() if locations.get("root") else None
    # Not resolved: the planned paths come from the same saved locations, so both are spelled alike.
    return root if root is not None and root.is_dir() else None


def _sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def plan(home: str | os.PathLike[str], store: Any = None) -> dict[str, Any]:
    home = Path(home).expanduser().resolve()
    renames: list[dict[str, str]] = []
    conflicts: list[dict[str, str]] = []
    settings: list[dict[str, str]] = []

    old_config = _child(home, folders.LEGACY[folders.CONFIG])
    if old_config is not None:
        _entry(old_config, home / folders.CONFIG, "config", renames, conflicts)
    old_templates = _child(home / "Agents", folders.LEGACY[folders.TEMPLATES])
    if old_templates is not None:
        shelf = home / "Agents" / folders.TEMPLATES
        # An agent someone named "templates" before Phase 3 sits where the shelf goes: they rename that agent first.
        reason = "agent_named_templates" if (shelf / "AGENT.md").is_file() else "both_exist"
        _entry(old_templates, shelf, "templates", renames, conflicts, reason)

    locations = _locations(home, store)
    root = _brain_root(locations)
    if root is not None:
        for key, new_name in LOCATION_SLOTS.items():
            value = locations.get(key)
            # Unset means "the default folder in the root" (senses resolveBrain), so that one is planned too.
            slot = Path(value).expanduser() if value else _child(root, folders.LEGACY[new_name])
            if slot is None:
                continue
            # A location still named by its legacy default is a default; any other name was set by the user.
            if slot.name.casefold() != folders.LEGACY[new_name].casefold() or not slot.is_dir():
                continue
            target = slot.parent / new_name
            # Only a slot that will be renamed gets its saved location rewritten; a conflict keeps both as they are.
            if _entry(slot, target, "root_slot", renames, conflicts) and value:
                settings.append({"key": key, "from": str(slot), "to": str(target)})
        projects = Path(locations.get("projects") or root).expanduser()
        if projects.is_dir():
            for project in sorted(projects.iterdir(), key=lambda p: p.name.casefold()):
                if not project.is_dir() or project.name.startswith(".") or project.name.casefold() in _SKIP_PROJECTS:
                    continue
                for new_name in folders.PROJECT_SLOTS:
                    old = _child(project, folders.LEGACY[new_name])
                    if old is not None and str(old) not in {item["from"] for item in renames + conflicts}:
                        _entry(old, project / new_name, "project_slot", renames, conflicts)

    # An AGENTS.md changes only where it names a folder this plan renames; conflicts keep their names.
    rewrites = []
    if renames:
        for file, generic in _agents_files(home, root, renames).items():
            try:
                text = file.read_text(encoding="utf-8") if file.is_file() else None
            except (OSError, UnicodeError):
                text = None
            if text is None:
                continue
            new = rewrite_text(text, _pairs(file.parent, renames, generic))
            if new != text:
                diff = "".join(difflib.unified_diff(text.splitlines(True), new.splitlines(True), str(file), str(file)))
                rewrites.append({"file": str(file), "diff": diff, "sha": _sha(text)})

    result = {"renames": renames, "conflicts": conflicts, "rewrites": rewrites, "settings": settings}
    result["hash"] = hashlib.sha256(json.dumps({k: result[k] for k in ("renames", "conflicts", "rewrites")}, sort_keys=True).encode()).hexdigest()[:16]
    return result


def is_empty(result: dict[str, Any]) -> bool:
    return not (result["renames"] or result["conflicts"] or result["rewrites"])


def card_for(result: dict[str, Any]) -> dict[str, Any]:
    n, c, r = len(result["renames"]), len(result["conflicts"]), len(result["rewrites"])
    return {
        "kind": CARD_KIND,
        "app": "tandem",
        "title": "Rename folders without the underscore",
        "why": f"{n} folder{'s' if n != 1 else ''} to rename, {c} conflict{'s' if c != 1 else ''}, {r} AGENTS.md to update. Links from other tools (Obsidian) to the old names will break.",
        "cta": "Rename folders",
        "fields": {key: result[key] for key in ("renames", "conflicts", "rewrites", "settings", "hash")},
    }


def prepare(home: str | os.PathLike[str], store: Any, cards: Any) -> dict[str, Any]:
    result = plan(home, store)
    if is_empty(result):
        return {"card": None, **result}
    card_id = cards.prepare(card_for(result))
    store.settings_set({SETTING_KEY: {"hash": result["hash"], "card": card_id}}, by="system")
    return {"card": card_id, **result}


def prepare_on_start(home: str | os.PathLike[str], store: Any, cards: Any) -> str | None:
    """Once per distinct plan: a new card only when the list changed since the last one."""
    result = plan(home, store)
    if is_empty(result):
        return None
    seen = store.settings_get().get(SETTING_KEY)
    if isinstance(seen, dict) and seen.get("hash") == result["hash"]:
        return None
    # The list changed: the older card would list renames that no longer fit, so it makes way for the new one.
    if isinstance(seen, dict) and seen.get("card"):
        old = next((c for c in cards.list() if c.get("id") == seen["card"]), None)
        if old is not None and old.get("status") == "snoozed":
            cards.reopen(seen["card"])
        if old is not None and old.get("status") in {"open", "snoozed"}:
            cards.decide(seen["card"], "dismiss")
    return prepare(home, store, cards)["card"]


def _moved(locations: dict[str, Any], moved: dict[str, str]) -> dict[str, Any] | None:
    """`locations` with every path in or under a renamed folder pointed at its new place; None when nothing moved."""
    updated, changed = dict(locations), False
    for key, value in locations.items():
        if not isinstance(value, str) or not value:
            continue
        # A location saved as ~/… is compared in the form the plan used.
        path = str(Path(value).expanduser())
        for src, dst in moved.items():
            if path == src or path.startswith(src + os.sep):
                updated[key], changed = dst + path[len(src):], True
                break
    return updated if changed else None


def execute(home: str | os.PathLike[str], store: Any, card: dict[str, Any]) -> dict[str, Any]:
    """Run an approved card: only entries that are on the card AND still planned now are renamed, and only the AGENTS.md
    files the card listed are rewritten, unchanged since the plan, for the folders renamed in this run."""
    if card.get("kind") != CARD_KIND:
        raise CommandError("bad_card", "Not a folder migration card")
    home = Path(home).expanduser().resolve()
    fields = card.get("fields") or {}
    card_renames = [item for item in fields.get("renames") or [] if item.get("from") and item.get("to")]
    approved = {(item["from"], item["to"]) for item in card_renames}
    current = plan(home, store)
    done, failed = [], []
    for item in current["renames"]:
        if (item["from"], item["to"]) not in approved:
            continue
        try:
            os.rename(item["from"], item["to"])
            done.append(item)
        except OSError as error:
            failed.append({**item, "error": str(error)})
    # What stands renamed now, this attempt or an earlier one that stopped half way: AGENTS.md and settings follow it.
    landed = [item for item in card_renames if not os.path.lexists(item["from"]) and os.path.isdir(item["to"])]

    rewritten, skipped = [], []
    root = _brain_root(_locations(home, store))
    wanted = _agents_files(home, root, landed)
    for rewrite in fields.get("rewrites") or []:
        file = Path(str(rewrite.get("file") or ""))
        if file not in wanted:
            continue
        try:
            text = file.read_text(encoding="utf-8")
            new = rewrite_text(text, _pairs(file.parent, landed, wanted[file]))
            if new == text:
                continue
            if _sha(text) != rewrite.get("sha"):
                skipped.append({"file": str(file), "reason": "changed_since_plan"})
                continue
            file.write_text(new, encoding="utf-8")
            rewritten.append(str(file))
        except (OSError, UnicodeError) as error:
            failed.append({"from": str(file), "to": str(file), "kind": "rewrite", "error": str(error)})

    moved = {item["from"]: item["to"] for item in landed}
    if moved:
        # The store and settings.json are rewritten each on its own, so one never overwrites the other's brain.
        stored = _store_locations(store)
        new_stored = _moved(stored, moved) if stored else None
        if new_stored is not None:
            store.settings_set({"secondBrain": new_stored}, by="system")
        saved = _file_locations(home)
        new_saved = _moved(saved, moved) if saved else None
        if new_saved is not None:
            _save_settings(home / "Data" / "settings.json", new_saved)
    _reindex(store, [item for item in landed if item["kind"] == "project_slot"], _locations(home, store))
    status = "done" if not failed and not skipped else "partial"
    return {"status": status, "renamed": done, "rewritten": rewritten, "skipped": skipped, "failed": failed, "conflicts": current["conflicts"]}


def _reindex(store: Any, moved: list[dict[str, str]], locations: dict[str, str]) -> None:
    """Drop the index rows under a renamed project folder, then index the project again under the new name (the sync
    only ever inserts, so without this `_raw/…` rows would stay behind and keep their old lock)."""
    if not moved or store is None:
        return
    projects = {row["name"].casefold(): row["id"] for row in store.read({"entity": "project"})}
    stale = []
    for item in moved:
        project_id = projects.get(Path(item["from"]).parent.name.casefold())
        prefix = Path(item["from"]).name + "/"
        if project_id is not None:
            stale.extend(row["id"] for row in store.read({"entity": "project_file"})
                         if row.get("project") == project_id and str(row.get("path") or "").startswith(prefix))
    for row_id in stale:
        store.apply({"entity": "project_file", "op": "delete", "id": row_id}, by="system")
    root = locations.get("projects") or locations.get("root")
    if root:
        sync_second_brain_projects(Path(root).expanduser(), store)
