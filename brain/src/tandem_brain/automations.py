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
from datetime import date, datetime, time as dt_time, timedelta, tzinfo
from pathlib import Path
from typing import Any, Awaitable, Callable
from zoneinfo import ZoneInfo

from tandem_brain.errors import CommandError
from tandem_brain.newsletter import CUSTOM_AUTOMATION_PREFIX, get_config, save_config
from tandem_brain.workspace import load as load_workspace

CATEGORIES = ("mail", "fitness", "health", "finance", "projects", "system")
CODE = "code"  # a run without a model, e.g. a wearable sync
DISMISSED = "automation.dismissed"  # setting: patterns the user dismissed, never suggested again
LAST_RUNS = "automation.last_run_dates"  # setting: automation id -> when its last finished run began
PLANNED_SINCE = "automation.planned_since"  # setting: automation id -> when it was made, switched on or given its time
NO_FOLDER = "No folder"
TIMED = ("schedule", "heartbeat")  # triggers that run by the clock; every other trigger waits for its event
_DAYS = (("mon", "monday"), ("tue", "tuesday"), ("wed", "wednesday"), ("thu", "thursday"), ("fri", "friday"),
         ("sat", "saturday"), ("sun", "sunday"))
_MIN_REPEAT = timedelta(minutes=5)  # the scheduler's own floor for repeating work

StartRun = Callable[..., Awaitable[Any]]
ListModels = Callable[[], Awaitable[list[str]]]


def default_category(trigger: str) -> str:
    """The category a trigger implies: only a message trigger settles one; everything else starts as `system`."""
    return "mail" if trigger == "mail" else "system"


_CLOCK = r"(?:at\s+)?(\d{1,2}):(\d{2})\s*(am|pm)?"
_DAY_NAMES = "|".join(f"{full}|{short}" for short, full in _DAYS)
_WEEKLY = rf"(?:every )?((?:{_DAY_NAMES})s?(?:,(?:{_DAY_NAMES})s?)*) {_CLOCK}"


def next_due(text: str, now: datetime) -> datetime | None:
    """When a schedule text fires next after `now`. The whole text must be one of: `every N min|h`, `HH:MM`,
    `every day|daily HH:MM`, `<weekday> HH:MM` (`Mon`, `Mondays`, `every Monday at 8:00`), or `Mon,Wed HH:MM`. Each clock optionally
    with am/pm. Anything else (`Monthly 07:00`, `Weekdays 07:00`, an event) returns None and is never scheduled,
    instead of being guessed into a daily run."""
    raw = re.sub(r"\s+", " ", (text or "").strip().lower())
    if not raw:
        return None
    every = re.fullmatch(r"(?:every )?(\d+) ?(m|min|mins|minutes|h|hour|hours)", raw)
    if every:
        amount = int(every.group(1))
        step = timedelta(hours=amount) if every.group(2).startswith("h") else timedelta(minutes=amount)
        return now + step if step >= _MIN_REPEAT else None
    if not (re.fullmatch(rf"(?:(?:every day|daily|each day) )?{_CLOCK}", raw) or re.fullmatch(_WEEKLY, raw)):
        return None
    for offset in range(8):
        day = now + timedelta(days=offset)
        due = _today_scheduled_time(raw, day)
        if due is not None and due > now:
            return due
    return None


def _wall_clock(day: date, hour: int, minute: int, tz: tzinfo | None) -> datetime:
    """hour:minute on `day` as local wall-clock time, with the UTC offset valid on that day (not today's)."""
    naive = datetime.combine(day, dt_time(hour, minute))
    if tz is None:
        return naive
    if isinstance(tz, ZoneInfo):
        return naive.replace(tzinfo=tz)
    return naive.astimezone()  # a fixed offset (datetime.now().astimezone()): the system zone decides that day's offset


def _stamp(moment: datetime) -> str:
    return moment.strftime("%a %d %b %H:%M")


def _today_scheduled_time(text: str, now: datetime) -> datetime | None:
    """If `text` is a daily/weekday schedule that should fire on `now.date()`, return today's wall-clock datetime."""
    raw = re.sub(r"\s+", " ", (text or "").strip().lower())
    daily = re.fullmatch(rf"(?:(?:every day|daily|each day) )?{_CLOCK}", raw)
    weekly = None if daily else re.fullmatch(_WEEKLY, raw)
    match = daily or weekly
    if not match:
        return None
    if weekly:
        allowed = {name.rstrip("s") for name in weekly.group(1).split(",")}
        if allowed.isdisjoint(_DAYS[now.weekday()]):
            return None
    hour_text, minute_text, half = match.groups()[-3:]
    hour, minute = int(hour_text), int(minute_text)
    if half:
        if not 1 <= hour <= 12:
            return None
        hour = hour % 12 + (12 if half == "pm" else 0)
    if hour > 23 or minute > 59:
        return None
    return _wall_clock(now.date(), hour, minute, now.tzinfo)


def _by_id(settings: dict[str, Any], key: str) -> dict[str, Any]:
    """A setting that maps automation ids; one that got damaged counts as empty."""
    value = settings.get(key)
    return dict(value) if isinstance(value, dict) else {}


def _moment(value: Any, now: datetime) -> datetime | None:
    try:
        found = datetime.fromisoformat(value)
    except (TypeError, ValueError):
        return None
    return found if found.tzinfo else found.replace(tzinfo=now.tzinfo)


def planned_now(store: Any, automation_id: str, moment: datetime | None = None) -> None:
    """Notes that this automation exists, or has its present time, only since now: an earlier time today was not missed."""
    since = _by_id(store.settings_get(), PLANNED_SINCE)
    since[automation_id] = (moment or datetime.now().astimezone()).isoformat(timespec="seconds")
    store.settings_set({PLANNED_SINCE: since}, by="system")


def is_catchup_due(row: dict[str, Any], now: datetime) -> bool:
    """True when an enabled timed automation missed today's run (e.g. Mac booted late) and has catch-up enabled."""
    if not row.get("on") or row.get("tk") not in TIMED or not row.get("catchUp", True):
        return False
    last = row.get("lastRunDate")
    if last == now.date().isoformat():  # up to v0.2.21 only the day was noted
        return False
    due_today = _today_scheduled_time(str(row.get("tl") or ""), now)
    if due_today is None or due_today > now:
        return False
    ran, planned = _moment(last, now), _moment(row.get("plannedSince"), now)
    return not (ran and ran >= due_today) and not (planned and planned > due_today)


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
        self._armed_sig: dict[str, tuple[Any, ...]] = {}  # signature of the currently armed schedule entry
        self._tasks: set[asyncio.Task] = set()
        self._running: dict[str, asyncio.Task] = {}  # automation id -> its run in flight (one at a time)
        self._waiting: dict[str, tuple[str, dict[str, Any]]] | None = None  # harness run id -> (automation_run id, row)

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

    async def create(self, args: dict[str, Any], *, by: str = "you") -> dict[str, str]:
        name = _text(args, "name")
        trigger = _text(args, "trigger")
        if trigger in TIMED and next_due(str(args.get("detail") or ""), self.now()) is None:
            raise CommandError("bad_schedule", "Use HH:MM, every day HH:MM, <weekday> HH:MM or every N min|h")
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
        self.store.apply({"entity": "automation", "op": "insert", "data": row}, by=by)
        if self._armed_sig.get(row["id"]) != tuple(_signature(row)):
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
        if row["id"].startswith(CUSTOM_AUTOMATION_PREFIX):
            ident = row["id"].removeprefix(CUSTOM_AUTOMATION_PREFIX)
            cfg = get_config(self.store)
            for edition in cfg["customEditions"]:
                if edition["id"] == ident:
                    edition["enabled"] = on
                    save_config(self.store, {"customEditions": cfg["customEditions"]})
                    return {"id": row["id"], "on": on and any(cfg["days"])}
            raise CommandError("not_found", "Newsletter edition no longer exists")
        self.store.apply({"entity": "automation", "op": "update", "id": row["id"], "data": {"on": on}}, by="you")
        if on:
            updated = {**row, "on": True}
            if self._armed_sig.get(row["id"]) != tuple(_signature(updated)):
                self._generation[row["id"]] = self.generation(row["id"]) + 1  # any entry already in the scheduler goes stale
                self.arm(updated)
        else:
            self._generation[row["id"]] = self.generation(row["id"]) + 1
            self._armed_sig.pop(row["id"], None)
        return {"id": row["id"], "on": on}

    async def run_now(self, args: dict[str, Any]) -> dict[str, str]:
        row = self._row(args.get("id"))
        if self.busy(row["id"]):
            raise CommandError("busy", f"{row['n']} is still running")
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

    def agent_tool(self, template: Callable[..., Any]) -> Callable[..., Awaitable[dict[str, str]]]:
        """The `create_automation` tool for agents, with the registry tool's name and signature but this module's
        checks: the same model, folder and schedule rules as the dialog (the box always follows the folder)."""
        async def create_automation(**kwargs: Any) -> dict[str, str]:
            model = kwargs.get("model") or (await self.default_model() if self.default_model else None)
            return await self.create({
                "name": kwargs.get("name"), "trigger": kwargs.get("trigger"), "detail": kwargs.get("detail"),
                "action": kwargs.get("action"), "approval": kwargs.get("approval"), "category": kwargs.get("category"),
                "project": kwargs.get("project"), "model": model,
            }, by="agent")

        for attribute in ("__name__", "__qualname__", "__doc__", "__signature__", "__annotations__", "tandem_reach"):
            if hasattr(template, attribute):
                setattr(create_automation, attribute, getattr(template, attribute))
        return create_automation

    # --- schedule -------------------------------------------------------------------------------------------------

    def generation(self, automation_id: str) -> int:
        return self._generation.get(automation_id, 0)

    def busy(self, automation_id: str) -> bool:
        task = self._running.get(automation_id)
        return task is not None and not task.done()

    def arm(self, row: dict[str, Any]) -> bool:
        """Puts the next run of an enabled, time-triggered automation into the scheduler. Event triggers (mail,
        calendar, health) are not scheduled, even when their text mentions a time."""
        # A row from before Phase 3 has no model: it runs only by hand until one is chosen. The starter rows are such
        # rows, and several of them mirror work the brain already schedules itself (dreaming at night).
        if self.schedule is None or not row.get("on") or not row.get("model") or row.get("tk") not in TIMED:
            self._armed_sig.pop(row["id"], None)
            return False
        due = next_due(row.get("tl") or "", self.now())
        if due is None:
            self._armed_sig.pop(row["id"], None)
            return False
        sig = _signature(row)
        self._armed_sig[row["id"]] = tuple(sig)
        self.schedule(due, {"id": row["id"], "gen": self.generation(row["id"]), "sig": sig, "date": due.date().isoformat()})
        return True

    def arm_all(self) -> int:
        return sum(self.arm(row) for row in self.store.read({"entity": "automation"}))

    def run_catchup(self) -> int:
        """Launch missed scheduled automations for today once (e.g. Mac booted after 07:30). It needs the running loop, so
        it comes through the scheduler (`on_schedule`); a run counts as today's when it ends (`_execute`)."""
        now = self.now()
        started = 0
        settings = self.store.settings_get()
        last_runs, since = _by_id(settings, LAST_RUNS), _by_id(settings, PLANNED_SINCE)
        nl_cfg = settings.get("newsletter.config") if isinstance(settings.get("newsletter.config"), dict) else {}
        br_cfg = settings.get("briefing.config") if isinstance(settings.get("briefing.config"), dict) else {}
        for row in self.store.read({"entity": "automation"}):
            catch_up = row.get("catchUp", True)
            if row["id"] in ("auto-newsletter-morning", "auto-newsletter-evening") or row["id"].startswith(CUSTOM_AUTOMATION_PREFIX):
                catch_up = bool(nl_cfg.get("catchUp", True))
            elif row.get("id") == "auto-morning-brief":
                catch_up = bool(br_cfg.get("catchUp", True))
            effective = {**row, "catchUp": catch_up, "lastRunDate": last_runs.get(row["id"]), "plannedSince": since.get(row["id"])}
            if not is_catchup_due(effective, now):
                continue
            if not row.get("model") or self.busy(row["id"]):
                continue
            self._launch({**row, "_catchUp": True}, catch_up=True)
            started += 1
        return started

    def end_interrupted(self) -> int:
        """Before anything runs: a log row that still says running belongs to a brain that was stopped in the middle."""
        rows = [run for run in self.store.read({"entity": "automation_run"}) if run.get("st") == "running"]
        for run in rows:
            self.store.apply({"entity": "automation_run", "op": "update", "id": run["id"],
                              "data": {"st": "failed", "x": "Interrupted: Tandem was closed during this run"}}, by="system")
        return len(rows)

    def on_store_change(self, event: dict[str, Any]) -> None:
        """Re-plans an automation immediately when edited or deleted via store.apply."""
        if event.get("entity") != "automation" or not event.get("id"):
            return
        aid = str(event["id"])
        rows = self.store.read({"entity": "automation", "id": aid})
        if not rows:
            if aid in self._armed_sig or aid in self._generation:
                self._generation[aid] = self.generation(aid) + 1
                self._armed_sig.pop(aid, None)
            return
        row = rows[0]
        cur = tuple(_signature(row)) if (row.get("on") and row.get("model") and row.get("tk") in TIMED) else None
        if cur == self._armed_sig.get(aid):
            return
        self._generation[aid] = self.generation(aid) + 1
        if cur is not None:
            planned_now(self.store, aid, self.now())
            self.arm(row)
        else:
            self._armed_sig.pop(aid, None)

    async def on_schedule(self, payload: dict[str, Any] | None) -> None:
        """The scheduler route `automation`: runs the automation unless it was switched off or the entry is stale."""
        if not isinstance(payload, dict):
            return
        if payload.get("catchUp"):
            self.run_catchup()
            return
        rows = self.store.read({"entity": "automation", "id": str(payload.get("id") or "")})
        if not rows or not rows[0].get("on") or payload.get("gen") != self.generation(rows[0]["id"]):
            return
        row = rows[0]
        if payload.get("sig") != _signature(row):
            # Edited after this entry was planned (also through store.apply, which plans nothing): drop the old time,
            # plan the new one. A second, still valid entry for the new time is harmless: the busy check skips it.
            self.arm(row)
            return
        if row["id"].startswith(CUSTOM_AUTOMATION_PREFIX):
            self._generation[row["id"]] = self.generation(row["id"]) + 1
            if payload.get("date") != self.now().date().isoformat():
                self.arm(row)
                return
        if self.busy(row["id"]):
            self._log_run(row, "skipped", "The last run was still going, so this one was skipped")
        else:
            self._launch(row)
        self.arm(row)

    async def drain(self) -> None:
        """Waits for every run started so far (tests, shutdown)."""
        while self._tasks:
            await asyncio.gather(*list(self._tasks), return_exceptions=True)

    # --- running --------------------------------------------------------------------------------------------------

    def _log_run(self, row: dict[str, Any], status: str, detail: str) -> str:
        run_id = "ar_" + uuid.uuid4().hex[:12]
        self.store.apply({"entity": "automation_run", "op": "insert", "data": {
            "id": run_id, "t": _stamp(self.now()), "n": row["n"], "st": status, "d": "–", "x": detail,
            "automation": row["id"]}}, by="system")
        return run_id

    def _launch(self, row: dict[str, Any], *, catch_up: bool = False) -> dict[str, str]:
        detail = f"nachgeholt · geplant {row.get('tl') or row.get('tk')}" if catch_up else "started"
        run_id = self._log_run(row, "running", detail)
        task = asyncio.get_running_loop().create_task(self._execute(row, run_id))
        self._tasks.add(task)
        self._running[row["id"]] = task
        task.add_done_callback(self._tasks.discard)
        return {"id": run_id, "status": "running"}

    async def _execute(self, row: dict[str, Any], run_id: str) -> None:
        clock, began = time.monotonic(), self.now()
        harness_run: str | None = None
        try:
            status, detail, harness_run = await self._outcome(row)
        except CommandError as error:
            status, detail = "failed", str(error) or error.code
        except Exception as error:  # a run that breaks is logged, it never takes the brain down
            status, detail = "failed", str(error) or type(error).__name__
        seconds = f"{time.monotonic() - clock:.1f} s"
        data = {"st": status, "d": seconds, "x": detail[:200]}
        if harness_run:
            data["run"] = harness_run
        try:
            self.store.apply({"entity": "automation_run", "op": "update", "id": run_id, "data": data}, by="system")
        except CommandError as error:  # the log row must end, even when its link cannot be stored
            status, detail = "failed", f"{detail} (log: {error})"
            self.store.apply({"entity": "automation_run", "op": "update", "id": run_id,
                              "data": {"st": "failed", "d": seconds, "x": detail[:200]}}, by="system")
        if self.store.read({"entity": "automation", "id": row["id"]}):
            now = self.now()
            self.store.apply({"entity": "automation", "op": "update", "id": row["id"],
                              "data": {"last": _stamp(now)}}, by="system")
            last_runs = _by_id(self.store.settings_get(), LAST_RUNS)
            last_runs[row["id"]] = began.isoformat(timespec="seconds")
            self.store.settings_set({LAST_RUNS: last_runs}, by="system")
        if status == "waiting" and harness_run:
            self._waiting_runs()[harness_run] = (run_id, row)
        if status == "failed":
            self._fail_visibly(row, detail)

    async def _outcome(self, row: dict[str, Any]) -> tuple[str, str, str | None]:
        model = row.get("model")
        if model == CODE:
            action = self.code_actions.get(row["id"])
            if action is None and row["id"].startswith(CUSTOM_AUTOMATION_PREFIX):
                action = self.code_actions.get(CUSTOM_AUTOMATION_PREFIX)
            if action is None:
                return "failed", "No code action is registered for this automation", None
            result = action(row)
            text = await result if inspect.isawaitable(result) else result
            return "ok", str(text or "done"), None
        if model and model not in await self.models():
            return "failed", f"Model {model} is not available; the run did not start (no fallback model)", None
        # No folder means no file access at all: an empty scope, never the agent's own (CONTRACTS §23).
        scope: dict[str, Any] = {"read": [], "write": [], "network": False, "terminal": False}
        if row.get("project"):
            folder = self._folder(row["project"])
            research = folder / "research"
            research.mkdir(exist_ok=True)
            if not research.resolve().is_relative_to(folder.resolve()):
                raise CommandError("scope_denied", f"{folder.name}/research leads outside the project folder")
            scope = {"read": [str(folder)], "write": [str(research)], "network": False, "terminal": False}
        task = f"Automation: {row['n']}\n\nWhen: {row.get('tl') or row.get('tk')}\nDo: {row['act']}"
        run = await self.start_run(row.get("agent") or "main", task, model=model or None, scope=scope)
        status, detail = "ok", "done"
        async for event in run.events():
            kind, data = event.get("kind"), event.get("data") or {}
            if kind == "ask":
                return "waiting", "Waits for approval in Prepared for you", getattr(run, "id", None)
            if kind == "result":
                status, detail = _result(data)
        return status, detail, getattr(run, "id", None)

    def _waiting_runs(self) -> dict[str, tuple[str, dict[str, Any]]]:
        """Runs paused for an approval, by harness run id; rebuilt from the run log after a restart."""
        if self._waiting is None:
            self._waiting = {}
            automations = {row["id"]: row for row in self.store.read({"entity": "automation"})}
            for entry in self.store.read({"entity": "automation_run"}):
                if entry.get("st") == "waiting" and entry.get("run"):
                    # Linked by id, so a rename keeps the link; a deleted automation still gets its log row ended.
                    row = automations.get(entry.get("automation") or "") or {"id": entry.get("automation"), "n": entry.get("n")}
                    self._waiting[entry["run"]] = (entry["id"], row)
        return self._waiting

    def on_run_event(self, event: dict[str, Any]) -> None:
        """The harness event hook: a run that waited for an approval finishes later; its log row follows it."""
        if event.get("kind") != "result" or not event.get("runId"):
            return
        found = self._waiting_runs().pop(str(event["runId"]), None)
        if found is None:
            return
        run_id, row = found
        status, detail = _result(event.get("data") or {})
        self.store.apply({"entity": "automation_run", "op": "update", "id": run_id,
                          "data": {"st": status, "x": detail[:200]}}, by="system")
        if status == "failed":
            self._fail_visibly(row, detail)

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
        if model == CODE and not self.code_actions:
            raise CommandError("model_unavailable", "No code actions are available yet; choose a model")
        if model != CODE and model not in await self.models():
            raise CommandError("model_unavailable", f"Model {model} is not offered by any connected provider")
        return model

    def _folder(self, project_id: str) -> Path:
        rows = self.store.read({"entity": "project", "id": str(project_id)})
        base = self._projects_root()
        name = folder_name(rows[0].get("name")) if rows else None
        folder = base / name if name and base else None
        if folder is None or not folder.is_dir() or not folder.resolve().is_relative_to(base.resolve()):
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


def folder_name(value: Any) -> str | None:
    """A project name usable as ONE folder below the projects root: no separators, no `.`/`..`, not absolute."""
    name = str(value or "").strip()
    if not name or name in (".", "..") or "/" in name or "\\" in name or Path(name).name != name:
        return None
    return name


def _signature(row: dict[str, Any]) -> list[Any]:
    """What a planned entry depends on: an edit to any of these makes the entry stale."""
    return [row.get("tk"), row.get("tl"), row.get("model"), row.get("project"), row.get("agent")]


def _result(data: Any) -> tuple[str, str]:
    if not isinstance(data, dict):
        return "ok", str(data or "done")
    if data.get("error") or data.get("status") in ("failed", "cancelled"):
        return "failed", str(data.get("error") or f"The run was {data.get('status')}")
    return "ok", str(data.get("text") or "done")


def _text(args: dict[str, Any], key: str) -> str:
    value = args.get(key)
    if not isinstance(value, str) or not value.strip():
        raise CommandError("bad_args", f"{key} is required")
    return value.strip()


def _box(folder: Path | None) -> str:
    return f"read: {folder.name}/ · write: {folder.name}/research/" if folder else NO_FOLDER
