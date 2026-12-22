"""The one door to the calendar: the window, every agent and Voice read and change events here.

An agent's change waits for an Approval-Card, also when only Tandem's own calendar is meant. The owner's own click is
the approval. A Google or Outlook event is written at the provider first and in Tandem afterwards, under the id the
next sync finds it by. Category, project, notes, follow-up and "done" never leave this Mac."""

from __future__ import annotations

import asyncio
import hashlib
from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone
import logging
from pathlib import Path
import re
from typing import Any
import uuid

from tandem_brain.approval import claim, is_approved
from tandem_brain.calc.calendar import calendar_week, event_date
from tandem_brain.cards.ask_bridge import approved_args
from tandem_brain.connectors.composio import CALENDAR_CONNECTIONS, SOURCE_NAMES, CalendarConnector, is_link, join_link
from tandem_brain.errors import CommandError

log = logging.getLogger(__name__)

ACTIONS = {"create": "create_event", "update": "calendar.update", "delete": "calendar.delete"}
WRITE_TOOLS = frozenset(ACTIONS.values())
LOCAL = "tandem"
READ_ONLY = {"apple_calendar": "Apple Kalender"}
CATEGORIES = ("work", "fitness", "verein", "studium", "finance", "personal", "focus")
TITLES = {"create": "Neuer Termin", "update": "Termin ändern", "delete": "Termin löschen"}
CTA = {"create": "Freigeben und eintragen", "update": "Freigeben und ändern", "delete": "Freigeben und löschen"}
DAY = 24 * 60
NO_NETWORK = "This agent has no network access, so it may only change events in Tandem's own calendar"
TEXT_FIELDS = {"project": "project", "notes": "notes", "followup": "followup"}


@dataclass
class Change:
    action: str
    calendar: str  # "tandem" or "<toolkit>:<account>"
    row: dict[str, Any] | None
    patch: dict[str, Any] = field(default_factory=dict)  # event columns
    slot: tuple[date, int, int] | None = None  # day, first minute, length: where the event is afterwards
    external: bool = False  # something of this has to be written at Google or Outlook
    moved: bool = False

    @property
    def account(self) -> tuple[str, str]:
        toolkit, _, account = self.calendar.partition(":")
        return toolkit, account

    @property
    def title(self) -> str:
        return str(self.patch.get("title") or (self.row or {}).get("title") or "")


def _iso_day(value: Any, name: str) -> date:
    try:
        return date.fromisoformat(str(value).strip())
    except ValueError:
        raise CommandError("bad_args", f"{name} must be a date as YYYY-MM-DD") from None


def _minute(value: Any, name: str) -> int:
    match = re.fullmatch(r"(\d{1,2}):(\d{2})", str(value).strip())
    if not match or int(match[1]) > 23 or int(match[2]) > 59:
        raise CommandError("bad_args", f"{name} must be a time as HH:MM, 24-hour")
    return int(match[1]) * 60 + int(match[2])


def _clock(minute: int) -> str:
    return f"{minute // 60 % 24:02d}:{minute % 60:02d}"


def _slot(row: dict[str, Any], day: date | None = None) -> tuple[date, int, int]:
    return day or event_date(row), round(float(row["start"]) * 60), max(1, round(float(row["dur"]) * 60))


def _when(slot: tuple[date, int, int]) -> dict[str, Any]:
    day, begin, minutes = slot
    return {"date": day.isoformat(), "start": _clock(begin), "end": _clock(begin + minutes), "minutes": minutes,
            "all_day": begin == 0 and minutes == DAY}


def _span(slot: tuple[date, int, int]) -> tuple[datetime, datetime]:
    begin = datetime.combine(slot[0], time()) + timedelta(minutes=slot[1])
    return begin, begin + timedelta(minutes=slot[2])


def calendar_of(row: dict[str, Any]) -> str:
    source, _, rest = str(row["id"]).partition(":")
    if source in READ_ONLY:
        return source
    account = rest.partition(":")[0]
    return f"{source}:{account}" if source in CALENDAR_CONNECTIONS.values() and row.get("src") == source and account else LOCAL


def local_zone() -> str | None:
    """This Mac's zone by its IANA name, which is what both providers expect."""
    try:
        found = str(Path("/etc/localtime").resolve()).partition("zoneinfo/")[2]
    except OSError:
        return None
    return found or None


class CalendarService:
    def __init__(self, store: Any, client: Any = None, *, cards: Any = None, now: Callable[[], datetime] | None = None,
                 zone: str | None = None, may_reach: Callable[[str], bool] | None = None, caller: Callable[[], str] | None = None):
        self.store, self.client, self.cards = store, client, cards
        self.now = now or (lambda: datetime.now().astimezone())
        self.zone = zone or local_zone()
        self.may_reach = may_reach or (lambda _agent: True)  # whether this agent may touch anything outside this Mac
        self.caller = caller or (lambda: "main")  # the agent whose tool runs right now
        # A sync that started before a write must not put the old state back afterwards.
        self.locks: defaultdict[tuple[str, str], asyncio.Lock] = defaultdict(asyncio.Lock)

    # --- reading -----------------------------------------------------------------------------------------------------

    def calendars(self) -> list[dict[str, Any]]:
        """Where a new event can go."""
        found = [{"id": LOCAL, "app": LOCAL, "name": "Tandem", "account": ""}]
        if self.client is None:
            return found
        for connection, toolkit in CALENDAR_CONNECTIONS.items():
            for row in self.store.read({"entity": "connection", "id": connection}):
                for item in row.get("accts") or []:
                    if item.get("connectedAccountId") and item.get("on") and not item.get("lost"):
                        found.append({"id": f"{toolkit}:{item['connectedAccountId']}", "app": toolkit,
                                      "name": SOURCE_NAMES[toolkit], "account": str(item.get("n") or "")})
        return found

    def _name(self, calendar: str) -> str:
        known = next((item for item in self.calendars() if item["id"] == calendar), None)
        if known:
            return " · ".join(filter(None, (known["name"], known["account"])))
        return READ_ONLY.get(calendar) or SOURCE_NAMES.get(calendar.partition(":")[0], calendar)

    def _range(self, args: dict[str, Any], start: date, days: int, longest: int) -> list[date]:
        first = _iso_day(args["start_date"], "start_date") if args.get("start_date") else start
        last = _iso_day(args["end_date"], "end_date") if args.get("end_date") else first + timedelta(days=days - 1)
        if not 0 <= (last - first).days < longest:
            raise CommandError("bad_args", f"end_date must be on or after start_date, at most {longest} days in all")
        return [first + timedelta(days=n) for n in range((last - first).days + 1)]

    def _on(self, day: date) -> list[tuple[dict[str, Any], tuple[date, int, int]]]:
        """The events that begin on this day. A weekly one of Tandem's own calendar counts in every week."""
        week, weekday = calendar_week(day), day.weekday()
        return [(row, _slot(row, day)) for row in self.store.read({"entity": "event"})
                if row["day"] == weekday and (row.get("rep") or row["wk"] == week)]

    def view(self, row: dict[str, Any], day: date | None = None) -> dict[str, Any]:
        when = _when(_slot(row, day))
        found = {"id": row["id"], "title": row["title"], "date": when["date"], "start": when["start"], "end": when["end"],
                 "duration_min": when["minutes"], "category": row["cat"], "calendar": calendar_of(row), "guests": row["att"]}
        optional = {"all_day": when["all_day"], "weekly": bool(row.get("rep")), "location": row.get("loc"),
                    **{key: row.get(key) for key in ("project", "notes", "followup", "done")}}
        return found | {key: value for key, value in optional.items() if value}

    def read(self, args: dict[str, Any]) -> list[dict[str, Any]]:
        today = self.now().date()
        days = self._range(args, today - timedelta(days=today.weekday()), 7, 92)
        return [self.view(row, day) for day in days for row, _ in sorted(self._on(day), key=lambda item: item[1][1])]

    def free(self, args: dict[str, Any]) -> list[dict[str, Any]]:
        now = self.now().replace(tzinfo=None)
        needed = self._length(args.get("duration_min"))
        earliest, latest = _minute(args.get("earliest") or "08:00", "earliest"), _minute(args.get("latest") or "20:00", "latest")
        found = []
        for day in self._range(args, now.date(), 7, 31):
            midnight = datetime.combine(day, time())
            at, end = midnight + timedelta(minutes=earliest), midnight + timedelta(minutes=latest)
            if day == now.date():
                at = max(at, midnight + timedelta(minutes=-(-(now.hour * 60 + now.minute) // 15) * 15))
            elif day < now.date():
                continue
            busy = [_span(slot) for near in (day - timedelta(days=1), day) for _, slot in self._on(near) if not _when(slot)["all_day"]]
            for begin, stop in [*sorted(busy), (end, end)]:
                minutes = int((min(begin, end) - at).total_seconds() // 60)
                if minutes >= needed:
                    found.append({"date": day.isoformat(), "start": f"{at:%H:%M}", "end": f"{min(begin, end):%H:%M}", "minutes": minutes})
                at = max(at, stop)
        return found[:60]

    # --- what a change means -----------------------------------------------------------------------------------------

    @staticmethod
    def _length(value: Any) -> int:
        try:
            minutes = round(float(value))
        except (TypeError, ValueError, OverflowError):
            minutes = 0
        if not 1 <= minutes <= DAY:
            raise CommandError("bad_args", "duration_min must be the length in minutes, from 1 to 1440")
        return minutes

    def _day(self, args: dict[str, Any]) -> date | None:
        if args.get("date"):
            return _iso_day(args["date"], "date")
        if args.get("day") is None:
            return None
        try:
            weekday = int(args["day"])
        except (TypeError, ValueError):
            weekday = -1
        if not 0 <= weekday <= 6:
            raise CommandError("bad_args", "day must be 0 (Monday) to 6 (Sunday); use date for any other week")
        today = self.now().date()
        return today - timedelta(days=today.weekday() - weekday)

    def _target(self, wanted: Any) -> str:
        """`tandem`, a calendar's id, or just google / outlook while only one of them is connected."""
        text = str(wanted or "").strip() or LOCAL
        known = [item["id"] for item in self.calendars()]
        if text in known:
            return text
        near = [ident for ident in known if ident != LOCAL and ident.startswith(text.lower().split()[0].removesuffix("calendar"))]
        if len(near) == 1:
            return near[0]
        raise CommandError("bad_args", f"No single calendar matches {text}. Available: {', '.join(known)}")

    def _columns(self, args: dict[str, Any]) -> dict[str, Any]:
        columns: dict[str, Any] = {}
        if args.get("title") is not None:
            columns["title"] = str(args["title"]).strip()
            if not columns["title"]:
                raise CommandError("bad_args", "title must not be empty")
        if args.get("category") is not None:
            columns["cat"] = str(args["category"]).strip().lower()
            if columns["cat"] not in CATEGORIES:
                raise CommandError("bad_args", f"category must be one of {', '.join(CATEGORIES)}")
        if args.get("location") is not None:
            place = str(args["location"]).strip()
            columns["loc"] = place or None
            if is_link(place):
                columns["hopIn"] = join_link(place)
        for name, column in TEXT_FIELDS.items():
            if args.get(name) is not None:
                columns[column] = str(args[name]).strip() or None
        if args.get("done") is not None:
            columns["done"] = bool(args["done"])
        return columns

    def _plan(self, action: str, args: dict[str, Any]) -> Change:
        if action == "create":
            day = self._day(args)
            if day is None:
                raise CommandError("bad_args", "date is needed as YYYY-MM-DD")
            columns = self._columns(args)
            if "title" not in columns:
                raise CommandError("bad_args", "title must not be empty")
            calendar = self._target(args.get("calendar"))
            slot = (day, _minute(args.get("start"), "start"), self._length(args.get("duration_min")))
            return Change(action, calendar, None, {"cat": "personal", **columns}, slot, external=calendar != LOCAL, moved=True)

        ident = str(args.get("event_id") or "").strip()
        found = self.store.read({"entity": "event", "id": ident}) if ident else []
        if not found:
            raise CommandError("not_found", f"No calendar event {ident}")
        base = self.store.read({"entity": "event", "id": ident.partition("#")[0]})  # `<id>#<day>`: a further day of it
        row = base[0] if base else found[0]
        calendar = calendar_of(row)
        if action == "delete":
            self._writable(calendar)
            return Change(action, calendar, row, slot=_slot(row), external=calendar != LOCAL)
        if args.get("calendar") and self._target(args["calendar"]) != calendar:
            raise CommandError("bad_args", "An event cannot move to another calendar; create it there and delete it here")
        columns = {key: value for key, value in self._columns(args).items() if (row.get(key) or None) != (value or None)}
        if "loc" in columns and "hopIn" not in columns and is_link(row.get("loc")):
            columns["hopIn"] = None  # the old link was the place that is now replaced
        before = _slot(row)
        slot = (
            self._day(args) or before[0],
            before[1] if args.get("start") is None else _minute(args["start"], "start"),
            before[2] if args.get("duration_min") is None else self._length(args["duration_min"]),
        )
        moved = slot != before
        if not moved and not columns:
            raise CommandError("no_change", "Nothing would change: the event already looks like this")
        shared = moved or bool({"title", "loc"} & columns.keys())
        if shared:
            self._writable(calendar)
        if moved and calendar != LOCAL:
            if any(other["id"].startswith(row["id"] + "#") for other in self.store.read({"entity": "event"})):
                raise CommandError("multi_day", "An event over several days can only be moved in the calendar it comes from")
            if _when(before)["all_day"] != _when(slot)["all_day"]:
                raise CommandError("all_day", "An all-day event can only move to another day")
        return Change(action, calendar, row, columns, slot, external=shared and calendar != LOCAL, moved=moved)

    def _writable(self, calendar: str) -> None:
        if calendar in READ_ONLY:
            raise CommandError("read_only", f"{READ_ONLY[calendar]} can only be read")
        if calendar not in {item["id"] for item in self.calendars()}:
            raise CommandError("not_connected", f"{self._name(calendar)} is not connected at the moment")

    # --- approval ----------------------------------------------------------------------------------------------------

    def describe(self, tool: str, args: dict[str, Any], agent: str = "main") -> dict[str, Any] | None:
        """What the Approval-Card shows. None for other tools; raises when the call cannot work anyway."""
        action = next((name for name, known in ACTIONS.items() if known == tool), None)
        if action is None:
            return None
        change = self._plan(action, args)
        if change.external and not self.may_reach(agent):
            raise CommandError("not_allowed", NO_NETWORK)
        toolkit, account = change.account
        assert change.slot is not None
        shown = {
            "action": action, "title": change.title,
            "from": _when(_slot(change.row)) if change.row else None,
            "to": None if action == "delete" else _when(change.slot),
            "calendar": change.calendar, "calendar_name": self._name(change.calendar),
            "guests": int((change.row or {}).get("att") or 0) if change.external else 0,
            "weekly": bool((change.row or {}).get("rep")),
            "fields": {key: args[key] for key in ("title", "category", "location", "project", "notes", "followup", "done") if args.get(key) is not None},
            "conflicts": self._conflicts(change) if change.moved else [],
            "twins": self._alike(change) if action == "create" else [],
        }
        when = shown["to"] or shown["from"]
        pinned = {"date": when["date"]} if change.moved else {}
        if action == "create":
            pinned["calendar"] = change.calendar
        return {
            "kind": "calendar_change", "app": toolkit, "account": account, "title": f"{TITLES[action]}: {change.title}",
            "why": f"{when['date']} {when['start']}–{when['end']} · {shown['calendar_name']}", "cta": CTA[action],
            "fields": {"event": shown, "pinned": pinned,
                       "editable": {"create": ["date", "start", "duration_min", "calendar"], "update": ["date", "start", "duration_min"]}.get(action, [])},
        }

    def _conflicts(self, change: Change) -> list[dict[str, Any]]:
        assert change.slot is not None
        if _when(change.slot)["all_day"]:
            return []
        begin, end = _span(change.slot)
        found = []
        for day in (change.slot[0] + timedelta(days=n) for n in (-1, 0, 1)):
            for row, slot in self._on(day):
                start, stop = _span(slot)
                if start < end and begin < stop and not _when(slot)["all_day"] and row["id"] != (change.row or {}).get("id"):
                    found.append({"title": row["title"], **_when(slot)})
        return found[:5]

    def _alike(self, change: Change) -> list[str]:
        assert change.slot is not None
        return [row["id"] for row, slot in self._on(change.slot[0]) if row["title"] == change.title and slot[1] == change.slot[1]]

    def _prepare(self, tool: str, args: dict[str, Any], agent: str) -> str:
        if self.cards is None:
            raise CommandError("not_approved", f"{tool} only runs from an approved Approval-Card")
        card = self.describe(tool, args, agent)
        assert card is not None
        return self.cards.prepare({**card, "goal": card["title"], "tool": tool, "agent": agent, "fields": {**card["fields"], "args": args}})

    async def run_tool(self, tool: str, args: dict[str, Any]) -> dict[str, Any]:
        """A write tool. With an approval it writes; called without one (Voice), it leaves a card for the owner."""
        action = next(name for name, known in ACTIONS.items() if known == tool)
        if not is_approved(tool):
            card = self._prepare(tool, args, self.caller())
            return {"status": "waiting_for_approval", "card": card,
                    "message": "Nothing is changed yet. The owner has to approve the Approval-Card in Tandem. Do not call this again."}
        with claim(tool) as card:
            # The right may have been taken away while the card was waiting.
            if self._plan(action, args).external and not self.may_reach(str(card.get("agent") or "main")):
                raise CommandError("not_allowed", NO_NETWORK)
            return await self._write(action, args, str(card["id"]), by="agent")

    async def change(self, args: dict[str, Any]) -> dict[str, Any]:
        """The owner's own click. In Tandem's calendar it counts at once; at Google and Outlook it is the approval, and
        the card's five seconds are the time to undo it."""
        action = str(args.get("action") or "")
        if action not in ACTIONS:
            raise CommandError("bad_args", "action must be create, update or delete")
        given = dict(args.get("event") or {})
        if action != "create":
            given["event_id"] = args.get("id")
        if not self._plan(action, given).external:
            return {"status": "saved", **await self._write(action, given, "", by="you")}
        if self.cards is None:
            raise CommandError("not_ready", "Approval-Cards are not available")
        card = self._prepare(ACTIONS[action], given, "you")
        self.cards.decide(card, "send")
        return {"status": "pending", "card": card}

    # --- writing -----------------------------------------------------------------------------------------------------

    async def _write(self, action: str, args: dict[str, Any], card_id: str, *, by: str) -> dict[str, Any]:
        change = self._plan(action, args)
        if not change.external:
            return self._save(change, str(change.row["id"]) if change.row else self._local_id(card_id), by)
        toolkit, account = change.account
        async with self.locks[change.account]:
            change = self._plan(action, args)  # a sync may just have changed it
            connector = CalendarConnector(self.store, self.client, toolkit, now=self.now)
            twins = self._alike(change) if action == "create" else []
            answer = await self._at_provider(connector, change, card_id)
            try:
                if change.row:
                    return self._save(change, str(change.row["id"]), by)
                if not answer:  # it said yes but not which event: look for it, or its notes and project would be lost
                    assert change.slot is not None
                    found, _ = await connector.events(account, (change.slot[0], change.slot[0]))
                    answer = self._created(change, found, twins)
                if answer:
                    return self._save(change, f"{toolkit}:{account}:{answer}", by)
            except Exception:  # the calendar has it; the next sync brings it here
                log.exception("calendar: the event is saved at the provider, but not in Tandem yet")
        return {"event": {"title": change.title, **_when(change.slot or _slot(change.row or {}))}}

    @staticmethod
    def _local_id(card_id: str) -> str:
        """One card, one event: approving it a second time after a crash finds the first."""
        return "ev_" + (hashlib.sha256(card_id.encode()).hexdigest() if card_id else uuid.uuid4().hex)[:12]

    @staticmethod
    def _created(change: Change, found: dict[str, dict[str, Any]], twins: list[str]) -> str | None:
        """The provider's id of the event this change has created. `twins` looked the same before."""
        assert change.slot is not None
        return next((key for key, row in found.items() if f"{change.calendar}:{key}" not in twins and row["title"] == change.title
                     and _slot(row)[:2] == change.slot[:2]), None)

    async def _at_provider(self, connector: CalendarConnector, change: Change, card_id: str) -> str | None:
        """Write it at Google or Outlook; returns the id of a new event."""
        assert change.slot is not None
        toolkit, account = change.account
        fields: dict[str, Any] = {}
        if change.moved:
            begin, end = _span(change.slot)
            fields = {"start": begin.date().isoformat(), "end": end.date().isoformat(), "all_day": True} if _when(change.slot)["all_day"] else self._times(begin, end)
        if "loc" in change.patch:
            fields["location"] = change.patch["loc"] or ""
        if change.row:
            fields["event_id"] = str(change.row["id"]).removeprefix(f"{toolkit}:{account}:")
            fields["guests"] = int(change.row.get("att") or 0)
        card = {"id": card_id, "approved": True, "account": account, "title": change.patch.get("title"), "fields": fields}
        if change.action == "delete":
            try:
                await connector.delete_event(card)
            except CommandError as error:
                if error.code != "event_not_found":
                    raise
            return None
        if change.action == "update":
            await connector.update_event(card)
            return None
        return connector.created_id(await connector.create_event(card))

    def _times(self, begin: datetime, end: datetime) -> dict[str, Any]:
        if self.zone:
            return {"start": begin.isoformat(), "end": end.isoformat(), "time_zone": self.zone}
        begin, end = (at.astimezone(timezone.utc).replace(tzinfo=None) for at in (begin, end))
        return {"start": begin.isoformat(), "end": end.isoformat(), "time_zone": "UTC"}

    def _save(self, change: Change, ident: str, by: str) -> dict[str, Any]:
        if change.action == "delete":
            gone = [row["id"] for row in self.store.read({"entity": "event"}) if row["id"] == ident or row["id"].startswith(ident + "#")]
            for row_id in gone:
                self.store.apply({"entity": "event", "op": "delete", "id": row_id}, by=by)
            return {"deleted": ident}
        data = dict(change.patch)
        if change.moved and change.slot:
            day, begin, minutes = change.slot
            data |= {"wk": calendar_week(day), "day": day.weekday(), "start": begin / 60, "dur": minutes / 60}
        exists = bool(self.store.read({"entity": "event", "id": ident}))
        if not exists:
            data = {"att": 0, "src": change.account[0], "hopTo": [], **data}
        self.store.apply({"entity": "event", "op": "update" if exists else "insert", "id": ident, "data": data}, by=by)
        return {"event": self.view(self.store.read({"entity": "event", "id": ident})[0])}

    # --- after a write without an answer -----------------------------------------------------------------------------

    async def verify(self, card: dict[str, Any]) -> str | None:
        """What became of a card at the provider: `done`, `not_done`, or None when that cannot be told."""
        action = next((name for name, known in ACTIONS.items() if known == card.get("tool")), None)
        if action is None:
            return None
        try:
            change = self._plan(action, approved_args(card) or {})
        except CommandError as error:
            return "done" if error.code == ("not_found" if action == "delete" else "no_change") else None
        if not change.external or change.slot is None:
            saved = action == "create" and self.store.read({"entity": "event", "id": self._local_id(str(card["id"]))})
            return "done" if saved else "not_done"
        toolkit, account = change.account
        prefix = f"{toolkit}:{account}:"
        async with self.locks[change.account]:
            days = [change.slot[0], *([event_date(change.row)] if change.row else [])]
            found, complete = await CalendarConnector(self.store, self.client, toolkit, now=self.now).events(account, (min(days), max(days)))
            if action == "create":
                twins = (card.get("fields") or {}).get("event", {}).get("twins") or []
                ident = self._created(change, found, twins)
            else:
                assert change.row is not None
                ident = str(change.row["id"]).removeprefix(prefix)
            row = found.get(ident) if ident else None
            if row is None and not complete:
                return None
            if action == "delete":
                done = row is None
            elif row is None:
                done = False
            else:
                done = (not change.moved or _slot(row) == change.slot) and all(
                    (row.get(key) or None) == value for key, value in change.patch.items() if key in ("title", "loc"))
            if done:
                self._save(change, prefix + str(ident), "agent")
            return "done" if done else "not_done"

    def commands(self) -> dict[str, Any]:
        return {"calendar.calendars": lambda _args: self.calendars(), "calendar.change": self.change}


READ_TOOLS = {"calendar.read": CalendarService.read, "calendar.free": CalendarService.free}
TOOLS = WRITE_TOOLS | READ_TOOLS.keys()
