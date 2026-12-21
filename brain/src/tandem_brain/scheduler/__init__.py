"""Injected-clock schedules for jobs, heartbeats, cards and background dreaming."""

from __future__ import annotations

import asyncio
import calendar
import inspect
import json
import re
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Callable

from tandem_brain.errors import CommandError


@dataclass
class _Task:
    id: str
    due: datetime
    route: str
    interval: timedelta | None = None
    payload: dict[str, Any] | None = None


class LoopClock:
    """Production clock: callbacks and their async work stay on the bound app loop."""

    def __init__(self):
        self.loop: asyncio.AbstractEventLoop | None = None

    def bind(self, loop: asyncio.AbstractEventLoop | None = None) -> None:
        self.loop = loop or asyncio.get_running_loop()

    def now(self) -> datetime:
        return datetime.now().astimezone()

    def call_later(self, delay: float, callback: Callable[[], Any]) -> Any:
        if self.loop is None:
            raise RuntimeError("LoopClock.bind() must run before Scheduler.start()")
        return self.loop.call_later(delay, lambda: self.loop.create_task(callback()))


class Scheduler:
    def __init__(
        self,
        root: str | Path,
        clock: Any,
        cards: Any = None,
        routes: dict[str, Callable[..., Any]] | None = None,
        heartbeat: Callable[[], Any] | None = None,
        post: Callable[[Any], Any] | None = None,
        dream: Callable[[], Any] | None = None,
        buffer_path: str | Path | None = None,
        buffer_limit: int = 64_000,
        quiet_hours: tuple[str, str] = ("22:00", "07:00"),
    ):
        self.root = Path(root).expanduser().resolve()
        self.data = self.root / "Data"
        self.clock = clock
        self.cards = cards
        self.routes = dict(routes or {})
        self.heartbeat = heartbeat
        self.post = post
        self.dream = dream
        self.buffer_path = Path(buffer_path) if buffer_path else self.root / "Memory" / "buffer.md"
        self.buffer_limit = buffer_limit
        self.quiet_hours = quiet_hours
        self.tasks: list[_Task] = []
        self.listeners: dict[str, list[str]] = {}
        self._running = False
        self._timer = None
        self._unsubscribe_cards = None
        self._last_buffer_signature: tuple[int, int] | None = None
        self._load_imported_jobs()
        self._schedule_heartbeat()
        self._schedule_dream()

    def at(self, time: datetime | str, route: str, payload: dict[str, Any] | None = None) -> str:
        due = _datetime(time)
        task = _Task(uuid.uuid4().hex, due, route, payload=payload)
        self.tasks.append(task)
        self._arm()
        return task.id

    def every(self, rule: str | int | float | timedelta, route: str, payload: dict[str, Any] | None = None) -> str:
        interval = _duration(rule)
        if interval < timedelta(minutes=5):
            raise CommandError("bad_schedule", "Repeating schedules must be at least five minutes apart")
        task = _Task(uuid.uuid4().hex, self._now() + interval, route, interval, payload)
        self.tasks.append(task)
        self._arm()
        return task.id

    def cancel(self, task_id: str) -> bool:
        """Removes the task with this id (from at() or every()); False if there was none."""
        found = [task for task in self.tasks if task.id == task_id]
        for task in found:
            self.tasks.remove(task)
        if found:
            self._arm()
        return bool(found)

    def on(self, event: str, route: str) -> str:
        route_id = uuid.uuid4().hex
        self.listeners.setdefault(event, []).append(route)
        return route_id

    async def emit(self, event: str, data: Any = None) -> None:
        for route in self.listeners.get(event, []):
            await self._call_route(route, data)

    async def run_due(self) -> None:
        now = self._now()
        self._sync_external_jobs()
        if self.cards:
            self.cards.reopen_due(now)
        due = [task for task in self.tasks if task.due <= now]
        if self._quiet(now):
            for task in due:
                if task.route == "dream":
                    self.tasks.remove(task)
                    await self._run_dream()
                    task.due += task.interval or timedelta(days=1)
                    self.tasks.append(task)
                elif task.route == "connectors.poll_mail":
                    # Silent mail sync keeps running during quiet hours so new mail is ready on restart and in-app.
                    if task.interval:
                        missed = max(1, int((now - task.due) // task.interval) + 1)
                        task.due += task.interval * missed
                    else:
                        self.tasks.remove(task)
                    await self._call_route(task.route, task.payload)
                elif task.route == "automation" and not task.interval:
                    # An automation runs at the time the user set, night included; quiet hours hold back the brain's
                    # own heartbeat and notices, not the user's schedule.
                    self.tasks.remove(task)
                    await self._call_route(task.route, task.payload)
            await self._check_buffer()
            self._arm()
            return
        for task in due:
            if task not in self.tasks:
                continue
            if task.interval:
                missed = max(1, int((now - task.due) // task.interval) + 1)
                task.due += task.interval * missed
                if task.route == "job" and task.payload is not None:
                    next_time = _next_repeat(task.payload.get("repeat"), task.payload.get("repeatFrom", task.due.timestamp() * 1000), now)
                    if next_time is None:
                        self.tasks.remove(task)
                        continue
                    task.due = next_time
                    task.payload["due"] = int(next_time.timestamp() * 1000)
                elif task.payload is not None:
                    task.payload["due"] = int(task.due.timestamp() * 1000)
            else:
                self.tasks.remove(task)
            try:
                if task.route == "heartbeat":
                    await self._run_heartbeat()
                elif task.route == "dream":
                    await self._run_dream()
                else:
                    await self._call_route(task.route, task.payload)
            except Exception as error:
                if task.route != "job":
                    import logging
                    logging.getLogger("tandem_brain.scheduler").warning("Scheduled task %s failed: %s", task.route, error)
                    continue
                if task.payload is not None:
                    task.payload["lastError"] = str(error)[:200]
                task.due = now + timedelta(minutes=5)
                if task.payload is not None:
                    task.payload["due"] = int(task.due.timestamp() * 1000)
                if task not in self.tasks:
                    self.tasks.append(task)
                self._save_imported_jobs()
        await self._check_buffer()
        self._save_imported_jobs()
        self._arm()

    def import_legacy_jobs(self, path: str | Path | None = None) -> int:
        """Import senses' Data/jobs.json once. Missed repeats become one run, then advance beyond now."""
        source = Path(path) if path else self.data / "jobs.json"
        marker = self.data / "jobs-imported.json"
        if marker.exists():
            return 0
        self.data.mkdir(parents=True, exist_ok=True)
        try:
            raw = json.loads(source.read_text(encoding="utf-8")) if source.exists() else {"version": 1, "jobs": []}
        except (OSError, ValueError) as error:
            raise CommandError("bad_jobs", f"Cannot import jobs.json: {error}") from None
        jobs = raw.get("jobs", []) if isinstance(raw, dict) and raw.get("version") == 1 else None
        if not isinstance(jobs, list):
            raise CommandError("bad_jobs", "jobs.json must contain version 1 and a jobs array")
        now = self._now()
        imported = []
        for job in jobs:
            if not isinstance(job, dict) or job.get("paused") or job.get("due") is None:
                continue
            due = _datetime(float(job["due"]) / 1000)
            interval = _repeat_interval(job.get("repeat"))
            if interval is None and job.get("repeat") not in (None, ""):
                continue
            payload = dict(job)
            payload["_source_due"] = job["due"]
            ident = str(job.get("id") or uuid.uuid4().hex)
            if any(task.route == "job" and task.id == ident for task in self.tasks):
                continue
            task = _Task(ident, due, "job", interval, payload)
            if due <= now:
                task.due = now
            self.tasks.append(task)
            imported.append(job)
        self._save_imported_jobs()
        marker.write_text(json.dumps({"imported": len(imported), "at": now.isoformat()}, indent=2) + "\n", encoding="utf-8")
        self._arm()
        return len(imported)

    def start(self) -> None:
        self._running = True
        if self.cards and hasattr(self.cards, "store") and self._unsubscribe_cards is None:
            self._unsubscribe_cards = self.cards.store.subscribe(self._card_changed)
        self._arm()

    def bind_loop(self, loop: asyncio.AbstractEventLoop | None = None) -> None:
        if hasattr(self.clock, "bind"):
            self.clock.bind(loop)
        if self.cards and hasattr(self.cards, "bind_loop"):
            self.cards.bind_loop(loop)

    def stop(self) -> None:
        self._running = False
        if self._timer and hasattr(self._timer, "cancel"):
            self._timer.cancel()
        self._timer = None
        if self._unsubscribe_cards:
            self._unsubscribe_cards()
            self._unsubscribe_cards = None

    def _card_changed(self, event: dict[str, Any]) -> None:
        if event.get("entity") == "card":
            self._arm()

    async def _call_route(self, route: str, payload: Any = None) -> Any:
        callback = self.routes.get(route)
        if callback is None:
            return None
        result = callback(payload) if payload is not None else callback()
        return await result if inspect.isawaitable(result) else result

    async def _run_heartbeat(self) -> None:
        if self.heartbeat is None:
            return
        answer = self.heartbeat()
        if inspect.isawaitable(answer):
            answer = await answer
        if isinstance(answer, str) and answer.strip().lower().startswith("[quiet]"):
            return
        if answer is not None and self.post:
            result = self.post(answer)
            if inspect.isawaitable(result):
                await result

    async def _run_dream(self) -> None:
        if self.dream:
            result = self.dream()
            if inspect.isawaitable(result):
                await result
            self._last_buffer_signature = self._buffer_signature()

    async def _check_buffer(self) -> None:
        signature = self._buffer_signature()
        if signature and signature[1] >= self.buffer_limit and signature != self._last_buffer_signature:
            await self._run_dream()

    def _buffer_signature(self) -> tuple[int, int] | None:
        try:
            stat = self.buffer_path.stat()
            return stat.st_mtime_ns, stat.st_size
        except OSError:
            return None

    def _schedule_heartbeat(self) -> None:
        now = self._now()
        boundary = now.replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)
        self.tasks.append(_Task("heartbeat", boundary, "heartbeat", timedelta(hours=1)))

    def _schedule_dream(self) -> None:
        now = self._now()
        due = now.replace(hour=2, minute=0, second=0, microsecond=0)
        if due <= now:
            due += timedelta(days=1)
        self.tasks.append(_Task("dream", due, "dream", timedelta(days=1)))

    def _load_imported_jobs(self) -> None:
        path = self.data / "scheduler-jobs.json"
        try:
            records = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return
        if not isinstance(records, list):
            return
        for item in records:
            try:
                payload = item["payload"]
                due = _datetime(payload["due"] / 1000) if isinstance(payload["due"], (int, float)) else _datetime(payload["due"])
                interval = _repeat_interval(payload.get("repeat"))
                self.tasks.append(_Task(item["id"], due, "job", interval, payload))
            except (KeyError, TypeError, ValueError):
                continue

    def _save_imported_jobs(self) -> None:
        records = [
            {"id": task.id, "payload": task.payload}
            for task in self.tasks if task.route == "job" and task.payload is not None
        ]
        self.data.mkdir(parents=True, exist_ok=True)
        temp = self.data / "scheduler-jobs.json.tmp"
        temp.write_text(json.dumps(records, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        temp.replace(self.data / "scheduler-jobs.json")

    def _sync_external_jobs(self) -> None:
        """Reconcile UI changes to senses' jobs.json; the Node timer is disabled, but its editor remains active."""
        source = self.data / "jobs.json"
        marker = self.data / "jobs-imported.json"
        if not marker.exists() or not source.exists():
            return
        try:
            payload = json.loads(source.read_text(encoding="utf-8"))
            jobs = payload["jobs"] if payload.get("version") == 1 else None
        except (OSError, ValueError, TypeError, KeyError, AttributeError):
            return
        if not isinstance(jobs, list):
            return
        current = {task.id: task for task in self.tasks if task.route == "job"}
        desired = {}
        now = self._now()
        for job in jobs:
            if not isinstance(job, dict) or job.get("paused") or job.get("due") is None:
                continue
            ident = str(job.get("id") or "")
            if not ident:
                continue
            interval = _repeat_interval(job.get("repeat"))
            if interval is None and job.get("repeat") not in (None, ""):
                continue
            previous = current.get(ident)
            payload = dict(job)
            payload["_source_due"] = job["due"]
            try:
                due = _datetime(float(job["due"]) / 1000) if isinstance(job["due"], (int, float)) else _datetime(job["due"])
            except (TypeError, ValueError, OSError):
                continue
            if previous and (previous.payload or {}).get("_source_due") == job.get("due"):
                if _job_definition(previous.payload or {}) == _job_definition(job):
                    desired[ident] = previous
                    continue
                # Metadata edits must not replay a missed task. A repeat-rule edit starts from its authored due.
                due = max(due, now) if (previous.payload or {}).get("repeat") != job.get("repeat") else previous.due
            payload["due"] = int(due.timestamp() * 1000)
            desired[ident] = _Task(ident, due, "job", interval, payload)
        for ident, task in current.items():
            if ident not in desired:
                self.tasks.remove(task)
        existing = {task.id: task for task in self.tasks if task.route == "job"}
        for ident, task in desired.items():
            if ident in existing and task is existing[ident]:
                continue
            if ident in existing:
                self.tasks.remove(existing[ident])
            self.tasks.append(task)

    def _now(self) -> datetime:
        value = self.clock.now()
        return _datetime(value)

    def _quiet(self, now: datetime) -> bool:
        start = _minutes(self.quiet_hours[0])
        end = _minutes(self.quiet_hours[1])
        current = now.hour * 60 + now.minute
        return start <= current < end if start < end else current >= start or current < end

    def _quiet_end(self, now: datetime) -> datetime:
        end = _minutes(self.quiet_hours[1])
        end_time = now.replace(hour=end // 60, minute=end % 60, second=0, microsecond=0)
        if now.hour * 60 + now.minute >= _minutes(self.quiet_hours[0]) and _minutes(self.quiet_hours[0]) > end:
            end_time += timedelta(days=1)
        return end_time

    def _arm(self) -> None:
        if self._timer and hasattr(self._timer, "cancel"):
            self._timer.cancel()
        self._timer = None
        if not self._running or not self.tasks:
            return
        now = self._now()
        eligible = [task.due for task in self.tasks if not self._quiet(now) or task.route in ("dream", "automation", "connectors.poll_mail")]
        if (self.data / "jobs-imported.json").exists():
            eligible.append(now + timedelta(seconds=30))
        next_card = self.cards.next_reopen_due() if self.cards and hasattr(self.cards, "next_reopen_due") else None
        if next_card:
            eligible.append(next_card)
        if self._quiet(now):
            eligible.append(self._quiet_end(now))
        if not eligible:
            return
        next_due = min(eligible)
        delay = max(0.1, (next_due - now).total_seconds())
        self._timer = self.clock.call_later(delay, self._scheduled_tick)

    async def _scheduled_tick(self) -> None:
        if not self._running:
            return
        try:
            await self.run_due()
        except Exception:
            self._arm()
            raise


def _datetime(value: datetime | str | int | float) -> datetime:
    parsed = datetime.fromtimestamp(value).astimezone() if isinstance(value, (int, float)) else datetime.fromisoformat(value) if isinstance(value, str) else value
    return parsed.astimezone() if parsed.tzinfo is None else parsed


def _duration(value: str | int | float | timedelta) -> timedelta:
    if isinstance(value, timedelta):
        return value
    if isinstance(value, int | float):
        return timedelta(seconds=float(value))
    match = re.fullmatch(r"(?:every\s+)?(\d+)\s*(s|sec|seconds?|m|min|minutes?|h|hours?|d|days?)", value.strip().lower())
    if not match:
        raise CommandError("bad_schedule", f"Cannot parse repeat rule {value!r}")
    count, unit = int(match[1]), match[2]
    factor = 1 if unit.startswith("s") else 60 if unit.startswith("m") else 3600 if unit.startswith("h") else 86400
    return timedelta(seconds=count * factor)


def _repeat_interval(value: Any) -> timedelta | None:
    if value in (None, ""):
        return None
    try:
        return _duration(value)
    except CommandError:
        canonical = _repeat_alias(str(value).strip().lower())
        if canonical in {"hourly", "every hour"}: return timedelta(hours=1)
        if canonical in {"daily", "weekdays"}: return timedelta(days=1)
        if canonical == "weekly": return timedelta(days=7)
        if canonical == "monthly": return timedelta(days=31)
        if canonical == "yearly": return timedelta(days=366)
        if _weekday_set(canonical) is not None: return timedelta(days=1)
        match = re.fullmatch(r"every\s+(\d+)\s+(minute|hour|day|week|month|year)s?", canonical)
        if match:
            count, unit = int(match[1]), match[2]
            return timedelta(minutes=count) if unit == "minute" else timedelta(hours=count) if unit == "hour" else timedelta(days=count * (7 if unit == "week" else 1)) if unit in {"day", "week"} else timedelta(days=count * (31 if unit == "month" else 366))
        return None


def _weekday_set(value: str) -> set[int] | None:
    days = {"sun": 6, "sunday": 6, "mon": 0, "monday": 0, "tue": 1, "tuesday": 1, "wed": 2, "wednesday": 2, "thu": 3, "thursday": 3, "fri": 4, "friday": 4, "sat": 5, "saturday": 5}
    text = _repeat_alias(value.strip().lower())
    text = re.sub(r"^(?:every|on|each)\s+", "", text)
    if text == "weekdays":
        return {0, 1, 2, 3, 4}
    if text in {"daily", "weekly", "monthly", "yearly", "hourly", "every hour"}:
        return None
    words = [part for part in re.split(r"\s*(?:,|\band\b|&|/|\s)\s*", text) if part]
    return {days[word] for word in words} if words and all(word in days for word in words) else None


def _next_repeat(value: Any, anchor_ms: Any, after: datetime) -> datetime | None:
    """Port the legacy repeat rules: one catch-up run, then the next series occurrence after now."""
    if value in (None, ""):
        return None
    anchor = _datetime(float(anchor_ms) / 1000) if isinstance(anchor_ms, (int, float)) else _datetime(anchor_ms)
    canonical = _repeat_alias(str(value).strip().lower())
    weekdays = _weekday_set(canonical)
    if weekdays is not None:
        candidate = _local_at(anchor.date(), anchor)
        while candidate <= after or candidate.weekday() not in weekdays:
            candidate = _local_at(candidate.date() + timedelta(days=1), anchor)
        return candidate
    match = re.fullmatch(r"every\s+(\d+)\s+(minute|hour|day|week|month|year)s?", canonical)
    if match:
        count, unit = int(match[1]), match[2]
        if unit in {"minute", "hour"}:
            step = timedelta(minutes=count) if unit == "minute" else timedelta(hours=count)
            return anchor + (max(0, int((after - anchor) // step)) + 1) * step
        if unit in {"month", "year"}:
            months = count * (12 if unit == "year" else 1)
            step_days = None
        else:
            days = count * (7 if unit == "week" else 1)
            step_days, months = days, 0
    else:
        mapping = {"daily": (1, 0), "weekdays": (1, 0), "weekly": (7, 0), "monthly": (0, 1), "yearly": (0, 12), "hourly": (0, 0), "every hour": (0, 0)}
        if canonical not in mapping:
            return None
        step_days, months = mapping[canonical]
        if not step_days and not months:
            step = timedelta(hours=1)
            return anchor + (max(0, int((after - anchor) // step)) + 1) * step
    if months:
        elapsed = (after.year - anchor.year) * 12 + after.month - anchor.month
        index = max(0, elapsed // months)
        while True:
            total_month = anchor.month - 1 + index * months
            year, month = anchor.year + total_month // 12, total_month % 12 + 1
            day = min(anchor.day, calendar.monthrange(year, month)[1])
            candidate = _local_at(datetime(year, month, day).date(), anchor)
            if candidate > after:
                return candidate
            index += 1
    elapsed_days = (after.date() - anchor.date()).days
    index = max(0, elapsed_days // step_days)
    candidate = _local_at(anchor.date() + timedelta(days=index * step_days), anchor)
    while candidate <= after:
        candidate = _local_at(candidate.date() + timedelta(days=step_days), anchor)
    if canonical == "weekdays":
        while candidate.weekday() >= 5:
            candidate = _local_at(candidate.date() + timedelta(days=1), anchor)
    return candidate


def _local_at(day: Any, source: datetime) -> datetime:
    return datetime(day.year, day.month, day.day, source.hour, source.minute, source.second, tzinfo=None).astimezone()


def _minutes(value: str) -> int:
    hour, minute = value.split(":", 1)
    return int(hour) * 60 + int(minute)


def _job_definition(payload: dict[str, Any]) -> tuple[Any, ...]:
    return tuple(payload.get(key) for key in ("title", "brief", "type", "returns", "subagent", "repeat", "paused"))


def _repeat_alias(value: str) -> str:
    aliases = {
        "every day": "daily", "each day": "daily", "every weekday": "weekdays", "on weekdays": "weekdays",
        "every week": "weekly", "every month": "monthly", "every year": "yearly", "annually": "yearly",
        "weekends": "sat,sun", "every weekend": "sat,sun", "on weekends": "sat,sun", "fortnightly": "every 2 weeks",
        "hourly": "every 1 hour", "every hour": "every 1 hour",
    }
    return aliases.get(value, value)
