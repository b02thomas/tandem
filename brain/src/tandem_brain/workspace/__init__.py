"""Folder-backed agents, harnesses and scoped file access (CONTRACTS §5–§8)."""

from __future__ import annotations

import json
import os
import re
import threading
import time
import tomllib
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

import yaml

from tandem_brain.errors import CommandError
from tandem_brain.folders import RESEARCH, ReadOnly, below, pick
from tandem_brain.safety.policy import SECRET_CATEGORIES, is_secret_path

FRONTMATTER = re.compile(r"\A---\s*\n(.*?)\n---\s*(?:\n|\Z)(.*)\Z", re.DOTALL)
MAX_FRONTMATTER_BYTES = 8_192
AGENT_KEYS = {"name", "harness", "model", "type", "scope", "sandbox", "tools", "wake", "description", "draft", "color", "project", "archived", "context"}
RESERVED_AGENT_DIRS = {"templates", "_templates", "runs"}
# Only the folder below Agents/ is the template shelf; a user folder called templates/ elsewhere stays readable.
_SKIPPED_SCOPE_DIRS = {"_templates", "runs"}


@dataclass(frozen=True)
class Snapshot:
    agents: list[dict[str, Any]]
    harnesses: list[dict[str, Any]]
    second_brain: dict[str, str] | None = None

    def as_dict(self) -> dict[str, Any]:
        return {"agents": self.agents, "harnesses": self.harnesses, "second_brain": self.second_brain}


def _second_brain(root: Path) -> dict[str, str] | None:
    """Read the location map written by senses/secondbrain.mjs, without changing user data."""
    settings = root / "Data" / "settings.json"
    try:
        data = json.loads(settings.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    saved = data.get("secondBrain") if isinstance(data, dict) else None
    if isinstance(saved, str):
        saved = {"root": saved}
    if not isinstance(saved, dict) or not isinstance(saved.get("root"), str) or not saved["root"].strip():
        return None
    def expand(value: Any) -> str:
        if not isinstance(value, str) or not value.strip():
            return ""
        value = value.strip()
        try:
            path = Path(value).expanduser() if value.startswith("~") else Path(value)
            # A relative path would resolve against the brain's working folder; senses ignores it too (fullPath).
            return str(path.resolve()) if path.is_absolute() else ""
        except (RuntimeError, ValueError, OSError):
            return ""

    out = {key: expand(value) for key, value in saved.items() if key in {"root", "raw", "context", "research", "projects", "agents"}}
    out["root"] = expand(saved["root"])
    # Keep the location in the same resolved form senses uses, and don't infer folders that were explicitly unset.
    return out if Path(out["root"]).is_dir() else None


def _harnesses(root: Path) -> list[dict[str, Any]]:
    folder = root / "Harnesses"
    result: list[dict[str, Any]] = []
    if not folder.is_dir():
        return result
    for path in sorted(folder.iterdir(), key=lambda p: p.name.casefold()):
        if not path.is_dir() or path.name.startswith("_"):
            continue
        file = path / "HARNESS.toml"
        if not file.is_file():
            continue
        entry: dict[str, Any] = {"id": path.name, "path": str(file)}
        try:
            parsed = tomllib.loads(file.read_text(encoding="utf-8"))
            entry.update(parsed)
            entry["id"] = path.name
        except (OSError, tomllib.TOMLDecodeError) as exc:
            entry["error"] = str(exc)
        result.append(entry)
    return result


def context_path(project: Path, value: Any) -> tuple[str, Path]:
    """A pinned context file (§18, T19.7) as the path relative to the project and the real file it names. Raises
    `outside` when it is not a file inside the project, so the caller can ask for a grant instead."""
    if not isinstance(value, str) or not value.strip() or "\0" in value:
        raise CommandError("bad_args", "Choose a context file")
    target = (project / Path(value.strip()).expanduser()).resolve()
    if not target.is_file():  # first: a folder outside the project must never become a grant card
        raise CommandError("bad_args", "The context file does not exist")
    rest = below(target, project.resolve())
    if not rest:
        raise CommandError("outside", "The context file is outside the project", path=str(target))
    return "/".join(rest), target


def create_agent(
    root: Path, args: dict[str, Any], *, models: list[dict[str, Any]] | None = None,
    installed: tuple[bool, str] | None = None, project_dir: Path | None = None,
) -> dict[str, str]:
    """Create a folder agent. Without `harness` (the Phase 2 dialog) it uses the workspace's configured model and no
    file grants. With `harness` it is an agents v2 create (§18): the caller passes the models senses serves for that
    harness, whether its CLI is installed (and the install command) and the project's folder already resolved."""
    name, role = args.get("name"), args.get("role")
    if not isinstance(name, str) or not isinstance(role, str) or not role.strip():
        raise CommandError("bad_args", "Enter an agent name and role")
    slug = re.sub(r"[\W_]+", "-", name.casefold()).strip("-")
    if not slug or slug in RESERVED_AGENT_DIRS or len(slug.encode()) > 255:
        raise CommandError("bad_args", "Choose another agent name")
    if "harness" in args:
        metadata = _metadata_v2(Path(root), args, name, role, models, installed, project_dir)
    else:
        metadata = {"name": name.strip(), "description": role.strip(), "harness": "deepagents", "type": "organizer"}
        color = args.get("color")
        if isinstance(color, str) and re.fullmatch(r"#[a-fA-F0-9]{6}", color):
            metadata["color"] = color
    # v2 keeps the order §18 shows; the Phase 2 frontmatter stays sorted as before.
    header = yaml.safe_dump(metadata, allow_unicode=True, sort_keys="harness" not in args)
    if len(header.encode()) > MAX_FRONTMATTER_BYTES:
        raise CommandError("bad_args", "Shorten the agent name or role")
    folder = root / "Agents" / slug
    try:
        folder.mkdir(parents=True)
    except FileExistsError as exc:
        raise CommandError("already_exists", "An agent folder with that name already exists") from exc
    (folder / "AGENT.md").write_text(f"---\n{header}---\n{role.strip()}\n", encoding="utf-8")
    return {"id": slug}


_SENSITIVE_FOLDER_PARTS = frozenset({".ssh", ".gnupg", ".aws", ".kube", "Keychains"})
_SENSITIVE_SYSTEM_PREFIXES = ("/System", "/etc", "/private/etc", "/var/root", "/usr", "/bin", "/sbin")


def _validate_external_folder(raw: Any) -> Path:
    if not isinstance(raw, str) or not raw.strip() or "\0" in raw:
        raise CommandError("bad_args", "Enter a valid folder path")
    folder = Path(raw.strip()).expanduser().resolve()
    if not folder.is_dir():
        raise CommandError("bad_args", f"Folder does not exist: {raw}")
    if any(part in _SENSITIVE_FOLDER_PARTS for part in folder.parts):
        raise CommandError("scope_denied", "Cannot grant an agent access to a sensitive credential directory")
    folder_str = str(folder)
    if any(folder_str == p or folder_str.startswith(p + "/") for p in _SENSITIVE_SYSTEM_PREFIXES):
        raise CommandError("scope_denied", "Cannot grant an agent access to a system directory")
    if folder == Path.home().resolve() or folder == Path("/"):
        raise CommandError("scope_denied", "Choose a specific project or code folder, not the entire home or root directory")
    return folder


def git_available() -> bool:
    import shutil
    return bool(shutil.which("git"))


def _git_repo_root(folder: Path) -> Path | None:
    import subprocess
    if not git_available():
        return None
    try:
        proc = subprocess.run(["git", "-C", str(folder), "rev-parse", "--show-toplevel"], capture_output=True, text=True)
    except OSError:
        return None
    if proc.returncode == 0 and proc.stdout.strip():
        return Path(proc.stdout.strip()).resolve()
    return None


def _metadata_v2(
    root: Path, args: dict[str, Any], name: str, role: str, models: list[dict[str, Any]] | None,
    installed: tuple[bool, str] | None, project_dir: Path | None,
) -> dict[str, Any]:
    """The frontmatter §18 names, in its order. Default access (A2): read the project, write only its research/, no
    network, no terminal; without a project/folder no folder rights at all. M25 adds arbitrary folders & Git worktrees."""
    harness_id = args.get("harness")
    harness = next((h for h in _harnesses(root) if h["id"] == harness_id and not h.get("error")), None) if isinstance(harness_id, str) else None
    if harness is None:
        raise CommandError("unknown_harness", f"There is no harness folder {harness_id!r} under Harnesses/")
    ok, install = installed if installed is not None else (True, "")
    if not ok:
        raise CommandError("harness_missing", f"{harness.get('name', harness_id)} is not installed", install=install)
    model = args.get("model")
    if model in (None, ""):
        model = None
        if (harness.get("adapter") or harness["id"]) == "deepagents":
            raise CommandError("bad_args", "A deepagents agent needs a model")
    elif not isinstance(model, str) or not any(item.get("id") == model for item in models or ()):
        usable = ", ".join(str(item.get("id")) for item in models or ()) or "none right now"
        optional = "" if (harness.get("adapter") or harness["id"]) == "deepagents" else ". Leave model out to use its default"
        raise CommandError("model_unavailable", f"{model} is not a model {harness.get('name', harness_id)} can use. Available: {usable}{optional}")
    metadata: dict[str, Any] = {"name": name.strip(), "description": role.strip(), "harness": harness_id}
    if model:
        metadata["model"] = model
    metadata["type"] = "organizer"
    color = args.get("color")
    if isinstance(color, str) and re.fullmatch(r"#[a-fA-F0-9]{6}", color):
        metadata["color"] = color
    read: list[str] = []
    write: list[str] = []
    repo_root: str | None = None
    use_worktree = bool(args.get("worktree"))
    write_mode = str(args.get("write_mode") or "").strip().lower()

    if args.get("project") not in (None, ""):
        if project_dir is None:
            raise CommandError("bad_args", "Choose a project inside the Second Brain")
        project = project_dir.resolve()
        metadata["project"] = args["project"]
        if args.get("context") not in (None, "", []):
            value = args["context"][0] if isinstance(args["context"], list) and len(args["context"]) == 1 else args["context"]
            metadata["context"] = [context_path(project, value)[0]]
        read = [str(project)]
        write = [str(project)] if write_mode == "folder" else [str(pick(project, RESEARCH))]
        if use_worktree:
            git_top = _git_repo_root(project)
            if git_top is not None:
                repo_root = str(git_top)
    elif args.get("folder") not in (None, ""):
        folder = _validate_external_folder(args["folder"])
        if args.get("context") not in (None, "", []):
            value = args["context"][0] if isinstance(args["context"], list) and len(args["context"]) == 1 else args["context"]
            metadata["context"] = [context_path(folder, value)[0]]
        read = [str(folder)]
        write = [str(pick(folder, RESEARCH))] if write_mode == "research_only" else [str(folder)]
        if use_worktree or args.get("repo"):
            if not git_available():
                raise CommandError("git_missing", "Git is not installed on this Mac — turn off Git worktree isolation to work directly in the folder")
            git_top = _git_repo_root(Path(str(args["repo"])).expanduser().resolve() if args.get("repo") else folder)
            if git_top is None:
                raise CommandError("invalid_repo", f"Folder is not a Git repository: {folder}")
            repo_root = str(git_top)
            use_worktree = True

    scope_spec: dict[str, Any] = {
        "read": read,
        "write": write,
        "network": bool(args.get("network", False)),
        "terminal": bool(args.get("terminal", False)),
    }
    if repo_root:
        scope_spec["repo"] = repo_root
        scope_spec["worktree"] = bool(use_worktree)
    metadata["scope"] = scope_spec
    return metadata


def _agents(root: Path, harnesses: list[dict[str, Any]]) -> list[dict[str, Any]]:
    folder = root / "Agents"
    known_harnesses = {h["id"] for h in harnesses}
    result: list[dict[str, Any]] = []
    if not folder.is_dir():
        return result
    for directory in sorted(folder.iterdir(), key=lambda p: p.name.casefold()):
        # An agent someone named "templates" before Phase 3 keeps working; the empty shelf folder is skipped.
        shelf = directory.name in RESERVED_AGENT_DIRS and not (directory.name == "templates" and (directory / "AGENT.md").is_file())
        if not directory.is_dir() or shelf or directory.name.startswith("."):
            continue
        file = directory / "AGENT.md"
        if not file.is_file():
            continue
        entry: dict[str, Any] = {"id": directory.name, "path": str(file), "warnings": []}
        try:
            text = file.read_text(encoding="utf-8")
            match = FRONTMATTER.match(text.removeprefix("\ufeff"))
            if not match:
                raise ValueError("AGENT.md must start with YAML frontmatter delimited by ---")
            if len(match.group(1).encode("utf-8")) > MAX_FRONTMATTER_BYTES:
                raise ValueError(f"frontmatter exceeds {MAX_FRONTMATTER_BYTES} bytes")
            metadata = yaml.safe_load(match.group(1))
            if metadata is None:
                metadata = {}
            if not isinstance(metadata, dict):
                raise ValueError("frontmatter must be a YAML mapping")
            entry.update(metadata)
            entry["id"] = directory.name
            entry["path"] = str(file)
            entry["instructions"] = match.group(2).strip()
            unknown = sorted(str(key) for key in metadata if key not in AGENT_KEYS)
            if unknown:
                entry["warnings"].append(f"Unknown keys: {', '.join(unknown)}")
            if not isinstance(metadata.get("name"), str) or not metadata["name"].strip():
                raise ValueError("missing required name")
            harness = metadata.get("harness")
            if not isinstance(harness, str) or not harness.strip():
                raise ValueError("missing required harness")
            if harness not in known_harnesses:
                raise ValueError(f"unknown harness: {harness}")
            if "scope" in metadata and not isinstance(metadata["scope"], dict):
                raise ValueError("scope must be a mapping")
        except (OSError, UnicodeError, yaml.YAMLError, ValueError) as exc:
            entry["error"] = str(exc)
        result.append(entry)
    return result


def load(root: str | os.PathLike[str]) -> Snapshot:
    """Load a workspace snapshot; malformed agent and harness files stay visible as error entries."""
    root_path = Path(root).expanduser().resolve()
    harnesses = _harnesses(root_path)
    return Snapshot(_agents(root_path, harnesses), harnesses, _second_brain(root_path))


class Scope:
    """Read/write access limited to the folder roots declared by one agent."""

    def __init__(self, root: str | os.PathLike[str], agent: str | dict[str, Any], second_brain: str | os.PathLike[str] | dict[str, Any] | None = None):
        self.root = Path(root).expanduser().resolve()
        if isinstance(agent, str):
            file = self.root / "Agents" / agent / "AGENT.md"
            entries = _agents(self.root, _harnesses(self.root))
            parsed = next((entry for entry in entries if entry["id"] == agent), None)
            if parsed is None or parsed.get("error"):
                raise CommandError("invalid_agent", f"Agent {agent} is missing or invalid")
            agent = parsed
        self.agent = agent
        locations = _second_brain(self.root) or {}
        sb_projects: Path | None = None
        if isinstance(second_brain, dict):
            raw_root = second_brain.get("root")
            raw_projects = second_brain.get("projects")
            self.second_brain = Path(str(raw_root)).expanduser().resolve() if isinstance(raw_root, str) and raw_root.strip() else (Path(locations["root"]) if locations else None)
            if isinstance(raw_projects, str) and raw_projects.strip():
                sb_projects = Path(raw_projects).expanduser().resolve()
            if isinstance(raw_root, str) and raw_root.strip():
                locations = {**locations, **{k: str(Path(v).expanduser().resolve()) for k, v in second_brain.items() if isinstance(v, str) and v.strip()}}
        else:
            self.second_brain = Path(second_brain).expanduser().resolve() if second_brain else Path(locations["root"]) if locations else None
            if locations.get("projects"):
                sb_projects = Path(locations["projects"]).expanduser().resolve()
        # The saved locations belong to this brain only when they name the same root (an explicit other brain gets its
        # root alone); sources/ is locked by the rule senses uses too.
        same = locations and self.second_brain is not None and below(self.second_brain, locations["root"]) == ()
        self.read_only = ReadOnly(locations if same else {"root": str(self.second_brain)} if self.second_brain else None)
        spec = agent.get("scope") or {}
        self.read_roots = self._roots(spec.get("read", []))
        self.write_roots = self._roots(spec.get("write", []))
        # T24.1: when main declares workspace-wide read (`"."`), include both the workspace root and the
        # active Second Brain / projects directory (sources/ stays read-only). Explicitly narrowed read scopes
        # (e.g. `["Projekte/Verein"]`) are strictly honored.
        raw_read = spec.get("read", [])
        raw_read_list = [raw_read] if isinstance(raw_read, str) else (raw_read if isinstance(raw_read, list) else [])
        is_main = agent.get("id") == "main" and agent.get("sandboxed") is not True
        if is_main and "." in raw_read_list:
            for extra in (self.root, self.second_brain, sb_projects):
                if extra is not None and extra.is_dir() and extra not in self.read_roots:
                    self.read_roots.append(extra)
        # §18: confined agents get no network, no terminal and no host-wide read unless AGENT.md says so (A2).
        # Main Tandem defaults to network + terminal + read-only Mac home access (minus secret paths) unless explicitly disabled.
        self.network = (spec.get("network") is not False) if is_main else (spec.get("network") is True)
        self.terminal = (spec.get("terminal") is not False) if is_main else (spec.get("terminal") is True)
        self.machine_read = (
            (spec.get("machine_read") is not False if "." in raw_read_list else spec.get("machine_read") is True)
            if is_main
            else (spec.get("machine_read") is True)
        )
        if self.machine_read:
            user_home = Path.home().resolve()
            if user_home.is_dir() and user_home not in self.read_roots:
                self.read_roots.append(user_home)
        raw_allow = spec.get("allow_secrets") or []
        self.allow_secrets: frozenset[str] = frozenset(
            str(item).strip().lower()
            for item in (raw_allow if isinstance(raw_allow, list) else [])
            if str(item).strip().lower() in SECRET_CATEGORIES
        )
        # Where relative paths of the scoped file tools start: the project the agent reads.
        self.base = (self.read_roots or self.write_roots or [None])[0]
        context = agent.get("context") or []
        context = [context] if isinstance(context, str) else context if isinstance(context, list) else []
        self.context = [(self.base / item).resolve() for item in context if isinstance(item, str) and self.base is not None]

    def _roots(self, values: Any) -> list[Path]:
        if isinstance(values, str):
            values = [values]
        if not isinstance(values, list) or not all(isinstance(item, str) for item in values):
            raise CommandError("invalid_scope", "scope paths must be a list of strings")
        roots: list[Path] = []
        for item in values:
            path = Path(item).expanduser()
            if path.is_absolute():
                candidates = [path.resolve()]
            else:
                bases = [self.second_brain, self.root]
                candidates = [
                    (base / path).resolve()
                    for base in bases
                    if base is not None and (base / path).resolve().is_relative_to(base.resolve())
                ]
                if not candidates:
                    raise CommandError("invalid_scope", f"Scope path resolves outside its workspace: {item}")
                existing = [candidate for candidate in candidates if candidate.exists()]
                if existing:
                    candidates = existing[:1]
            roots.extend(candidate for candidate in candidates if candidate not in roots)
        return roots

    def _resolve(self, value: str | os.PathLike[str], roots: list[Path], *, writing: bool = False) -> Path:
        requested = Path(value).expanduser()
        bases = [requested] if requested.is_absolute() else [base / requested for base in (self.second_brain, self.root) if base is not None]
        for candidate in bases:
            target = candidate.resolve()
            if is_secret_path(target, allow_secrets=self.allow_secrets):
                raise CommandError("scope_denied", "Secret path is protected")
            # Only folder names below the Second Brain count, in any letter case: a parent called "Sources" locks
            # nothing, and neither does a Sources/ in a folder outside it (a code repo in the agent's write scope).
            if writing and self.read_only.locks(target) and "sources" not in self.allow_secrets:
                raise CommandError("read_only", "sources/ is read-only")
            if writing and self._pinned(target):
                raise CommandError("read_only", "The agent's context file is read-only")
            if any(target.is_relative_to(allowed) for allowed in roots):
                return target
        action = "write" if writing else "read"
        raise CommandError("scope_denied", f"Agent {action} is outside its declared scope")

    def _pinned(self, target: Path) -> bool:
        """A pinned context file is read-only (T19.7), unless it is the agent's own draft in research/."""
        if not any(below(target, item) == () for item in self.context):
            return False
        return self.base is None or below(target, pick(self.base, RESEARCH)) is None

    def read(self, path: str | os.PathLike[str]) -> str:
        target = self._resolve(path, self.read_roots + self.write_roots)
        try:
            return target.read_text(encoding="utf-8")
        except OSError as exc:
            raise CommandError("read_failed", str(exc)) from exc

    def write(self, path: str | os.PathLike[str], content: str) -> Path:
        target = self._resolve(path, self.write_roots, writing=True)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
        return target

    def list(self, path: str | os.PathLike[str] = ".") -> list[str]:
        target = self._resolve(path, self.read_roots + self.write_roots)
        try:
            return sorted(item.name for item in target.iterdir())
        except OSError as exc:
            raise CommandError("list_failed", str(exc)) from exc

    def search(self, query: str) -> list[str]:
        results: list[str] = []
        user_home = Path.home().resolve()
        roots = [r for r in (self.read_roots + self.write_roots) if r != user_home]
        for root in roots:
            if not root.is_dir():
                continue
            for file in root.rglob("*"):
                parts = file.relative_to(root).parts
                shelf = any(part == "templates" and (parts[i - 1] if i else root.name) == "Agents" for i, part in enumerate(parts))
                if not file.is_file() or shelf or any(part.startswith(".") or part in _SKIPPED_SCOPE_DIRS for part in parts):
                    continue
                if file.suffix.lower() not in {".md", ".txt", ".json", ".toml", ".yaml", ".yml", ".py", ".js"}:
                    continue
                try:
                    if query.casefold() in file.read_text(encoding="utf-8").casefold():
                        results.append(str(file))
                except (OSError, UnicodeError):
                    continue
        return sorted(set(results))


def scope(root: str | os.PathLike[str], agent: str | dict[str, Any], second_brain: str | os.PathLike[str] | dict[str, Any] | None = None) -> Scope:
    """Construct an agent's file scope."""
    return Scope(root, agent, second_brain)


def _signature(root: Path) -> tuple[tuple[str, int, int], ...]:
    files: list[tuple[str, int, int]] = []
    for folder, excluded, filename in (
        (root / "Agents", RESERVED_AGENT_DIRS, "AGENT.md"),
        (root / "Harnesses", set(), "HARNESS.toml"),
    ):
        try:
            candidates = (item / filename for item in folder.iterdir() if item.is_dir() and item.name not in excluded)
            for path in candidates:
                try:
                    stat = path.stat()
                    files.append((str(path), stat.st_mtime_ns, stat.st_size))
                except OSError:
                    pass
        except OSError:
            continue
    for extra in (root / "Data" / "settings.json", root / "config" / "owner.md", root / "_config" / "owner.md"):
        try:
            stat = extra.stat()
            files.append((str(extra), stat.st_mtime_ns, stat.st_size))
        except OSError:
            pass
    return tuple(sorted(files))


class Watcher:
    def __init__(self, root: Path, callback: Callable[[Snapshot], None], debounce: float = 0.3):
        self.root, self.callback, self.debounce = root, callback, debounce
        self._signature = _signature(root)
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, name="workspace-watch", daemon=True)
        self._thread.start()

    def _run(self) -> None:
        previous = self._signature
        changed_at: float | None = None
        while not self._stop.wait(0.1):
            current = _signature(self.root)
            if current != previous:
                previous = current
                changed_at = time.monotonic()
            if changed_at is not None and time.monotonic() - changed_at >= self.debounce:
                try:
                    self.callback(load(self.root))
                finally:
                    changed_at = None

    def stop(self) -> None:
        self._stop.set()
        self._thread.join(timeout=1)

    close = stop


def watch(root: str | os.PathLike[str], cb: Callable[[Snapshot], None]) -> Watcher:
    """Watch a workspace and call cb once after its files settle for 300 ms."""
    return Watcher(Path(root).expanduser().resolve(), cb)
