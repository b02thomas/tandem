"""Folder names of the workspace and the Second Brain (Phase 3 §17).

One place for the names without an underscore, the legacy names they replace and the read-only rule. `sources/` and
any `_raw/` left over stay read-only in any letter case, whether or not the migration ran."""

from __future__ import annotations

import logging
import os
import unicodedata
from pathlib import Path

log = logging.getLogger(__name__)

CONTEXT = "context"
RESEARCH = "research"
SOURCES = "sources"
CONFIG = "config"
TEMPLATES = "templates"

LEGACY = {CONTEXT: "_context", RESEARCH: "_research", SOURCES: "_raw", CONFIG: "_config", TEMPLATES: "_templates"}
PROJECT_SLOTS = (CONTEXT, RESEARCH, SOURCES)
READ_ONLY_NAMES = frozenset({SOURCES, LEGACY[SOURCES]})
SLOT_NAMES = frozenset(PROJECT_SLOTS) | {LEGACY[name] for name in PROJECT_SLOTS}


def _key(name: str) -> str:
    """A name as the macOS disk compares it: letter case and Unicode composition do not matter (`ſources` is
    `sources`, a decomposed `Ü` is `Ü`)."""
    return unicodedata.normalize("NFD", unicodedata.normalize("NFD", name).casefold())


def is_read_only_name(name: str) -> bool:
    return _key(name) in READ_ONLY_NAMES


def below(path: str | os.PathLike[str], base: str | os.PathLike[str]) -> tuple[str, ...] | None:
    """The parts of `path` below `base`, or None when it is not below it, compared as the disk does (see `_key`): a
    resolved path keeps whatever case and composition it was typed in."""
    parts, prefix = Path(path).parts, Path(base).parts
    if len(parts) < len(prefix) or any(_key(a) != _key(b) for a, b in zip(parts, prefix)):
        return None
    return parts[len(prefix):]


def in_read_only(path: str | os.PathLike[str], base: str | os.PathLike[str] | None = None) -> bool:
    """Whether `path` is (or lies in) a `sources/` or `_raw/` folder. With `base`, only the part below it counts, so
    a folder above the Second Brain that happens to be called "Sources" does not lock the whole brain, and a path
    outside `base` (a code repo with a Swift `Sources/`) is not locked by its name at all."""
    parts = Path(path).parts if base is None else below(path, base)
    return parts is not None and any(is_read_only_name(part) for part in parts)


class ReadOnly:
    """Where nothing may be written in a Second Brain (§17), the rule senses/secondbrain.mjs readOnlyDirs states too:
    the sources location wherever it is set, and any sources/ or _raw/ folder below the root or the projects folder."""

    def __init__(self, locations: dict[str, str] | None, home: str | os.PathLike[str] | None = None):
        locations = locations or {}
        home_dir = Path(home) if home is not None else Path.home()

        def value(key: str, checked: bool = True) -> Path | None:
            raw_value = locations.get(key)
            if not isinstance(raw_value, str) or not raw_value.strip():
                return None
            try:
                path = Path(raw_value.strip()).expanduser()
            except RuntimeError:  # ~someone who does not exist
                return None
            if not path.is_absolute() or "\0" in raw_value:
                return None
            # Like senses checkLocation: a location must be a folder inside the home folder, not the home folder itself.
            if checked and (below(path, home_dir) in (None, ())):
                return None
            return path

        root, projects, raw = value("root", checked=False), value("projects"), value("raw")
        self.bases = [base for base in (root, projects) if base is not None]
        if root is not None and projects is not None and below(projects, root) is not None:
            self.bases = [root]
        self.folders = [raw] if raw is not None else []
        if raw is not None and not raw.exists() and _key(raw.name) in {_key(v) for v in LEGACY.values()}:
            # The migration renamed `_raw` and the saved location still names it (senses follows the rename, §17).
            new = {_key(v): k for k, v in LEGACY.items()}[_key(raw.name)]
            self.folders.append(raw.parent / new)

    def __bool__(self) -> bool:
        return bool(self.bases or self.folders)

    def locks(self, path: str | os.PathLike[str]) -> bool:
        return any(below(path, folder) is not None for folder in self.folders) or any(in_read_only(path, base) for base in self.bases)

    def locks_tree(self, path: str | os.PathLike[str], cap: int = 20_000) -> bool:
        """Whether removing the tree at `path` would remove something locked. Links are not followed (a removal does
        not follow them); a folder that cannot be read, or more than `cap` folders, count as locked."""
        top = Path(path)
        if self.locks(top):
            return True
        if not any(below(other, top) is not None for other in self.bases + self.folders) and not any(below(top, base) is not None for base in self.bases):
            return False
        seen = 0
        stack = [top]
        while stack:
            folder = stack.pop()
            try:
                entries = list(os.scandir(folder))
            except FileNotFoundError:
                continue
            except OSError:
                return True
            for entry in entries:
                if not entry.is_dir(follow_symlinks=False):
                    continue
                seen += 1
                child = Path(entry.path)
                if seen > cap or self.locks(child):
                    return True
                stack.append(child)
        return False


def pick(parent: Path, name: str) -> Path:
    """The folder to read: the new name wins, the legacy one is the fallback while the migration has not run."""
    new = parent / name
    old = parent / LEGACY[name]
    if new.is_dir():
        if old.is_dir():
            log.warning("Both %s and %s exist; reading only %s", new, old, new.name)
        return new
    return old if old.is_dir() else new


def config_file(home: str | os.PathLike[str], name: str) -> Path:
    """A file in `<home>/config/`, or in `<home>/_config/` while only the legacy folder exists. Decided per folder,
    not per file, so a new file (owner.md at the end of onboarding) never starts a second config folder."""
    root = Path(home)
    if not (root / CONFIG).is_dir() and (root / LEGACY[CONFIG]).is_dir():
        return root / LEGACY[CONFIG] / name
    return root / CONFIG / name
