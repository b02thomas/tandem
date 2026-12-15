"""Long-horizon Goals system under `Memory/goals/<slug>.md` + hourly Heartbeat gate (Phase 2 M16 T16.4)."""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime, timezone
import inspect
from pathlib import Path
import re
from typing import Any

import yaml

from tandem_brain.errors import CommandError

_FM = re.compile(r"\A---\s*\n(.*?)\n---\s*(?:\n|\Z)(.*)\Z", re.DOTALL)


def _slug(text: str) -> str:
    return "-".join(re.findall(r"[a-z0-9]+", str(text).lower())[:6]) or "goal"


def _parse_iso(val: str | None) -> datetime | None:
    if not val or not isinstance(val, str):
        return None
    try:
        dt = datetime.fromisoformat(val.replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


class Goals:
    """Stores one Markdown file per goal in `Memory/goals/` with YAML frontmatter."""

    def __init__(self, root: str | Path):
        self.root = Path(root).expanduser().resolve()
        self.folder = self.root / "Memory" / "goals"
        self.folder.mkdir(parents=True, exist_ok=True)

    def _path(self, slug: str) -> Path:
        clean = re.sub(r"[^a-z0-9_-]", "", slug.lower())
        if not clean:
            raise CommandError("bad_goal", "Goal slug is invalid")
        return self.folder / f"{clean}.md"

    def _read_file(self, path: Path) -> dict[str, Any]:
        raw = path.read_text(encoding="utf-8")
        meta: dict[str, Any] = {}
        body = raw.strip()
        m = _FM.match(raw)
        if m:
            loaded = yaml.safe_load(m.group(1))
            if isinstance(loaded, dict):
                meta = loaded
            body = m.group(2).strip()
        return {
            "id": path.stem,
            "title": str(meta.get("title") or path.stem),
            "status": str(meta.get("status") or "active"),
            "outcome": str(meta.get("outcome") or ""),
            "current_state": str(meta.get("current_state") or ""),
            "next_step": str(meta.get("next_step") or ""),
            "next_check": str(meta.get("next_check") or ""),
            "notes": body,
            "file": str(path.relative_to(self.root)),
        }

    def _write_file(self, path: Path, data: dict[str, Any]) -> None:
        fm = {
            "title": data["title"],
            "status": data["status"],
            "outcome": data["outcome"],
            "current_state": data["current_state"],
            "next_step": data["next_step"],
            "next_check": data["next_check"],
        }
        notes = str(data.get("notes") or "").strip()
        text = "---\n" + yaml.safe_dump(fm, sort_keys=False, allow_unicode=True) + "---\n" + (notes + "\n" if notes else "")
        path.write_text(text, encoding="utf-8")

    def create(
        self,
        *,
        title: str,
        outcome: str,
        next_step: str = "",
        next_check: str = "",
        current_state: str = "started",
        status: str = "active",
        notes: str = "",
    ) -> dict[str, Any]:
        if not str(title or "").strip() or not str(outcome or "").strip():
            raise CommandError("bad_goal", "Goal requires non-empty title and outcome")
        slug = _slug(title)
        path = self._path(slug)
        data = {
            "id": slug,
            "title": title.strip(),
            "status": status.strip() or "active",
            "outcome": outcome.strip(),
            "current_state": current_state.strip(),
            "next_step": next_step.strip(),
            "next_check": next_check.strip(),
            "notes": notes.strip(),
        }
        self._write_file(path, data)
        return self._read_file(path)

    def update(self, goal_id: str, **patch: Any) -> dict[str, Any]:
        path = self._path(goal_id)
        if not path.is_file():
            raise CommandError("not_found", f"Goal {goal_id} not found")
        cur = self._read_file(path)
        for key in ("title", "status", "outcome", "current_state", "next_step", "next_check", "notes"):
            if key in patch and patch[key] is not None:
                cur[key] = str(patch[key]).strip()
        self._write_file(path, cur)
        return self._read_file(path)

    def list(self, *, status: str | None = None) -> list[dict[str, Any]]:
        out = [self._read_file(p) for p in sorted(self.folder.glob("*.md"))]
        if status:
            out = [g for g in out if g["status"] == status]
        return out

    def due(self, now: datetime | None = None) -> list[dict[str, Any]]:
        ref = now or datetime.now(timezone.utc)
        if ref.tzinfo is None:
            ref = ref.replace(tzinfo=timezone.utc)
        due_list: list[dict[str, Any]] = []
        for g in self.list(status="active"):
            check_at = _parse_iso(g.get("next_check"))
            if check_at is not None and check_at <= ref:
                due_list.append(g)
        return due_list


async def run_goal_heartbeat(
    goals: Goals,
    runner: Callable[[list[dict[str, Any]]], Any],
    *,
    now: datetime | None = None,
) -> str:
    """Hourly heartbeat: returns `[quiet]` immediately if no goals are due; otherwise invokes `runner(due_goals)`."""
    due_goals = goals.due(now)
    if not due_goals:
        return "[quiet]"
    res = runner(due_goals)
    if inspect.isawaitable(res):
        res = await res
    return str(res or "[quiet]")
