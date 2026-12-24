"""Suggestions for Mission Control: what Tandem could do next, worked out from the Store each time it is asked.

Nothing is stored except what the user already answered (setting `suggestions.answered`), so the card always follows
the current tasks, mail, calendar, finances and training. No model is involved and nothing happens without a click.
An id names its cause: `mail:<thread>` is asked once, `wait:<task>:<week>` again the next week while it still applies.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable, Iterator
from datetime import date, datetime, timedelta
from typing import Any

from tandem_brain.calc.calendar import calendar_week
from tandem_brain.connectors.composio import html_to_markdown
from tandem_brain.errors import CommandError
from tandem_brain.store import Store
from tandem_brain.tasks import AGENT, RULES, SendChat, Tasks, add_task, language

ANSWERED = "suggestions.answered"
KEEP_ANSWERS = 1000
MAX_ITEMS = 12
MAIL_DAYS = 21
WAIT_DAYS = 3
RENEWAL_DAYS = 7

_DEADLINE = re.compile(r"\b(frist|deadline|fällig|spätestens|bis zum|bis spätestens|due (?:by|on)|no later than)\b", re.IGNORECASE)
_MONTHS = {name: n for n, names in enumerate((
    ("januar", "jan"), ("februar", "feb"), ("märz", "mär"), ("april", "apr"), ("mai",), ("juni", "jun"), ("juli", "jul"),
    ("august", "aug"), ("september", "sep", "sept"), ("oktober", "okt"), ("november", "nov"), ("dezember", "dez")), 1) for name in names}
_BY_DATE = re.compile(r"\b(?:bis|spätestens|frist|fällig|am|zum)\D{0,14}?(\d{1,2})\.\s?(?:(\d{1,2})\.|([a-zä]{3,9})\b\.?)\s?(\d{4})?", re.IGNORECASE)

Item = dict[str, Any]


def _date(value: Any) -> date | None:
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        return None


def deadline_in(text: str, today: date) -> date | None:
    """The first date after today a German text names as a deadline (`bis zum 8. Januar`, `Frist: 08.01.2027`)."""
    for day, month, name, year in _BY_DATE.findall(text):
        number = int(month) if month else _MONTHS.get(name.lower())
        if not number:
            continue
        for y in ([int(year)] if year else [today.year, today.year + 1]):
            try:
                found = date(y, number, int(day))
            except ValueError:
                continue
            if today < found <= today + timedelta(days=366):
                return found
    return None


def _sender(value: Any) -> str:
    name = re.sub(r"\s*<[^>]*>", "", str(value or "")).strip(' "')
    return name or str(value or "").strip("<> ")


def _short(text: Any, limit: int = 70) -> str:
    clean = " ".join(str(text or "").split())
    return clean if len(clean) <= limit else clean[:limit - 1].rstrip() + "…"


class Suggestions:
    def __init__(self, store: Store, *, tasks: Tasks, send: SendChat, automations: Any, clock: Callable[[], datetime] | None = None):
        self.store, self.tasks, self.send, self.automations = store, tasks, send, automations
        self.clock = clock or (lambda: datetime.now().astimezone())

    def commands(self) -> dict[str, Any]:
        return {"suggestions.list": self.list, "suggestions.accept": self.accept, "suggestions.dismiss": self.dismiss}

    # --- commands ----------------------------------------------------------------------------------------------------

    def list(self, _args: dict[str, Any] | None = None) -> dict[str, Any]:
        items = [{k: v for k, v in item.items() if k != "do"} for item in self._open()]
        return {"checkedAt": self.clock().isoformat(timespec="seconds"), "items": items[:MAX_ITEMS]}

    async def accept(self, args: dict[str, Any]) -> dict[str, Any]:
        """Carries out one suggestion and says what came of it: a task, a run, an automation or a page to open."""
        item = self._find(args)
        do = item["do"]
        if "task" in do:
            result = {"done": "task", "id": add_task(self.store, **do["task"])["id"]}
        elif "due" in do:
            before = self.store.read({"entity": "task", "id": do["id"]})[0].get("due")
            self.store.apply({"entity": "task", "op": "update", "id": do["id"], "data": {"due": do["due"]}}, by="you")
            result = {"done": "moved", "id": do["id"], "before": before}
        elif "prepare" in do:
            result = {"done": "run", **await self.tasks.prepare(do["prepare"])}
        elif "chat" in do:
            result = {"done": "run", **await self.send({"agent": AGENT, "text": do["chat"]})}
        elif "automation" in do:
            result = {"done": "automation", **await self.automations.accept({"id": do["automation"]})}
        else:
            result = {"done": "go", "go": do["go"]}
        self._answer(item["id"])
        return result

    def dismiss(self, args: dict[str, Any]) -> dict[str, str]:
        item = self._find(args)
        if "automation" in item["do"]:
            self.automations.dismiss({"id": item["do"]["automation"]})
        self._answer(item["id"])
        return {"id": item["id"]}

    # --- inside ------------------------------------------------------------------------------------------------------

    def _find(self, args: dict[str, Any]) -> Item:
        found = next((i for i in self._open() if i["id"] == args.get("id")), None)
        if found is None:
            raise CommandError("not_found", "This suggestion no longer applies")
        return found

    def _answered(self) -> list[str]:
        saved = self.store.settings_get().get(ANSWERED)
        return [x for x in saved if isinstance(x, str)] if isinstance(saved, list) else []

    def _answer(self, item_id: str) -> None:
        self.store.settings_set({ANSWERED: [*self._answered(), item_id][-KEEP_ANSWERS:]}, by="you")

    def _open(self) -> list[Item]:
        """Every open suggestion. The best of each kind come first, so three on the card are three different things."""
        now, de, answered = self.clock(), language(self.store) == "de", set(self._answered())
        ranked = []
        for order, source in enumerate((self._waiting, self._mail_deadlines, self._invoices, self._overdue, self._renewals,
                                        self._meetings, self._due_today, self._mail_questions, self._training, self._automations)):
            fresh = [i for i in source(now, de) if i["id"] not in answered]
            ranked += [(place, order, item) for place, item in enumerate(fresh)]
        return [item for _, _, item in sorted(ranked, key=lambda r: r[:2])]

    def _tasks(self) -> list[dict[str, Any]]:
        return [t for t in self.store.read({"entity": "task"}) if t["status"] == "open"]

    def _waiting(self, now: datetime, de: bool) -> Iterator[Item]:
        year, week, _ = now.isocalendar()
        for t in self._tasks():
            since = _date(t.get("waiting_since"))
            days = (now.date() - since).days if since else 0
            if t.get("waiting") and days >= WAIT_DAYS and not t.get("run"):
                yield {"id": f"wait:{t['id']}:{year}-{week}", "icon": "clock",
                       "title": f"Nachfragen: {_short(t['waiting'], 50)}?" if de else f"Follow up: {_short(t['waiting'], 50)}?",
                       "why": f"Du wartest seit {days} Tagen. Aufgabe: {_short(t['title'])}" if de else f"You have waited {days} days. Task: {_short(t['title'])}",
                       "cta": "Entwurf vorbereiten" if de else "Prepare a draft", "do": {"prepare": {"id": t["id"], "followUp": True}}}

    def _mails(self, now: datetime) -> Iterator[dict[str, Any]]:
        """Recent mail without a task, newsletters left out."""
        linked = {t.get("thread") for t in self.store.read({"entity": "task"})}
        for m in reversed(self.store.read({"entity": "thread"})):
            received = _date(m.get("time"))
            if m["id"] in linked or (received and (now.date() - received).days > MAIL_DAYS):
                continue
            if re.search(r"newsletter|noise", json.dumps(m.get("why") or []), re.IGNORECASE) or re.search(r"no-?reply", str(m.get("from")), re.IGNORECASE):
                continue
            yield m

    def _mail_task(self, m: dict[str, Any], title: str, due: date | None) -> dict[str, Any]:
        route = str(m.get("route") or "").casefold()
        project = next((p["id"] for p in self.store.read({"entity": "project"}) if route and route in {p["id"].casefold(), p["name"].casefold()}), None)
        return {"title": title, "due": due.isoformat() if due else None, "project": project, "thread": m["id"], "src": m["src"],
                "src_label": f"{_sender(m['from'])} · {_short(m['subj'], 60)}"}

    def _mail_deadlines(self, now: datetime, de: bool) -> Iterator[Item]:
        for m in self._mails(now):
            text = f"{m.get('subj', '')}\n{html_to_markdown(m.get('body') or m.get('snip') or '')}"[:6000]
            if not _DEADLINE.search(text):
                continue
            due = deadline_in(text, now.date())
            who = _sender(m["from"])
            when = (f"Die Mail nennt den {due.day}.{due.month}. als Frist." if due else "Die Mail nennt eine Frist.") if de else (f"The mail names {due.isoformat()} as the deadline." if due else "The mail names a deadline.")
            yield {"id": f"mail:{m['id']}", "icon": "inbox", "title": f"Aufgabe aus der Mail von {_short(who, 40)}?" if de else f"Make a task from {_short(who, 40)}’s mail?",
                   "why": f"„{_short(m['subj'], 60)}“. {when}" if de else f"“{_short(m['subj'], 60)}”. {when}",
                   "cta": "Aufgabe anlegen" if de else "Add task", "do": {"task": self._mail_task(m, _short(m["subj"], 120) or who, due)}}

    def _mail_questions(self, now: datetime, de: bool) -> Iterator[Item]:
        for m in self._mails(now):
            if not m.get("unread") or m.get("draft") or "direct question" not in json.dumps(m.get("why") or []).lower():
                continue
            who = _short(_sender(m["from"]), 40)
            yield {"id": f"reply:{m['id']}", "icon": "reply", "title": f"{who} antworten?" if de else f"Reply to {who}?",
                   "why": f"„{_short(m['subj'], 60)}“ enthält eine Frage an dich." if de else f"“{_short(m['subj'], 60)}” asks you something.",
                   "cta": "Aufgabe anlegen" if de else "Add task",
                   "do": {"task": self._mail_task(m, f"{who} antworten: {_short(m['subj'], 80)}" if de else f"Reply to {who}: {_short(m['subj'], 80)}", None)}}

    def _invoices(self, _now: datetime, de: bool) -> Iterator[Item]:
        for i in self.store.read({"entity": "invoice"}):
            if i["status"] != "review":
                continue
            amount = f"{i['amt']:.2f} €".replace(".", ",") if de else f"€{i['amt']:.2f}"
            yield {"id": f"inv:{i['id']}", "icon": "wallet", "title": f"Rechnung von {_short(i['vendor'], 40)} einplanen?" if de else f"Schedule the {_short(i['vendor'], 40)} invoice?",
                   "why": f"{amount}, noch nicht geprüft." if de else f"{amount}, not reviewed yet.", "cta": "Aufgabe anlegen" if de else "Add task",
                   "do": {"task": {"title": f"Rechnung von {i['vendor']} prüfen ({amount})" if de else f"Review the {i['vendor']} invoice ({amount})",
                                   "due": due.isoformat() if (due := _date(i.get("due"))) else None}}}

    def _overdue(self, now: datetime, de: bool) -> Iterator[Item]:
        today = now.date()
        for t in sorted(self._tasks(), key=lambda t: t.get("due") or "9"):
            due = _date(t.get("due"))
            if due and due < today and not t.get("waiting"):
                yield {"id": f"late:{t['id']}:{due.isoformat()}", "icon": "calendar", "title": f"„{_short(t['title'], 50)}“ auf heute legen?" if de else f"Move “{_short(t['title'], 50)}” to today?",
                       "why": f"War am {due.day}.{due.month}. fällig." if de else f"Was due on {due.isoformat()}.", "cta": "Auf heute legen" if de else "Move to today",
                       "do": {"id": t["id"], "due": today.isoformat()}}

    def _renewals(self, now: datetime, de: bool) -> Iterator[Item]:
        for s in self.store.read({"entity": "subscription"}):
            due = _date(s.get("next"))
            days = (due - now.date()).days if due else -1
            if not 0 <= days <= RENEWAL_DAYS:
                continue
            when = ("heute" if days == 0 else "morgen" if days == 1 else f"in {days} Tagen") if de else ("today" if days == 0 else "tomorrow" if days == 1 else f"in {days} days")
            yield {"id": f"sub:{s['id']}:{due.isoformat()}", "icon": "repeat", "title": f"{_short(s['n'], 40)} behalten oder kündigen?" if de else f"Keep or cancel {_short(s['n'], 40)}?",
                   "why": f"Das Abo verlängert sich {when}." if de else f"The subscription renews {when}.", "cta": "Aufgabe anlegen" if de else "Add task",
                   "do": {"task": {"title": f"{s['n']} behalten oder kündigen" if de else f"Keep or cancel {s['n']}", "due": max(now.date(), due - timedelta(days=1)).isoformat()}}}

    def _meetings(self, now: datetime, de: bool) -> Iterator[Item]:
        """Meetings with other people today (still ahead) or tomorrow that have no notes yet."""
        for offset in (0, 1):
            day = now.date() + timedelta(days=offset)
            for e in sorted(self.store.read({"entity": "event"}), key=lambda e: e["start"]):
                if e["day"] != day.weekday() or not (e.get("rep") or e["wk"] == calendar_week(day)) or e.get("prep") or e["att"] < 1:
                    continue
                if offset == 0 and e["start"] <= now.hour + now.minute / 60:
                    continue
                at = f"{int(e['start']):02d}:{round(e['start'] % 1 * 60):02d}"
                word = ("heute", "morgen")[offset] if de else ("today", "tomorrow")[offset]
                head = f"Bereite mich auf den Termin „{e['title']}“ vor ({day.isoformat()}, {at} Uhr). Fasse zusammen, was ich dazu wissen muss, und nenne offene Punkte." if de else f"Prepare me for the meeting “{e['title']}” ({day.isoformat()}, {at}). Sum up what I need to know and list the open points."
                yield {"id": f"prep:{e['id']}:{day.isoformat()}", "icon": "calendar", "title": f"Auf „{_short(e['title'], 50)}“ vorbereiten?" if de else f"Prepare for “{_short(e['title'], 50)}”?",
                       "why": f"Der Termin ist {word} um {at} Uhr, Notizen gibt es noch keine." if de else f"It is {word} at {at} and has no notes yet.",
                       "cta": "Vorbereiten" if de else "Prepare", "do": {"chat": f"{head}\n\n{RULES['de' if de else 'en']}"}}

    def _due_today(self, now: datetime, de: bool) -> Iterator[Item]:
        for t in self._tasks():
            if t.get("due") == now.date().isoformat() and not t.get("run") and not t.get("waiting"):
                yield {"id": f"help:{t['id']}:{t['due']}", "icon": "sparkles", "title": f"„{_short(t['title'], 50)}“ vorbereiten?" if de else f"Prepare “{_short(t['title'], 50)}”?",
                       "why": "Heute fällig. Tandem kann den ersten Entwurf übernehmen." if de else "Due today. Tandem can write the first draft.",
                       "cta": "Vorbereiten" if de else "Prepare", "do": {"prepare": {"id": t["id"]}}}

    def _training(self, now: datetime, de: bool) -> Iterator[Item]:
        goals = next(iter(self.store.read({"entity": "fitness_goals", "id": "week"})), None)
        today = now.date()
        monday = today - timedelta(days=today.weekday())
        week = [w for w in self.store.read({"entity": "workout"}) if (d := _date(w.get("date"))) and monday <= d < monday + timedelta(days=7)]
        done = sum(1 for w in week if w["done"])
        if not goals or done >= goals["sessions"] or any(not w["done"] and _date(w["date"]) >= today for w in week):
            return
        yield {"id": f"train:{monday.isoformat()}", "icon": "dumbbell", "title": "Noch ein Training für diese Woche planen?" if de else "Plan another workout this week?",
               "why": f"{done} von {goals['sessions']} geschafft, bis Sonntag ist nichts geplant." if de else f"{done} of {goals['sessions']} done, nothing planned until Sunday.",
               "cta": "Fitness öffnen" if de else "Open Fitness", "do": {"go": "fitness"}}

    def _automations(self, _now: datetime, de: bool) -> Iterator[Item]:
        for s in self.store.read({"entity": "automation_suggestion"}):
            yield {"id": f"auto:{s['id']}", "icon": "zap", "title": s["title"], "why": s["why"], "automation": s["id"],
                   "cta": "Einrichten" if de else "Set up", "do": {"automation": s["id"]}}
