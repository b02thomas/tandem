"""Workspace creation used by the onboarding Bridge command."""

from __future__ import annotations

import base64
import json
import os
import re
import shutil
import unicodedata
from pathlib import Path
from typing import Any

from tandem_brain.errors import CommandError
from tandem_brain.folders import CONFIG, CONTEXT, LEGACY, PROJECT_SLOTS, RESEARCH, SLOT_NAMES, SOURCES, TEMPLATES, config_file, in_read_only
from tandem_brain.store import Store
from tandem_brain.workspace import provider_skills

TEMPLATE_ROOT = Path(__file__).resolve().parents[4] / "templates" / "workspace"


def workspace_commands(
    home: str | Path,
    store: Store,
    *,
    template_root: str | Path = TEMPLATE_ROOT,
) -> dict[str, Any]:
    def finish(args):
        name = args.get("name")
        if not isinstance(name, str) or not name.strip() or len(name.splitlines()) != 1:
            raise CommandError("bad_args", "Enter a name on one line")
        owner = config_file(home, "owner.md")
        owner.parent.mkdir(parents=True, exist_ok=True)
        existing = owner.read_text(encoding="utf-8") if owner.exists() else "# Owner\n"
        match = _OWNER_NAME_RE.search(existing)
        if not (match and _has_alnum(match.group(1))):
            owner.write_text(f"{existing.rstrip()}\n\nName: {name.strip()}\n", encoding="utf-8")
        return {"completed": True}

    return {
        "workspace.create": lambda args: create_workspace(home, store, args, template_root=template_root),
        "workspace.profile": lambda _args: load_profile(home, store),
        "workspace.read_asset": lambda args: read_project_asset(home, store, args),
        "projects.sync": lambda _args: sync_project_folders(home, store),
        "projects.create": lambda args: create_project_folder(home, store, args),
        "workspace.skill_list": lambda _: provider_skills.listing(home),
        "workspace.skill_change": lambda args: provider_skills.change(home, args),
        "onboarding.finish": finish,
    }


_OWNER_NAME_RE = re.compile(r"(?im)^[ \t]*(?:[-*][ \t]*)?(?:\*\*)?name(?:\*\*)?[ \t]*:(?:\*\*)?[ \t]*(.+?)[ \t]*$")


def _has_alnum(text: str) -> bool:
    return any(ch.isalnum() for ch in text)


def _read_json_dict(path: Path) -> dict[str, Any]:
    try:
        parsed = json.loads(path.read_text(encoding="utf-8"))
        return parsed if isinstance(parsed, dict) else {}
    except (OSError, UnicodeError, ValueError):
        return {}


def _display_path(raw: str) -> str:
    text = raw.strip()
    if not text:
        return ""
    if text.startswith("~"):
        return text
    try:
        resolved = Path(text).expanduser().resolve()
        user_home = Path.home().resolve()
        if resolved == user_home:
            return "~"
        if resolved.is_relative_to(user_home):
            return f"~/{resolved.relative_to(user_home).as_posix()}"
        return str(resolved)
    except OSError:
        return text


def _derive_initials(name: str) -> tuple[str, str]:
    parts = [part for part in re.split(r"[\s-]+", name.strip()) if _has_alnum(part)]
    if not parts:
        return "TA", "T"
    letters = [[ch for ch in part if ch.isalnum()] for part in parts]
    first_char = letters[0][0].upper()[:1]
    if len(letters) >= 2:
        return (first_char + letters[-1][0].upper()[:1]), first_char
    second_char = letters[0][1].upper()[:1] if len(letters[0]) >= 2 else ""
    return (first_char + second_char) or "TA", first_char


def _pick_str(sources: tuple[dict[str, Any], ...], key: str) -> str:
    for settings in sources:
        val = settings.get(key)
        if isinstance(val, str) and val.strip():
            return " ".join(val.split())
    return ""


def load_profile(home: str | Path, store: Store | None = None) -> dict[str, Any]:
    """Return the workspace's central owner identity without static sample fallbacks (CONTRACTS §10)."""
    home_path = Path(home).expanduser().resolve()
    store_settings = store.settings_get() if store is not None else {}
    file_settings = _read_json_dict(home_path / "Data" / "settings.json")
    sources = (store_settings, file_settings)

    owner_name = ""
    owner_file = config_file(home_path, "owner.md")
    if owner_file.is_file():
        try:
            for match in _OWNER_NAME_RE.finditer(owner_file.read_text(encoding="utf-8")):
                candidate = " ".join(match.group(1).split())
                if _has_alnum(candidate):
                    owner_name = candidate
                    break
        except (OSError, UnicodeError):
            pass

    if not owner_name:
        direct = _pick_str(sources, "ownerName")
        if _has_alnum(direct):
            owner_name = direct
        else:
            for settings in sources:
                onboarding = settings.get("onboarding")
                if isinstance(onboarding, dict) and isinstance(onboarding.get("name"), str):
                    candidate = " ".join(onboarding["name"].split())
                    if _has_alnum(candidate):
                        owner_name = candidate
                        break

    raw_sb = store_settings.get("secondBrain") or file_settings.get("secondBrain")
    override_sb_root = _pick_str(sources, "secondBrainRoot")
    sb_root = ""
    sb_projects = ""
    if isinstance(raw_sb, str) and raw_sb.strip():
        sb_root = raw_sb.strip()
        sb_projects = sb_root
    elif isinstance(raw_sb, dict):
        if isinstance(raw_sb.get("root"), str) and raw_sb["root"].strip():
            sb_root = raw_sb["root"].strip()
        if isinstance(raw_sb.get("projects"), str) and raw_sb["projects"].strip():
            sb_projects = raw_sb["projects"].strip()
        else:
            sb_projects = sb_root
    if override_sb_root:
        sb_root = override_sb_root
        sb_projects = sb_projects or override_sb_root

    display_root = _display_path(sb_root)
    display_projects = _display_path(sb_projects)

    # Check if the Second Brain folder itself carries an explicit "<Name> OS" title (e.g. "Benedikt OS").
    explicit_ws_title = _pick_str(sources, "workspaceTitle")
    if not explicit_ws_title and sb_root:
        root_path = Path(sb_root).expanduser()
        for candidate in (root_path.name, root_path.parent.name if root_path.name.casefold() in {"projekte", "projects"} else ""):
            if candidate and candidate.endswith(" OS") and _has_alnum(candidate[:-3]):
                explicit_ws_title = candidate
                break

    if owner_name:
        initials, ws_initial = _derive_initials(owner_name)
        first_word = next((w for w in owner_name.split() if _has_alnum(w)), owner_name.split()[0])
        ws_title = explicit_ws_title or f"{first_word} OS"
        if not display_projects:
            display_projects = _display_path(str(home_path / "Projekte"))
    elif explicit_ws_title and explicit_ws_title.endswith(" OS") and _has_alnum(explicit_ws_title[:-3]):
        derived_name = explicit_ws_title[:-3].strip()
        owner_name = derived_name
        initials, ws_initial = _derive_initials(derived_name)
        ws_title = explicit_ws_title
    else:
        owner_name = "Tandem"
        initials, ws_initial = "TA", "T"
        ws_title = explicit_ws_title or "Tandem"

    override_initials = _pick_str(sources, "ownerInitials")
    if override_initials and _has_alnum(override_initials):
        cleaned_init = "".join(ch for ch in override_initials if ch.isalnum()).upper()[:2]
        if cleaned_init:
            initials = cleaned_init
            ws_initial = cleaned_init[0]

    return {
        "name": owner_name,
        "initials": initials,
        "workspaceInitial": ws_initial,
        "workspaceTitle": ws_title,
        "secondBrainRoot": display_root,
        "projectsRoot": display_projects,
        "configured": bool(sb_root),
    }


def create_workspace(
    home: str | Path,
    store: Store,
    args: dict[str, Any],
    *,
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
        root = home_path / "Projekte"
        if root.is_symlink():
            raise CommandError("bad_args", "Select the linked projects folder explicitly")
        copy_missing_templates(Path(template_root).expanduser().resolve(), home_path)
        root.mkdir(parents=True, exist_ok=True)
        for project in projects:
            project_root = root / project
            if not project_root.resolve().is_relative_to(root):
                raise CommandError("bad_args", "Project folder must stay inside the Second Brain")
            project_root.mkdir(parents=True, exist_ok=True)
            present = {item.name.casefold() for item in project_root.iterdir() if item.is_dir()}
            for child in PROJECT_SLOTS:
                # An unmigrated project keeps its legacy folder; the folder migration renames it (§17).
                if not present & {child, LEGACY[child].casefold()}:
                    (project_root / child).mkdir(exist_ok=True)
            rules = project_root / "AGENTS.md"
            if not rules.exists():
                rules.write_text(
                    "# Project workspace\n\n"
                    "Keep source evidence in `sources/` unchanged. Put working notes in `context/`, "
                    "research in `research/`, and follow project-specific instructions.\n",
                    encoding="utf-8",
                )

    locations = _locations(root)
    _save_settings(home_path / "Data" / "settings.json", locations)
    if store.settings_get().get("secondBrain") != locations:
        store.settings_set({"secondBrain": locations}, by="you")
    sync_second_brain_projects(Path(locations["projects"]), store)
    return {"root": str(root), "projects": projects}


_SKIP_PROJECT_DIRS = {*SLOT_NAMES, "skills", "code", ".git", "node_modules"}
_SKIP_WALK_DIRS = {".git", "node_modules", "__pycache__", ".venv"}


def _project_slug(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.strip().lower()).strip("-")
    return slug or "project"


def _project_mono(name: str) -> str:
    words = [w for w in re.split(r"[\s_-]+", name.strip()) if w]
    if len(words) >= 2:
        return (words[0][0] + words[1][0]).upper()
    return name.strip()[:2].upper() or "PR"


_IMAGE_MIME: dict[str, str] = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
}
_MAX_IMAGE_BYTES = 10 * 1024 * 1024  # 10 MB safety cap for base64 preview over bridge


def _fmt_bytes(size: int) -> str:
    if size < 1024:
        return f"{size} B"
    if size < 1024 * 1024:
        return f"{size / 1024:.0f} KB"
    return f"{size / (1024 * 1024):.1f} MB"


def _file_kind(path: Path) -> str:
    if path.name == "SKILL.md":
        return "skill"
    ext = path.suffix.lower()
    if ext == ".pdf":
        return "pdf"
    if ext == ".docx":
        return "docx"
    if ext == ".xlsx":
        return "xlsx"
    if ext == ".pptx":
        return "pptx"
    if ext in _IMAGE_MIME:
        return "img"
    if ext in {".md", ".markdown", ".txt"}:
        return "md"
    return "code"


def _projects_root(home: str | Path, store: Store) -> Path:
    home_path = Path(home).expanduser().resolve()
    store_settings = store.settings_get()
    file_settings = _read_json_dict(home_path / "Data" / "settings.json")
    raw_sb = store_settings.get("secondBrain") or file_settings.get("secondBrain")
    sb_projects = ""
    if isinstance(raw_sb, str) and raw_sb.strip():
        sb_projects = raw_sb.strip()
    elif isinstance(raw_sb, dict):
        for key in ("projects", "root"):
            val = raw_sb.get(key)
            if isinstance(val, str) and val.strip():
                sb_projects = val.strip()
                break
    if not sb_projects:
        override = _pick_str((store_settings, file_settings), "secondBrainRoot")
        if override:
            sb_projects = override
    if sb_projects:
        return Path(sb_projects).expanduser().resolve()
    return (home_path / "Projekte").resolve()


def read_project_asset(home: str | Path, store: Store, args: dict[str, Any]) -> dict[str, Any]:
    """Read an image file inside a project folder as a base64 data URL (scoped to that project directory)."""
    project_id = args.get("project")
    raw_path = args.get("path")
    base_file = args.get("base")
    if not isinstance(project_id, str) or not project_id.strip():
        raise CommandError("bad_args", "Missing project id")
    if not isinstance(raw_path, str) or not raw_path.strip():
        raise CommandError("bad_args", "Missing asset path")
    proj_rows = store.read({"entity": "project", "id": project_id})
    if not proj_rows:
        raise CommandError("not_found", f"Unknown project {project_id!r}")
    root = _projects_root(home, store)
    proj_name = str(proj_rows[0].get("name") or "")
    project_dir = (root / proj_name).resolve()
    if not project_dir.is_relative_to(root) or not project_dir.is_dir():
        raise CommandError("not_found", "Project folder does not exist on disk")

    rel = raw_path.strip().lstrip("/")
    candidates: list[Path] = []
    if isinstance(base_file, str) and base_file.strip():
        base_dir = (project_dir / base_file.strip()).parent
        candidates.append((base_dir / rel).resolve())
    candidates.append((project_dir / rel).resolve())

    target: Path | None = None
    for candidate in candidates:
        if not candidate.is_relative_to(project_dir):
            raise CommandError("forbidden", "Asset path must stay inside the project folder")
        if candidate.is_file():
            target = candidate
            break
    if target is None:
        raise CommandError("not_found", f"Asset not found: {raw_path}")

    mime = _IMAGE_MIME.get(target.suffix.lower())
    if not mime:
        raise CommandError("bad_args", "Only image assets can be previewed")
    size = target.stat().st_size
    if size > _MAX_IMAGE_BYTES:
        raise CommandError("bad_args", f"Image exceeds the {_fmt_bytes(_MAX_IMAGE_BYTES)} preview limit")
    encoded = base64.b64encode(target.read_bytes()).decode("ascii")
    return {
        "mime": mime,
        "dataUrl": f"data:{mime};base64,{encoded}",
        "size": size,
        "sizeLabel": _fmt_bytes(size),
        "name": target.name,
        "path": target.relative_to(project_dir).as_posix(),
    }


def _folder_key(name: str) -> str:
    """Folder names compared as the Mac's file system does: without case, umlauts in one form."""
    return unicodedata.normalize("NFC", name).casefold()


def sync_project_folders(home: str | Path, store: Store) -> dict[str, Any]:
    """Brings the project list in line with the folders on disk (`projects.sync`): a new folder becomes a project, a
    project whose folder is gone is marked `missing`. Nothing is ever deleted; the mark goes when the folder is back.
    A root that cannot be read (drive not mounted, no permission) changes nothing."""
    root = _projects_root(home, store)
    try:
        folders = {_folder_key(p.name): p.name for p in root.iterdir()
                   if p.is_dir() and not p.name.startswith(".") and p.name not in _SKIP_PROJECT_DIRS}
    except OSError:
        return {"ok": False, "added": [], "missing": []}
    rows = store.read({"entity": "project"})
    before = {row["id"] for row in rows}
    if set(folders) - {_folder_key(row.get("folder") or row["name"]) for row in rows}:
        sync_second_brain_projects(root, store)
        rows = store.read({"entity": "project"})
    for row in rows:
        folder = folders.get(_folder_key(row.get("folder") or row["name"]))
        change: dict[str, Any] = {}
        if folder and row.get("folder") != folder:
            change["folder"] = folder
        if bool(row.get("missing")) != (folder is None):
            change["missing"] = folder is None
        if change:
            store.apply({"entity": "project", "op": "update", "id": row["id"], "data": change}, by="system")
    rows = store.read({"entity": "project"})
    return {"ok": True, "added": [r["id"] for r in rows if r["id"] not in before], "missing": [r["id"] for r in rows if r.get("missing")]}


def create_project_folder(home: str | Path, store: Store, args: dict[str, Any]) -> dict[str, str]:
    """`projects.create`: the folder on disk first, then the project from it, so both always match."""
    name = " ".join(str(args.get("name") or "").split())
    if not name or name.startswith(".") or any(c in name for c in "/\\:") or name in _SKIP_PROJECT_DIRS:
        raise CommandError("bad_args", "Enter a project name without / \\ or :")
    folder = _projects_root(home, store) / name
    if folder.exists():
        raise CommandError("already_exists", f"There is already a folder {name}")
    try:
        for slot in ("context", "research", "sources", "skills", "code"):
            (folder / slot).mkdir(parents=True)
        (folder / "AGENTS.md").write_text(f"# {name} · Agent Rules\n\n- Read `context/` first.\n- Keep files in `sources/` unchanged.\n", encoding="utf-8")
    except OSError as error:
        raise CommandError("write_failed", f"Could not create {folder}: {error.strerror or error}") from None
    sync_project_folders(home, store)
    row = next(r for r in store.read({"entity": "project"}) if _folder_key(r.get("folder") or r["name"]) == _folder_key(name))
    keywords = [k.strip() for k in args.get("keywords") or [] if isinstance(k, str) and k.strip()]
    change = {"missing": False, **({"kw": keywords} if keywords else {})}
    store.apply({"entity": "project", "op": "update", "id": row["id"], "data": change}, by="you")
    return {"id": row["id"]}


def sync_second_brain_projects(root: Path, store: Store) -> None:
    """Ensure folders inside the Second Brain root are represented in the store's project tables."""
    if not root.is_dir():
        return
    existing_projects = {row["id"]: row for row in store.read({"entity": "project"})}
    existing_by_name = {_folder_key(row.get("folder") or row["name"]): row["id"] for row in existing_projects.values()}
    existing_file_rows = {row["id"]: row for row in store.read({"entity": "project_file"})}
    existing_files = set(existing_file_rows)

    for entry in sorted(root.iterdir(), key=lambda p: p.name.casefold()):
        if not entry.is_dir() or entry.name.startswith(".") or entry.name in _SKIP_PROJECT_DIRS:
            continue
        project_id = existing_by_name.get(_folder_key(entry.name))
        if project_id is None:
            base = _project_slug(entry.name)
            project_id = base
            suffix = 2
            while project_id in existing_projects:
                project_id = f"{base}-{suffix}"
                suffix += 1
            row = {"id": project_id, "name": entry.name, "mono": _project_mono(entry.name), "kw": [entry.name], "agent": None, "folder": entry.name}
            store.apply({"entity": "project", "op": "insert", "data": row}, by="system")
            existing_projects[project_id] = row
            existing_by_name[_folder_key(entry.name)] = project_id

        for dirpath, dirs, filenames in os.walk(entry):
            dirs[:] = sorted(
                [
                    d for d in dirs
                    if not (d.startswith(".") and d not in SLOT_NAMES)
                    and d not in _SKIP_WALK_DIRS
                ],
                key=str.casefold,
            )
            current_dir = Path(dirpath)
            for d in dirs:
                sub = current_dir / d
                rel = sub.relative_to(entry).as_posix().rstrip("/") + "/"
                file_id = f"{project_id}:{rel}"
                if file_id in existing_files:
                    continue
                store.apply({
                    "entity": "project_file", "op": "insert",
                    "data": {"id": file_id, "project": project_id, "path": rel, "k": "dir", "t": None, "lock": in_read_only(rel)},
                }, by="system")
                existing_files.add(file_id)
            for fname in sorted(filenames, key=str.casefold):
                if fname.startswith("."):
                    continue
                item = current_dir / fname
                rel = item.relative_to(entry).as_posix()
                file_id = f"{project_id}:{rel}"
                kind = _file_kind(item)
                if file_id in existing_files:
                    prev = existing_file_rows.get(file_id)
                    if kind == "img" and prev and prev.get("k") != "img":
                        try:
                            meta = f"Image file on disk: {item.name} ({_fmt_bytes(item.stat().st_size)})"
                        except OSError:
                            meta = f"Image file on disk: {item.name}"
                        store.apply({"entity": "project_file", "op": "update", "id": file_id, "data": {"k": "img", "t": meta}}, by="system")
                    elif kind in {"pdf", "docx", "xlsx", "pptx"} and prev and prev.get("k") != kind:
                        try:
                            meta = f"{kind.upper()} file on disk: {item.name} ({_fmt_bytes(item.stat().st_size)})"
                        except OSError:
                            meta = f"{kind.upper()} file on disk: {item.name}"
                        store.apply({"entity": "project_file", "op": "update", "id": file_id, "data": {"k": kind, "t": meta}}, by="system")
                    continue
                if kind in {"pdf", "docx", "xlsx", "pptx"}:
                    try:
                        text = f"{kind.upper()} file on disk: {item.name} ({_fmt_bytes(item.stat().st_size)})"
                    except OSError:
                        text = f"{kind.upper()} file on disk: {item.name}"
                elif kind == "img":
                    try:
                        text = f"Image file on disk: {item.name} ({_fmt_bytes(item.stat().st_size)})"
                    except OSError:
                        text = f"Image file on disk: {item.name}"
                else:
                    try:
                        text = item.read_text(encoding="utf-8", errors="replace")[:64_000]
                    except OSError:
                        text = ""
                store.apply({
                    "entity": "project_file", "op": "insert",
                    "data": {"id": file_id, "project": project_id, "path": rel, "k": kind, "t": text, "lock": in_read_only(rel)},
                }, by="system")
                existing_files.add(file_id)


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


def _existing_legacy(destination: Path, relative: Path) -> Path:
    """Template files go into a legacy folder the workspace still has (`_config/`, `Agents/_templates/`), so an
    unmigrated workspace never ends up with both names; the folder migration (§17) renames it later."""
    for prefix, name in (((), CONFIG), (("Agents",), TEMPLATES)):
        head = relative.parts[: len(prefix) + 1]
        if head == (*prefix, name) and not destination.joinpath(*head).exists() and destination.joinpath(*prefix, LEGACY[name]).is_dir():
            return Path(*prefix, LEGACY[name], *relative.parts[len(prefix) + 1 :])
    return relative


def copy_missing_templates(source: Path, destination: Path) -> None:
    if not source.is_dir():
        raise CommandError("not_ready", "Workspace templates are unavailable")
    destination.mkdir(parents=True, exist_ok=True)
    for item in source.rglob("*"):
        relative = item.relative_to(source)
        if relative.as_posix() in {f"{CONFIG}/owner.md", f"{LEGACY[CONFIG]}/owner.md"}:
            continue
        target = destination / _existing_legacy(destination, relative)
        if target.is_symlink():
            raise CommandError("bad_workspace", f"Workspace template target is a symbolic link: {target.name}")
        if item.is_dir():
            target.mkdir(parents=True, exist_ok=True)
        elif not target.exists():
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(item, target)


def sync_missing_skills_and_workflows(source: Path, destination: Path) -> dict[str, list[str]]:
    """Non-destructively copy missing template Skills/ and Workflows/ into an existing workspace (Phase 8 M37 · T37.1)."""
    added: dict[str, list[str]] = {"Skills": [], "Workflows": []}
    for folder in ("Skills", "Workflows"):
        src_dir = source / folder
        if not src_dir.is_dir():
            continue
        dst_dir = destination / folder
        dst_dir.mkdir(parents=True, exist_ok=True)
        for item in sorted(src_dir.rglob("*")):
            if item.name == ".gitkeep":
                continue
            rel = item.relative_to(src_dir)
            target = dst_dir / rel
            if target.is_symlink():
                continue
            if item.is_dir():
                target.mkdir(parents=True, exist_ok=True)
            elif not target.exists():
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(item, target)
                added[folder].append(rel.as_posix())
    return added


def _locations(root: Path) -> dict[str, str]:
    children = {item.name.casefold(): item for item in root.iterdir() if item.is_dir()}
    return {
        "root": str(root),
        # The new name wins over the legacy one, as everywhere else (§17).
        "raw": str(children.get(SOURCES) or children.get(LEGACY[SOURCES]) or ""),
        "context": str(children.get(CONTEXT) or children.get(LEGACY[CONTEXT]) or ""),
        "research": str(children.get(RESEARCH) or children.get(LEGACY[RESEARCH]) or ""),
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


APPROVAL_SECTIONS = {
    "mail": ("Mail", "Sending, moving and deleting mail waits for an Approval-Card."),
    "calendar": ("Calendar", "Changing and deleting events waits for an Approval-Card, also in Google and Outlook."),
}


def ensure_approval_tools(home: Path, names: list[str], section: str = "mail") -> list[str]:
    """Add a section's write tools to an existing `config/approvals.md` (or legacy `_config/`) once.

    The marker records that Tandem offered them, so a tool the owner later removes is never added back.
    Returns the names that were added."""
    path = config_file(home, "approvals.md")
    if not path.is_file():
        return []
    text = path.read_text(encoding="utf-8")
    mark = f"<!-- tandem:{section}-tools -->"
    if mark in text:
        return []
    listed = set(re.findall(r"^\s*[-*]\s*`?([A-Za-z][A-Za-z0-9_.-]*)`?\s*$", text, re.M))
    missing = [name for name in names if name not in listed]
    heading, why = APPROVAL_SECTIONS[section]
    added = f"\n\n## {heading}\n\n{mark}\n{why}\n\n" + "".join(f"- `{name}`\n" for name in missing)
    path.write_text(text.rstrip("\n") + added, encoding="utf-8")
    return missing
