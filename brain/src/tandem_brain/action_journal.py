"""Durable idempotency journal for external side-effecting actions (P4.02).

Prevents duplicate external actions across app restarts and host reboots:
- `started`   -> action was in flight when a crash happened; refuse blind replay and mark blocked.
- `succeeded` -> action already completed; skip replay and return stored summary.
- `failed`    -> action failed cleanly before completing; safe to retry.
"""

from __future__ import annotations

from datetime import datetime
import json
from pathlib import Path
import threading
from typing import Any


class ActionJournal:
    def __init__(self, root: str | Path):
        self.root = Path(root).expanduser().resolve()
        self.path = self.root / "Data" / "action-journal.json"
        self._lock = threading.Lock()

    def _load(self) -> dict[str, dict[str, Any]]:
        if not self.path.exists():
            return {}
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            return raw if isinstance(raw, dict) else {}
        except (OSError, ValueError):
            return {}

    def _save(self, entries: dict[str, dict[str, Any]]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(entries, indent=2, sort_keys=True), encoding="utf-8")
        tmp.replace(self.path)

    def get(self, key: str) -> dict[str, Any] | None:
        with self._lock:
            entry = self._load().get(key)
            return dict(entry) if isinstance(entry, dict) else None

    def begin(self, key: str, *, tool: str, target: str = "", run_id: str = "") -> dict[str, Any]:
        now = datetime.now().astimezone().isoformat(timespec="seconds")
        with self._lock:
            entries = self._load()
            existing = entries.get(key)
            if isinstance(existing, dict):
                status = existing.get("status")
                if status == "succeeded":
                    return {"decision": "skip", "entry": dict(existing)}
                if status == "started":
                    return {
                        "decision": "blocked",
                        "reason": "External action was in flight during restart; verify before retrying.",
                        "entry": dict(existing),
                    }
            entry = {
                "key": key,
                "tool": tool,
                "target": target,
                "runId": run_id,
                "status": "started",
                "startedAt": now,
                "updatedAt": now,
            }
            entries[key] = entry
            self._save(entries)
            return {"decision": "proceed", "entry": dict(entry)}

    def complete(self, key: str, result: Any = None) -> dict[str, Any]:
        now = datetime.now().astimezone().isoformat(timespec="seconds")
        with self._lock:
            entries = self._load()
            entry = dict(entries.get(key) or {"key": key})
            entry.update(status="succeeded", updatedAt=now, result=str(result)[:300] if result is not None else "ok")
            entries[key] = entry
            self._save(entries)
            return entry

    def fail(self, key: str, error: str) -> dict[str, Any]:
        now = datetime.now().astimezone().isoformat(timespec="seconds")
        with self._lock:
            entries = self._load()
            entry = dict(entries.get(key) or {"key": key})
            entry.update(status="failed", updatedAt=now, error=str(error)[:300])
            entries[key] = entry
            self._save(entries)
            return entry

    def uncertain_for_run(self, run_id: str) -> list[dict[str, Any]]:
        if not run_id:
            return []
        with self._lock:
            return [
                dict(e) for e in self._load().values()
                if isinstance(e, dict) and e.get("runId") == run_id and e.get("status") == "started"
            ]
