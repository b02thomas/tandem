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

FRONTMATTER = re.compile(r"\A---\s*\n(.*?)\n---\s*(?:\n|\Z)(.*)\Z", re.DOTALL)
MAX_FRONTMATTER_BYTES = 8_192
AGENT_KEYS = {"name", "harness", "model", "type", "scope", "sandbox", "tools", "wake", "description", "draft", "color"}
RESERVED_AGENT_DIRS = {"_templates", "runs"}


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
        return str((Path(value).expanduser() if value.startswith("~") else Path(value)).resolve())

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


def create_agent(root: Path, args: dict[str, Any]) -> dict[str, str]:
    """Create a folder agent using the workspace's configured model and no file grants."""
    name, role = args.get("name"), args.get("role")
    if not isinstance(name, str) or not isinstance(role, str) or not role.strip():
        raise CommandError("bad_args", "Enter an agent name and role")
    slug = re.sub(r"[\W_]+", "-", name.casefold()).strip("-")
    if not slug or slug in RESERVED_AGENT_DIRS or len(slug.encode()) > 255:
        raise CommandError("bad_args", "Choose another agent name")
    metadata = {"name": name.strip(), "description": role.strip(), "harness": "deepagents", "type": "organizer"}
    color = args.get("color")
    if isinstance(color, str) and re.fullmatch(r"#[a-fA-F0-9]{6}", color):
        metadata["color"] = color
    header = yaml.safe_dump(metadata, allow_unicode=True)
    if len(header.encode()) > MAX_FRONTMATTER_BYTES:
        raise CommandError("bad_args", "Shorten the agent name or role")
    folder = root / "Agents" / slug
    try:
        folder.mkdir(parents=True)
    except FileExistsError as exc:
        raise CommandError("already_exists", "An agent folder with that name already exists") from exc
    (folder / "AGENT.md").write_text(f"---\n{header}---\n{role.strip()}\n", encoding="utf-8")
    return {"id": slug}


def _agents(root: Path, harnesses: list[dict[str, Any]]) -> list[dict[str, Any]]:
    folder = root / "Agents"
    known_harnesses = {h["id"] for h in harnesses}
    result: list[dict[str, Any]] = []
    if not folder.is_dir():
        return result
    for directory in sorted(folder.iterdir(), key=lambda p: p.name.casefold()):
        if not directory.is_dir() or directory.name in RESERVED_AGENT_DIRS or directory.name.startswith("."):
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

    def __init__(self, root: str | os.PathLike[str], agent: str | dict[str, Any], second_brain: str | os.PathLike[str] | None = None):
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
        self.second_brain = Path(second_brain).expanduser().resolve() if second_brain else Path(locations["root"]) if locations else None
        spec = agent.get("scope") or {}
        self.read_roots = self._roots(spec.get("read", []))
        self.write_roots = self._roots(spec.get("write", []))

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
            if writing and "_raw" in target.parts:
                raise CommandError("read_only", "_raw is read-only")
            if any(target.is_relative_to(allowed) for allowed in roots):
                return target
        action = "write" if writing else "read"
        raise CommandError("scope_denied", f"Agent {action} is outside its declared scope")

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
        roots = self.read_roots + self.write_roots
        for root in roots:
            if not root.is_dir():
                continue
            for file in root.rglob("*"):
                if not file.is_file() or any(part.startswith(".") or part in RESERVED_AGENT_DIRS for part in file.relative_to(root).parts):
                    continue
                if file.suffix.lower() not in {".md", ".txt", ".json", ".toml", ".yaml", ".yml", ".py", ".js"}:
                    continue
                try:
                    if query.casefold() in file.read_text(encoding="utf-8").casefold():
                        results.append(str(file))
                except (OSError, UnicodeError):
                    continue
        return sorted(set(results))


def scope(root: str | os.PathLike[str], agent: str | dict[str, Any], second_brain: str | os.PathLike[str] | None = None) -> Scope:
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
    for extra in (root / "Data" / "settings.json", root / "_config" / "owner.md"):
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
