"""Automations v2 (Phase 3 M18, CONTRACTS §23).

An automation is a row in `automation`. Its folder (`project`) is the run's sandbox: the run reads the project and writes
only to `<project>/research/`; `sources/` stays read-only through the shared rule in `folders.py`. Its `model` is used
exactly: a model that is no longer offered fails the run visibly instead of falling back to another one. Runs start
from "Run" (`automation.run_now`) or from the scheduler route `automation`, and every run leaves an `automation_run` row.
"""

from __future__ import annotations

import asyncio
import inspect
import re
import time
import uuid
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Awaitable, Callable

from tandem_brain.errors import CommandError
from tandem_brain.workspace import load as load_workspace

CATEGORIES = ("mail", "fitness", "health", "finance", "projects", "system")
CODE = "code"  # a run without a model, e.g. a wearable sync
DISMISSED = "automation.dismissed"  # setting: patterns the user dismissed, never suggested again
NO_FOLDER = "No folder"
_DAYS = (("mon", "monday"), ("tue", "tuesday"), ("wed", "wednesday"), ("thu", "thursday"), ("fri", "friday"),
         ("sat", "saturday"), ("sun", "sunday"))
_MIN_REPEAT = timedelta(minutes=5)  # the scheduler's own floor for repeating work

StartRun = Callable[..., Awaitable[Any]]
ListModels = Callable[[], Awaitable[list[str]]]


def default_category(trigger: str) -> str:
    """The category a trigger implies: only a message trigger settles one; everything else starts as `system`."""
    return "mail" if trigger == "mail" else "system"


def next_due(text: str, now: datetime) -> datetime | None:
    """When a trigger text like `07:30`, `Mon 08:00`, `Every day 07:00` or `Every 30 min` fires next after `now`.
    Event triggers (`New mail matches …`, `Readiness < 70%`) have no time and return None."""
    raw = (text or "").strip().lower()
    if not raw:
        return None
    every = re.fullmatch(r"(?:every\s+)?(\d+)\s*(m|min|mins|minutes|h|hour|hours)", raw)
    if every:
        amount = int(every.group(1))
        step = timedelta(hours=amount) if every.group(2).startswith("h") else timedelta(minutes=amount)
        return now + step if step >= _MIN_REPEAT else None
    clock = re.search(r"\b(\d{1,2}):(\d{2})\b", raw)
    if not clock:
        return None
    hour, minute = int(clock.group(1)), int(clock.group(2))
    if hour > 23 or minute > 59:
        return None
    day = next((i for i, (short, full) in enumerate(_DAYS) if re.search(rf"\b(?:{short}|{full})\b", raw)), None)
    due = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
    if day is None:
        return due if due > now else due + timedelta(days=1)
    due += timedelta(days=(day - now.weekday()) % 7)
    return due if due > now else due + timedelta(days=7)


def _stamp(moment: datetime) -> str:
    return moment.strftime("%a %d %b %H:%M")


def _pattern(row: dict[str, Any]) -> str:
    return "|".join(str(row.get(key) or "").strip().casefold() for key in ("title", "tk", "act"))


class Automations:
    def __init__(self, home: str | Path, store: Any, *, start_run: StartRun, models: ListModels,
                 publish: Callable[[str, dict[str, Any]], Any] | None = None,
                 now: Callable[[], datetime] | None = None,
                 default_model: Callable[[], Awaitable[str | None]] | None = None,
                 code_actions: dict[str, Callable[[dict[str, Any]], Awaitable[str] | str]] | None = None):
        self.home = Path(home)
        self.store = store
        self.start_run = start_run
        self.models = models
        self.publish = publish
        self.now = now or (lambda: datetime.now().astimezone())
        self.default_model = default_model
        self.code_actions = dict(code_actions or {})
        self.schedule: Callable[[datetime, dict[str, Any]], Any] | None = None  # set once the scheduler exists
        self._generation: dict[str, int] = {}
        self._tasks: set[asyncio.Task] = set()

    # --- commands -------------------------------------------------------------------------------------------------

    def commands(self) -> dict[str, Any]:
        return {
            "automation.create": self.create,
            "automation.list": lambda args: {"automations": self.list(args or {})},
            "automation.toggle": self.toggle,
            "automation.run_now": self.run_now,
            "automation_suggestion.accept": self.accept,
            "automation_suggestion.dismiss": self.dismiss,
        }

    async def create(self, args: dict[str, Any]) -> dict[str, str]:
        name = _text(args, "name")
        trigger = _text(args, "trigger")
        action = _text(args, "action")
        approval = _text(args, "approval")
        category = args.get("category") or default_category(trigger)
        if category not in CATEGORIES:
            raise CommandError("bad_args", f"category must be one of {', '.join(CATEGORIES)}")
        project = args.get("project") or None
        folder = self._folder(project) if project else None
        model = await self._checked_model(args.get("model"))
        row = {
            "id": "auto_" + uuid.uuid4().hex[:12], "n": name, "tk": trigger, "tl": str(args.get("detail") or ""),
            "act": action, "ap": approval, "box": _box(folder), "last": "Never", "on": True,
            "category": category, "project": project, "model": model,
        }
        if args.get("agent"):
            row["agent"] = str(args["agent"])
        self.store.apply({"entity": "automation", "op": "insert", "data": row}, by="you")
        self.arm(row)
        return {"id": row["id"]}

    def list(self, args: dict[str, Any]) -> list[dict[str, Any]]:
        rows = self.store.read({"entity": "automation"})
        if args.get("category"):
            rows = [r for r in rows if r.get("category") == args["category"]]
        if "project" in args and args["project"] is not None:
            rows = [r for r in rows if (r.get("project") or "") == args["project"]]
        if args.get("q"):
            needle = str(args["q"]).casefold()
            rows = [r for r in rows if any(needle in str(r.get(k) or "").casefold() for k in ("n", "tl", "act"))]
        return rows

    def toggle(self, args: dict[str, Any]) -> dict[str, Any]:
        row = self._row(args.get("id"))
        on = bool(args.get("on"))
        self.store.apply({"entity": "automation", "op": "update", "id": row["id"], "data": {"on": on}}, by="you")
        self._generation[row["id"]] = self.generation(row["id"]) + 1  # any entry already in the scheduler goes stale
        if on:
            self.arm({**row, "on": True})
        return {"id": row["id"], "on": on}

    async def run_now(self, args: dict[str, Any]) -> dict[str, str]:
        row = self._row(args.get("id"))
        return self._launch(row)

    async def accept(self, args: dict[str, Any]) -> dict[str, str]:
        suggestion = self._suggestion(args.get("id"))
        project = args["project"] if "project" in args else suggestion.get("project")
        # Accept offers a folder, not a model: the default model of this moment is stored, so every later run uses
        # exactly that one (or fails visibly once it is gone).
        model = args.get("model") or (await self.default_model() if self.default_model else None)
        made = await self.create({
            "name": suggestion["title"], "trigger": suggestion["tk"], "detail": suggestion["tl"],
            "action": suggestion["act"], "approval": args.get("approval") or "Always ask",
            "category": suggestion.get("category") or default_category(suggestion["tk"]),
            "project": project, "model": model,
        })
        self.store.apply({"entity": "automation_suggestion", "op": "delete", "id": suggestion["id"]}, by="you")
        return made

    def dismiss(self, args: dict[str, Any]) -> dict[str, str]:
        suggestion = self._suggestion(args.get("id"))
        dismissed = list(self.store.settings_get().get(DISMISSED) or [])
        pattern = _pattern(suggestion)
        if pattern not in dismissed:
            self.store.settings_set({DISMISSED: [*dismissed, pattern]}, by="you")
        self.store.apply({"entity": "automation_suggestion", "op": "delete", "id": suggestion["id"]}, by="you")
        return {"id": suggestion["id"]}

    def is_dismissed(self, suggestion: dict[str, Any]) -> bool:
        """For the producer of suggestions: a pattern the user dismissed once is not proposed again."""
        return _pattern(suggestion) in (self.store.settings_get().get(DISMISSED) or [])

    # --- schedule -------------------------------------------------------------------------------------------------

    def generation(self, automation_id: str) -> int:
        return self._generation.get(automation_id, 0)

    def arm(self, row: dict[str, Any]) -> bool:
        """Puts the next run of an enabled, time-triggered automation into the scheduler; event triggers are not."""
        # A row from before Phase 3 has no model: it runs only by hand until one is chosen. The starter rows are such
        # rows, and several of them mirror work the brain already schedules itself (dreaming at night).
        if self.schedule is None or not row.get("on") or not row.get("model"):
            return False
        due = next_due(row.get("tl") or "", self.now()) or next_due(row.get("tk") or "", self.now())
        if due is None:
            return False
        self.schedule(due, {"id": row["id"], "gen": self.generation(row["id"])})
        return True

    def arm_all(self) -> int:
        return sum(self.arm(row) for row in self.store.read({"entity": "automation"}))

    async def on_schedule(self, payload: dict[str, Any] | None) -> None:
        """The scheduler route `automation`: runs the automation unless it was switched off or the entry is stale."""
        if not isinstance(payload, dict):
            return
        rows = self.store.read({"entity": "automation", "id": str(payload.get("id") or "")})
        if not rows or not rows[0].get("on") or payload.get("gen") != self.generation(rows[0]["id"]):
            return
        self._launch(rows[0])
        self.arm(rows[0])

    async def drain(self) -> None:
        """Waits for every run started so far (tests, shutdown)."""
        while self._tasks:
            await asyncio.gather(*list(self._tasks), return_exceptions=True)

    # --- running --------------------------------------------------------------------------------------------------

    def _launch(self, row: dict[str, Any]) -> dict[str, str]:
        run_id = "ar_" + uuid.uuid4().hex[:12]
        started = self.now()
        self.store.apply({"entity": "automation_run", "op": "insert", "data": {
            "id": run_id, "t": _stamp(started), "n": row["n"], "st": "running", "d": "–", "x": "started"}}, by="system")
        task = asyncio.get_running_loop().create_task(self._execute(row, run_id))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        return {"id": run_id, "status": "running"}

    async def _execute(self, row: dict[str, Any], run_id: str) -> None:
        clock = time.monotonic()
        try:
            status, detail = await self._outcome(row)
        except CommandError as error:
            status, detail = "failed", error.message
        except Exception as error:  # a run that breaks is logged, it never takes the brain down
            status, detail = "failed", str(error) or type(error).__name__
        seconds = f"{time.monotonic() - clock:.1f} s"
        self.store.apply({"entity": "automation_run", "op": "update", "id": run_id,
                          "data": {"st": status, "d": seconds, "x": detail[:200]}}, by="system")
        self.store.apply({"entity": "automation", "op": "update", "id": row["id"],
                          "data": {"last": _stamp(self.now())}}, by="system")
        if status == "failed":
            self._fail_visibly(row, detail)

    async def _outcome(self, row: dict[str, Any]) -> tuple[str, str]:
        model = row.get("model")
        if model == CODE:
            action = self.code_actions.get(row["id"])
            if action is None:
                return "failed", "No code action is registered for this automation"
            result = action(row)
            text = await result if inspect.isawaitable(result) else result
            return "ok", str(text or "done")
        if model and model not in await self.models():
            return "failed", f"Model {model} is not available; the run did not start (no fallback model)"
        scope = None
        if row.get("project"):
            folder = self._folder(row["project"])
            (folder / "research").mkdir(exist_ok=True)
            scope = {"read": [str(folder)], "write": [str(folder / "research")], "network": False, "terminal": False}
        task = f"Automation: {row['n']}\n\nWhen: {row.get('tl') or row.get('tk')}\nDo: {row['act']}"
        run = await self.start_run(row.get("agent") or "main", task, model=model or None, scope=scope)
        status, detail = "ok", "done"
        async for event in run.events():
            kind, data = event.get("kind"), event.get("data") or {}
            if kind == "ask":
                return "waiting", "Waits for approval in Prepared for you"
            if kind == "result":
                text = data.get("text") if isinstance(data, dict) else str(data)
                error = data.get("error") if isinstance(data, dict) else None
                status, detail = ("failed", str(error)) if error else ("ok", str(text or "done"))
        return status, detail

    def _fail_visibly(self, row: dict[str, Any], detail: str) -> None:
        moment = self.now()
        self.store.apply({"entity": "notification", "op": "insert", "data": {
            "id": "ntf_" + uuid.uuid4().hex[:12], "kind": "automation_failed", "title": f"{row['n']} did not run",
            "body": detail[:200], "time": moment.strftime("%H:%M"), "go": "automations", "read": False}}, by="system")
        if self.publish:
            self.publish("notify", {"kind": "warn", "title": f"{row['n']} did not run", "body": detail[:200]})

    # --- lookups --------------------------------------------------------------------------------------------------

    async def _checked_model(self, value: Any) -> str:
        model = str(value or "").strip()
        if not model:
            raise CommandError("bad_args", "An automation needs a model (provider:model) or code")
        if model != CODE and model not in await self.models():
            raise CommandError("model_unavailable", f"Model {model} is not offered by any connected provider")
        return model

    def _folder(self, project_id: str) -> Path:
        rows = self.store.read({"entity": "project", "id": str(project_id)})
        base = self._projects_root()
        folder = base / rows[0]["name"] if rows and base else None
        if folder is None or not folder.is_dir():
            raise CommandError("unknown_project", f"No project folder for {project_id}")
        return folder

    def _projects_root(self) -> Path | None:
        brain = self.store.settings_get().get("secondBrain") or load_workspace(self.home).second_brain or {}
        value = (brain.get("projects") or brain.get("root")) if isinstance(brain, dict) else None
        return Path(value).expanduser() if isinstance(value, str) and value.strip() else None

    def _row(self, automation_id: Any) -> dict[str, Any]:
        rows = self.store.read({"entity": "automation", "id": str(automation_id or "")})
        if not rows:
            raise CommandError("not_found", f"No automation {automation_id}")
        return rows[0]

    def _suggestion(self, suggestion_id: Any) -> dict[str, Any]:
        rows = self.store.read({"entity": "automation_suggestion", "id": str(suggestion_id or "")})
        if not rows:
            raise CommandError("not_found", f"No suggestion {suggestion_id}")
        return rows[0]


def _text(args: dict[str, Any], key: str) -> str:
    value = args.get(key)
    if not isinstance(value, str) or not value.strip():
        raise CommandError("bad_args", f"{key} is required")
    return value.strip()


def _box(folder: Path | None) -> str:
    return f"read: {folder.name}/ · write: {folder.name}/research/" if folder else NO_FOLDER
