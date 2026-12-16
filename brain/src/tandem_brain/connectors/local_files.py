"""Priority 3 local data sources (Phase 2 M14 T14.5):
- Local Second Brain file search & read (enforcing `sources/` and legacy `_raw/` strictly read-only).
- Local Apple Calendar (EventKit via macOS helper)."""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime
import json
import os
from pathlib import Path
import subprocess
from typing import Any

from tandem_brain.calc.calendar import calendar_week
from tandem_brain.errors import CommandError
from tandem_brain.folders import in_read_only
from tandem_brain.store import Store

PRUNED_DIRS = frozenset({".git", "node_modules", ".venv", "__pycache__", "target", "dist"})
TEXT_EXTS = frozenset({".md", ".txt", ".json", ".toml", ".yaml", ".yml", ".csv"})


class LocalFilesConnector:
    """Indexes and searches files inside the user's configured Second Brain scope; `sources/` (and `_raw/`) is read-only."""

    def __init__(self, root: str | Path):
        self.root = Path(root).expanduser().resolve()

    def _safe_resolve(self, rel_path: str) -> Path:
        candidate = (self.root / rel_path).resolve()
        try:
            candidate.relative_to(self.root)
        except ValueError as exc:
            raise CommandError("out_of_scope", f"Path escapes Second Brain root: {rel_path}") from exc
        return candidate

    def search(self, query: str, *, limit: int = 20) -> list[dict[str, Any]]:
        needle = str(query or "").strip().lower()
        if not needle or not self.root.is_dir():
            return []
        hits: list[dict[str, Any]] = []
        for dirpath, dirnames, filenames in os.walk(self.root):
            dirnames[:] = sorted(d for d in dirnames if d not in PRUNED_DIRS and not d.startswith("."))
            for fname in sorted(filenames):
                if len(hits) >= limit:
                    return hits
                path = Path(dirpath) / fname
                rel = str(path.relative_to(self.root))
                if needle in rel.lower():
                    hits.append({"path": rel, "snippet": fname, "read_only": in_read_only(path, self.root)})
                    continue
                if path.suffix.lower() not in TEXT_EXTS:
                    continue
                try:
                    text = path.read_text(encoding="utf-8", errors="ignore")[:32_768]
                except OSError:
                    continue
                idx = text.lower().find(needle)
                if idx >= 0:
                    start = max(0, idx - 60)
                    snippet = text[start : idx + len(needle) + 100].replace("\n", " ").strip()
                    hits.append({"path": rel, "snippet": snippet, "read_only": in_read_only(path, self.root)})
        return hits

    def read(self, rel_path: str, *, max_chars: int = 16_000) -> dict[str, Any]:
        path = self._safe_resolve(rel_path)
        if not path.is_file():
            raise CommandError("not_found", f"File not found: {rel_path}")
        return {
            "path": str(path.relative_to(self.root)),
            "read_only": in_read_only(path, self.root),
            "content": path.read_text(encoding="utf-8", errors="ignore")[:max_chars],
        }

    def write(self, rel_path: str, content: str) -> dict[str, Any]:
        path = self._safe_resolve(rel_path)
        if in_read_only(path, self.root):
            raise CommandError("read_only", f"Cannot write inside sources/ (strictly read-only): {rel_path}")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
        return {"path": str(path.relative_to(self.root)), "bytes": len(content.encode("utf-8"))}


class AppleCalendarConnector:
    """Reads local macOS Apple Calendar events via EventKit (or injectable runner for tests) into Store."""

    def __init__(self, store: Store, runner: Callable[[], list[dict[str, Any]]] | None = None):
        self.store = store
        self.runner = runner or self._default_eventkit_fetch

    @staticmethod
    def _default_eventkit_fetch() -> list[dict[str, Any]]:
        # Uses macOS Calendar via osascript fallback if no EventKit helper binary is active.
        script = (
            'tell application "Calendar" to get summary of every event of first calendar'
        )
        try:
            proc = subprocess.run(["osascript", "-e", script], capture_output=True, text=True, timeout=5, check=False)
            if proc.returncode != 0 or not proc.stdout.strip():
                return []
            return [{"id": f"ev_{i}", "title": title.strip()} for i, title in enumerate(proc.stdout.split(",")) if title.strip()]
        except (OSError, subprocess.SubprocessError):
            return []

    def sync(self) -> list[dict[str, Any]]:
        raw_events = self.runner()
        changes = []
        week = calendar_week(datetime.now().date())
        for i, ev in enumerate(raw_events):
            eid = str(ev.get("id") or f"local_{i}")
            rid = f"apple_calendar:{eid}"
            data = {
                "src": "apple_calendar",
                "wk": int(ev.get("wk") or week),
                "day": int(ev.get("day") or 0),
                "start": float(ev.get("start") or 9.0),
                "dur": float(ev.get("dur") or 60.0),
                "title": str(ev.get("title") or "(Untitled event)"),
                "cat": str(ev.get("cat") or "personal"),
                "att": int(ev.get("att") or 0),
                "hopTo": list(ev.get("hopTo") or []),
                "hopIn": ev.get("hopIn"),
            }
            rows = self.store.read({"entity": "event", "id": rid})
            if rows and all(rows[0].get(k) == v for k, v in data.items()):
                continue
            changes.append(self.store.apply({
                "entity": "event", "op": "update" if rows else "insert", "id": rid, "data": data,
            }, by="agent"))
        return changes
