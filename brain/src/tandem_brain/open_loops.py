"""M39 · T39.2: Open-Loops Tracker (`Memory/open_loops.md`).

Tracks multi-day/week ongoing commitments (`id`, `title`, `waitingOn`, `dueDate`, `project`,
`threadRef`, `lastChecked`, `status`) in human-readable Markdown so both users and agents can edit/read it.
"""

from __future__ import annotations

from datetime import date, datetime
import json
from pathlib import Path
from typing import Any
import uuid

_HEADER = "# Open Loops\n\nOngoing items Tandem tracks across days and weeks. Managed via `loops.add` / `loops.list` / `loops.resolve`.\n\n"
_JSON_START = "<!-- tandem:open-loops-data\n"
_JSON_END = "\n-->"


def _loops_file(home: str | Path) -> Path:
    return Path(home).expanduser().resolve() / "Memory" / "open_loops.md"


def _load(home: str | Path) -> list[dict[str, Any]]:
    path = _loops_file(home)
    if not path.is_file():
        return []
    raw = path.read_text(encoding="utf-8")
    if _JSON_START not in raw or _JSON_END not in raw:
        return []
    try:
        blob = raw.split(_JSON_START, 1)[1].split(_JSON_END, 1)[0].strip()
        data = json.loads(blob)
        return [x for x in data if isinstance(x, dict)] if isinstance(data, list) else []
    except (ValueError, IndexError):
        return []


def _save(home: str | Path, loops: list[dict[str, Any]]) -> Path:
    path = _loops_file(home)
    path.parent.mkdir(parents=True, exist_ok=True)
    lines = [_HEADER]
    open_items = [l for l in loops if l.get("status", "open") == "open"]
    done_items = [l for l in loops if l.get("status") != "open"]
    lines.append("## Open\n\n")
    if open_items:
        for l in open_items:
            meta = " · ".join(x for x in [
                f"waiting: {l['waitingOn']}" if l.get("waitingOn") else "",
                f"due: {l['dueDate']}" if l.get("dueDate") else "",
                f"project: {l['project']}" if l.get("project") else "",
            ] if x)
            lines.append(f"- [ ] **{l['title']}** (`{l['id']}`)" + (f" — {meta}" if meta else "") + "\n")
    else:
        lines.append("_(no open loops)_\n")
    if done_items:
        lines.append("\n## Resolved\n\n")
        for l in done_items[-20:]:
            lines.append(f"- [x] ~~{l['title']}~~ (`{l['id']}`)\n")
    lines.append(f"\n{_JSON_START}{json.dumps(loops, ensure_ascii=False, indent=2)}{_JSON_END}\n")
    path.write_text("".join(lines), encoding="utf-8")
    return path


def add_loop(
    home: str | Path,
    title: str,
    *,
    waiting_on: str = "",
    due_date: str = "",
    project: str = "",
    thread_ref: str = "",
    now: datetime | None = None,
) -> dict[str, Any]:
    clean_title = str(title or "").strip()
    if not clean_title:
        raise ValueError("title is required")
    moment = now or datetime.now().astimezone()
    loops = _load(home)
    entry = {
        "id": "lp_" + uuid.uuid4().hex[:8],
        "title": clean_title,
        "waitingOn": str(waiting_on or "").strip(),
        "dueDate": str(due_date or "").strip(),
        "project": str(project or "").strip(),
        "threadRef": str(thread_ref or "").strip(),
        "lastChecked": moment.date().isoformat(),
        "createdAt": moment.isoformat(timespec="seconds"),
        "status": "open",
    }
    loops.append(entry)
    _save(home, loops)
    return entry


def list_loops(home: str | Path, *, status: str = "open", stale_days: int | None = None, today: date | None = None) -> list[dict[str, Any]]:
    loops = _load(home)
    ref_day = today or date.today()
    out: list[dict[str, Any]] = []
    for l in loops:
        if status not in ("", "all") and str(l.get("status") or "open") != status:
            continue
        if stale_days is not None:
            try:
                last = date.fromisoformat(str(l.get("lastChecked") or ref_day.isoformat()))
                if (ref_day - last).days < stale_days:
                    continue
            except ValueError:
                continue
        out.append(l)
    return out


def resolve_loop(home: str | Path, loop_id: str, *, now: datetime | None = None) -> dict[str, Any] | None:
    loops = _load(home)
    moment = now or datetime.now().astimezone()
    for l in loops:
        if l.get("id") == loop_id:
            l["status"] = "resolved"
            l["resolvedAt"] = moment.isoformat(timespec="seconds")
            _save(home, loops)
            return l
    return None
