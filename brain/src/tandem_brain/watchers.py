"""M40 · T40.1: Event-Trigger-Bus & `~/Downloads` Receipt/Document Watcher."""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable, Iterable
from datetime import datetime
from pathlib import Path
import re
from typing import Any

WATCH_EXTS = {".pdf", ".docx", ".xlsx", ".pptx"}
Handler = Callable[[dict[str, Any]], Awaitable[Any] | Any]


class EventTriggerBus:
    """In-process pub/sub bus for ambient events (`pre_meeting`, `invoice_mail`, `download_file`, `subagent_done`)."""

    def __init__(self) -> None:
        self._handlers: dict[str, list[Handler]] = {}

    def on(self, event_name: str, handler: Handler) -> None:
        self._handlers.setdefault(event_name, []).append(handler)

    async def emit(self, event_name: str, payload: dict[str, Any]) -> int:
        handlers = list(self._handlers.get(event_name) or ())
        for fn in handlers:
            res = fn(payload)
            if asyncio.iscoroutine(res):
                await res
        return len(handlers)


def _words(text: str) -> str:
    return f" {re.sub(r'[^a-z0-9äöüß]+', ' ', text.casefold()).strip()} "


def suggest_file_target(filename: str, projects: Iterable[str] = ()) -> dict[str, str]:
    """Propose a clean dated filename and a target folder: invoices, else the user's project named in the filename."""
    low = filename.casefold()
    today = datetime.now().date().isoformat()
    stem = Path(filename).stem
    ext = Path(filename).suffix.lower()
    clean_stem = re.sub(r"[^a-z0-9äöüß-]+", "-", stem.casefold()).strip("-")[:50] or "dokument"
    if any(k in low for k in ("rechnung", "invoice", "beleg", "quittung", "telekom", "hetzner", "vodafone")):
        return {"project": "Finanzen", "subfolder": "sources", "suggestedName": f"{today}-{clean_stem}{ext}", "kind": "invoice"}
    named = [p for p in projects if _words(p).strip() and _words(p) in _words(stem)]
    project = max(named, key=len, default="Inbox")
    return {"project": project, "subfolder": "sources", "suggestedName": f"{today}-{clean_stem}{ext}", "kind": "document"}


class DownloadsWatcher:
    """Detects newly added PDF/DOCX/XLSX/PPTX files in `~/Downloads` and prepares filing suggestions (never moves silently)."""

    def __init__(self, watch_dir: str | Path, *, cards: Any = None, bus: EventTriggerBus | None = None, projects: Iterable[str] = ()):
        self.watch_dir = Path(watch_dir).expanduser()
        self.cards = cards
        self.bus = bus
        self.projects = tuple(projects)
        self._seen: dict[str, float] = {}

    def seed(self) -> int:
        """Record existing files so only *new* files trigger suggestions."""
        if not self.watch_dir.is_dir():
            return 0
        for p in self.watch_dir.iterdir():
            if p.is_file() and p.suffix.lower() in WATCH_EXTS:
                try:
                    self._seen[p.name] = p.stat().st_mtime
                except OSError:
                    continue
        return len(self._seen)

    def scan_new(self) -> list[dict[str, Any]]:
        """Return newly seen document files with suggested target folder & clean filename."""
        if not self.watch_dir.is_dir():
            return []
        found: list[dict[str, Any]] = []
        for p in sorted(self.watch_dir.iterdir(), key=lambda x: x.name.casefold()):
            if not p.is_file() or p.suffix.lower() not in WATCH_EXTS or p.name.startswith("."):
                continue
            try:
                mtime = p.stat().st_mtime
            except OSError:
                continue
            if self._seen.get(p.name) == mtime:
                continue
            self._seen[p.name] = mtime
            suggestion = suggest_file_target(p.name, self.projects)
            item = {"path": str(p), "filename": p.name, **suggestion}
            found.append(item)
            if self.cards is not None and hasattr(self.cards, "prepare"):
                try:
                    self.cards.prepare({
                        "id": f"dl-{re.sub(r'[^a-zA-Z0-9_-]+', '-', p.stem)[:32]}",
                        "kind": "file_invoice" if suggestion["kind"] == "invoice" else "action",
                        "app": "tandem",
                        "title": f"Datei ablegen: {p.name}",
                        "why": f"Erkannt in {self.watch_dir.name}/. Vorschlag: {suggestion['project']}/{suggestion['subfolder']}/{suggestion['suggestedName']}",
                        "cta": "Ablegen",
                        "fields": item,
                    })
                except Exception:
                    pass
        return found
