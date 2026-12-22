"""Tasks: the entity `task` behind the Tasks page, the agent tools `tasks.*` and the briefing.

The page reads and writes the rows through `store.read` / `store.apply`. What lives here is what needs the brain:
the agent tools' shape, and `tasks.prepare`, which hands a task to the main agent. A task only keeps that run's id;
its progress is the run's own status, so nothing has to be kept in step.
"""

from __future__ import annotations

import secrets
from collections.abc import Awaitable, Callable
from datetime import date, datetime
from typing import Any

from tandem_brain.errors import CommandError
from tandem_brain.store import Store

SendChat = Callable[[dict[str, Any]], Awaitable[dict[str, str]]]
AGENT = "main"


def language(store: Store) -> str:
    """The language the UI shows (ui/core.js J.lang)."""
    return "de" if store.settings_get().get("ui.lang") == "de" else "en"


def now_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def find_project(store: Store, value: str) -> dict[str, Any] | None:
    """A project by id, name or folder name; agents pass any of them."""
    key = value.strip().casefold()
    return next((p for p in store.read({"entity": "project"})
                 if key and key in {p["id"].casefold(), p["name"].casefold(), str(p.get("folder") or "").casefold()}), None)


def add_task(store: Store, title: str, *, by: str = "you", **fields: Any) -> dict[str, Any]:
    """Inserts an open task; empty fields are left out. Returns the stored row."""
    title = " ".join(str(title).split())
    if not title:
        raise CommandError("bad_args", "Task title is required")
    due = fields.get("due")
    if due:
        try:
            fields["due"] = date.fromisoformat(str(due).strip()).isoformat()
        except ValueError:
            raise CommandError("bad_args", "due must be a date as YYYY-MM-DD") from None
    row = {"id": secrets.token_hex(4), "title": title, "status": "open", "created_at": now_iso(),
           **{k: v for k, v in fields.items() if v not in (None, "")}}
    store.apply({"entity": "task", "op": "insert", "data": row}, by=by)
    return row


# --- agent tools (tools/registry.py) ---------------------------------------------------------------------------------

def _public(row: dict[str, Any]) -> dict[str, Any]:
    out = {"id": row["id"], "title": row["title"], "due": row.get("due", ""), "project": row.get("project", ""),
           "notes": row.get("notes", ""), "status": row["status"], "createdAt": row["created_at"]}
    for key, name in (("waiting", "waitingFor"), ("important", "important"), ("done_at", "completedAt")):
        if row.get(key):
            out[name] = row[key]
    return out


def tool_create(store: Store, args: dict[str, Any]) -> dict[str, Any]:
    wanted = str(args.get("project") or "").strip()
    project = find_project(store, wanted) if wanted else None
    row = add_task(store, args["title"], by="agent", due=str(args.get("due") or "").strip(),
                   project=project["id"] if project else None, notes=str(args.get("notes") or "").strip())
    out = _public(row)
    if wanted and project is None:
        out["warning"] = f"There is no project {wanted!r}, so the task has none. workspace.list_projects shows them."
    return out


def tool_list(store: Store, args: dict[str, Any]) -> dict[str, Any]:
    status = str(args.get("status") or "open").strip().lower()
    wanted = str(args.get("project") or "").strip()
    project = find_project(store, wanted) if wanted else None
    rows = [r for r in store.read({"entity": "task"})
            if status in {"", "all", r["status"]} and (not wanted or (project and r.get("project") == project["id"]))]
    return {"count": len(rows), "tasks": [_public(r) for r in rows]}


def tool_complete(store: Store, args: dict[str, Any]) -> dict[str, Any]:
    tid = str(args["task_id"]).strip()
    if not store.read({"entity": "task", "id": tid}):
        raise CommandError("not_found", f"No task {tid}")
    store.apply({"entity": "task", "op": "update", "id": tid, "data": {"status": "done", "done_at": now_iso()}}, by="agent")
    return _public(store.read({"entity": "task", "id": tid})[0])


# --- tasks.prepare ---------------------------------------------------------------------------------------------------

RULES = {
    "de": "Bereite nur vor: Sende, bezahle, buche und lösche nichts. Was nach außen geht, legst du mir als Karte zur Freigabe hin. "
          "Antworte am Ende in wenigen Sätzen, was fertig ist und was ich noch tun muss.",
    "en": "Only prepare: do not send, pay, book or delete anything. Put whatever leaves this Mac in front of me as a card to approve. "
          "End with a few sentences on what is ready and what is left for me to do.",
}


def prepare_text(store: Store, task: dict[str, Any], *, follow_up: bool = False) -> str:
    de = language(store) == "de"
    project = next(iter(store.read({"entity": "project", "id": task["project"]})), None) if task.get("project") else None
    if follow_up:
        head = f"Nachfrage entwerfen: {task['waiting']}. Schreib sie freundlich und kurz." if de else f"Draft a follow-up: {task['waiting']}. Keep it short and friendly."
    else:
        head = f"Vorbereiten: {task['title']}" if de else f"Prepare: {task['title']}"
    facts = [("Aufgabe" if de else "Task", task["title"]), ("Projekt" if de else "Project", project["name"] if project else ""),
             ("Fällig" if de else "Due", task.get("due")), ("Wartet auf" if de else "Waiting for", task.get("waiting")),
             ("Notiz" if de else "Note", task.get("notes")), ("Nachricht (Thread-ID)" if de else "Message (thread id)", task.get("thread"))]
    return "\n".join([head, "", *(f"{k}: {v}" for k, v in facts if v), "", RULES["de" if de else "en"]])


class Tasks:
    def __init__(self, store: Store, send: SendChat):
        self.store, self.send = store, send

    def commands(self) -> dict[str, Any]:
        return {"tasks.prepare": self.prepare}

    async def prepare(self, args: dict[str, Any]) -> dict[str, str]:
        """The main agent works on the task; the task keeps the run's id. A run still going is not started twice."""
        rows = self.store.read({"entity": "task", "id": str(args.get("id") or "")})
        if not rows:
            raise CommandError("not_found", "This task no longer exists")
        task = rows[0]
        run = next(iter(self.store.read({"entity": "run", "id": task["run"]})), None) if task.get("run") else None
        if run and run["status"] in {"queued", "running", "waiting"}:
            return {"id": task["id"], "runId": run["id"]}
        started = await self.send({"agent": AGENT, "text": prepare_text(self.store, task, follow_up=bool(args.get("followUp") and task.get("waiting")))})
        self.store.apply({"entity": "task", "op": "update", "id": task["id"], "data": {"run": started["runId"]}}, by="you")
        return {"id": task["id"], "runId": started["runId"]}
