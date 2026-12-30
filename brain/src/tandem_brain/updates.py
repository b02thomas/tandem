"""Updates (Phase 3 M23, CONTRACTS §22): what happened, by area, in the existing `notification` entity.

An update never changes anything. Its follow-up action either prepares an approval card (through the normal card
path) or names a page. Every producer writes under a fixed id, so running it twice (a second sync, the hourly tick
after a restart) leaves one row; `updates.act` is idempotent the same way: one card per update.
"""

from __future__ import annotations

import logging
import hashlib
import re
from collections.abc import Callable
from datetime import date, datetime, timedelta
from typing import Any

from tandem_brain.calc.calendar import calendar_week
from tandem_brain.calc.training import goals_reached, weekly_training_stats
from tandem_brain.errors import CommandError
from tandem_brain.fitness import validate_plan
from tandem_brain.store import Store

log = logging.getLogger(__name__)

AREAS = ("system", "newsletter", "health", "fitness", "finance", "agents")  # also the Mission Control order (§22)
ROUTE = "updates"
TICK = timedelta(hours=1)
THRESHOLD = "fitness.recovery_threshold"
DEFAULT_THRESHOLD = 50
RETENTION_KEY = "updates.retention_days"
ALLOWED_RETENTION_DAYS = (2, 3, 7)
DEFAULT_RETENTION_DAYS = 3
REMINDER_TOOL = "updates.reminder"
WEEK_REVIEW = (6, 20)  # Sunday 20:00
RENEWAL_DAYS = 7
CYCLES = ("mo", "yr")  # subscription cycles the Finance page knows


def rank_updates(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Unread updates for Mission Control: by area (system first), then newest first. Pure; rows without an area
    (old bell entries) are not updates."""
    unread = [row for row in rows if row.get("area") in AREAS and not row.get("read")]
    unread.sort(key=lambda row: str(row.get("created_at") or ""), reverse=True)
    return sorted(unread, key=lambda row: AREAS.index(row["area"]))


def _slug(text: str, limit: int = 60) -> str:
    clean = re.sub(r"[^A-Za-z0-9_-]+", "-", text)
    if clean == text and len(clean) <= limit:
        return clean
    return clean[:limit - 17] + "-" + hashlib.sha256(text.encode()).hexdigest()[:16]


def _uid(key: str) -> str:
    """An update's id: at most 60 safe characters, so its card `upd-<id>` needs no further cut and the UI
    (ui/updates-contract.js) computes the same card id."""
    return "upd_" + _slug(key, 56)


class Updates:
    def __init__(self, store: Store, cards: Any = None, *, clock: Callable[[], datetime] | None = None):
        self.store = store
        self.cards = cards
        self.clock = clock or (lambda: datetime.now().astimezone())

    # --- commands (§22) ------------------------------------------------------------------------------------------

    def commands(self) -> dict[str, Any]:
        return {
            "updates.list": self.list,
            "updates.read": self.read,
            "updates.read_all": self.read_all,
            "updates.act": self.act,
            "updates.remove": self.remove,
            "updates.cleanup": self.cleanup,
            "updates.get_retention": lambda _args: {"days": self.retention_days(), "allowed": list(ALLOWED_RETENTION_DAYS)},
            "updates.set_retention": self.set_retention,
        }

    def retention_days(self) -> int:
        val = self.store.settings_get().get(RETENTION_KEY, DEFAULT_RETENTION_DAYS)
        try:
            days = int(val)
        except (TypeError, ValueError):
            return DEFAULT_RETENTION_DAYS
        return days if days in ALLOWED_RETENTION_DAYS else DEFAULT_RETENTION_DAYS

    def set_retention(self, args: dict[str, Any]) -> dict[str, Any]:
        try:
            days = int((args or {}).get("days"))
        except (TypeError, ValueError):
            raise CommandError("bad_args", f"days must be one of {ALLOWED_RETENTION_DAYS}") from None
        if days not in ALLOWED_RETENTION_DAYS:
            raise CommandError("bad_args", f"days must be one of {ALLOWED_RETENTION_DAYS}")
        self.store.settings_set({RETENTION_KEY: days}, by="you")
        pruned = self.prune_expired()
        return {"days": days, "pruned": pruned}

    def prune_expired(self, *, days: int | None = None) -> int:
        """Delete non-critical updates older than the configured retention period (2, 3 or 7 days)."""
        ttl = days if isinstance(days, int) and days > 0 else self.retention_days()
        cutoff = self.clock() - timedelta(days=ttl)
        removed = 0
        for row in self.store.read({"entity": "notification"}):
            if row.get("area") not in AREAS or row.get("pinned"):
                continue
            raw_ts = str(row.get("created_at") or "").strip()
            if not raw_ts:
                continue
            try:
                created = datetime.fromisoformat(raw_ts)
                if created.tzinfo is None:
                    created = created.replace(tzinfo=cutoff.tzinfo)
            except ValueError:
                continue
            if created < cutoff:
                self.store.apply({"entity": "notification", "op": "delete", "id": row["id"]}, by="system")
                removed += 1
        return removed

    def remove(self, args: dict[str, Any]) -> dict[str, Any]:
        row = self._row(args.get("id"))
        self.store.apply({"entity": "notification", "op": "delete", "id": row["id"]}, by="you")
        return {"id": row["id"], "removed": True}

    def cleanup(self, _args: dict[str, Any] | None = None) -> dict[str, Any]:
        """Remove expired and already-read updates immediately."""
        removed = self.prune_expired()
        for row in self.list({}):
            if row.get("read") and not row.get("pinned"):
                self.store.apply({"entity": "notification", "op": "delete", "id": row["id"]}, by="you")
                removed += 1
        return {"removed": removed}

    def list(self, args: dict[str, Any]) -> list[dict[str, Any]]:
        area = self._area(args.get("area"))
        rows = [row for row in self.store.read({"entity": "notification"}) if row.get("area") in AREAS]
        if area:
            rows = [row for row in rows if row["area"] == area]
        if args.get("unread_only"):
            rows = [row for row in rows if not row.get("read")]
        return sorted(rows, key=lambda row: str(row.get("created_at") or ""), reverse=True)

    def read(self, args: dict[str, Any]) -> dict[str, Any]:
        row = self._row(args.get("id"))
        if not row.get("read"):
            self.store.apply({"entity": "notification", "op": "update", "id": row["id"], "data": {"read": True}}, by="you")
        return {"id": row["id"], "read": True}

    def read_all(self, args: dict[str, Any]) -> dict[str, Any]:
        rows = self.list({"area": args.get("area"), "unread_only": True})
        for row in rows:
            self.store.apply({"entity": "notification", "op": "update", "id": row["id"], "data": {"read": True}}, by="you")
        return {"read": len(rows)}

    def act(self, args: dict[str, Any]) -> dict[str, Any]:
        """Runs the update's follow-up: a card is prepared (once per update) or a page is named. Nothing else."""
        row = self._row(args.get("id"))
        action = row.get("action") if isinstance(row.get("action"), dict) else None
        if not action:
            raise CommandError("bad_args", "This update has no follow-up")
        if action.get("kind") == "go":
            out: dict[str, Any] = {"go": action.get("go") or row.get("go") or "updates"}
            if action.get("agent"):
                out["agent"] = action["agent"]
            return out
        if action.get("kind") != "card" or self.cards is None:
            raise CommandError("bad_args", "Unknown follow-up")
        card_id = "upd-" + _slug(row["id"])
        if self.store.read({"entity": "card", "id": card_id}):
            return {"card": card_id, "created": False}
        payload = action.get("payload") if isinstance(action.get("payload"), dict) else {}
        self.cards.prepare({**payload, "id": card_id, "kind": action.get("card_kind") or "action", "app": "tandem"})
        return {"card": card_id, "created": True}

    # --- producers -----------------------------------------------------------------------------------------------

    def post(self, key: str, kind: str, area: str, title: str, body: str = "", *, action: dict[str, Any] | None = None,
             go: str = "updates", read: bool = False, bullets: list[dict[str, str]] | None = None,
             edition: dict[str, Any] | None = None) -> str:
        """Writes the update `key` once; a second call with the same key updates its text and keeps its read state."""
        now = self.clock()
        data: dict[str, Any] = {"kind": kind, "area": area, "title": title[:120], "body": body[:240], "time": now.strftime("%H:%M"),
                                "go": go, "action": action}
        if bullets is not None:
            data["bullets"] = list(bullets)[:3]
        if edition is not None:
            data["edition"] = edition
        uid = _uid(key)
        existing = self.store.read({"entity": "notification", "id": uid})
        if existing:
            if any(existing[0].get(k) != v for k, v in data.items() if k != "time"):  # the hourly tick rewrites nothing
                self.store.apply({"entity": "notification", "op": "update", "id": uid, "data": data}, by="system")
        else:
            self.store.apply({"entity": "notification", "op": "insert", "data": {
                **data, "id": uid, "read": read, "created_at": now.isoformat(timespec="seconds")}}, by="system")
        return uid

    def synced(self, source: dict[str, Any]) -> None:
        """After every successful wearable sync: `day_synced` (counted, silent) and, once a day, `recovery`."""
        today = self.clock().date().isoformat()
        uid = _uid(f"synced-{source['id']}-{today}")
        count = int((self.store.read({"entity": "notification", "id": uid}) or [{}])[0].get("body", "0").split(" ")[0] or 0) + 1
        self.post(f"synced-{source['id']}-{today}", "day_synced", "health", f"{source['label']} synced",
                  f"{count} sync{'s' if count > 1 else ''} today", go="health", read=True)
        self._recovery(today)

    def sync_failed(self, source: dict[str, Any], message: str) -> None:
        self.post(f"syncfail-{source['id']}-{self.clock().date().isoformat()}", "sync_failed", "system",
                  f"{source['label']} stopped syncing", f"The last syncs failed: {message}",
                  action={"label": "Reconnect", "kind": "go", "go": "apps"}, go="apps")

    def on_run_event(self, event: dict[str, Any]) -> None:
        """`run_done` when an agent other than main ends a run (chat with main is not an update)."""
        if event.get("kind") != "result" or not event.get("runId") or event.get("agent") in (None, "main"):
            return
        data = event.get("data") if isinstance(event.get("data"), dict) else {}
        if data.get("status") == "cancelled":
            return
        agent = str(event["agent"])
        failed = bool(data.get("error")) or data.get("status") in ("failed", "blocked")
        name = (self.store.read({"entity": "agent", "id": agent}) or [{"name": agent}])[0].get("name") or agent
        raw_body = str(data.get("error") or data.get("text") or "")
        body = re.sub(r"\s+", " ", re.sub(r"[*_`#>~]+", "", raw_body)).strip()
        self.post(f"run-{event['runId']}", "run_done", "agents", f"{name} {'did not finish' if failed else 'finished'}",
                  body, action={"label": "Open chat", "kind": "go", "go": "chat", "agent": agent}, go="chat")

    def on_store_change(self, event: dict[str, Any]) -> None:
        if event.get("entity") in ("workout", "fitness_goals"):
            try:
                self._goal_check()
            except Exception:  # a producer never breaks the write that triggered it
                log.exception("goal check failed")

    async def route(self, _payload: Any = None) -> None:
        """The hourly tick: Sunday review, month summary, renewals, goals. Every one is idempotent by its id."""
        now = self.clock()
        steps = {"prune": self.prune_expired, "week_review": lambda: self._week_review(now), "month_summary": lambda: self._month_summary(now),
                 "renewals": lambda: self._renewals(now), "goals": self._goal_check}
        for name, step in steps.items():
            try:
                step()
            except Exception:  # one broken producer must not stop the others
                log.exception("updates tick: %s failed", name)

    # --- the producers' rules ------------------------------------------------------------------------------------

    def _threshold(self) -> int:
        value = self.store.settings_get().get(THRESHOLD, DEFAULT_THRESHOLD)
        return value if isinstance(value, int) and 0 < value <= 100 else DEFAULT_THRESHOLD

    def _recovery(self, today: str) -> None:
        uid = _uid(f"recovery-{today}")
        if self.store.read({"entity": "notification", "id": uid}):
            return
        days = [d for d in self.store.read({"entity": "health_daily"}) if d.get("date") == today and d.get("readiness") is not None]
        if not days:
            return
        readiness, threshold = int(days[0]["readiness"]), self._threshold()
        planned = [w for w in self.store.read({"entity": "workout"}) if w.get("date") == today and not w.get("done")]
        action = None
        if readiness < threshold and planned:
            w = planned[0]
            lighter = max(10, int(w["dur"]) // 2)
            action = {"label": "Make today lighter", "kind": "card", "card_kind": "plan_adjust", "payload": {
                "title": "Lighter session today?", "agent": "fitness-coach", "cta": "Make it lighter", "tool": "fitness.adjust",
                "why": f"Readiness is {readiness} %, under your {threshold} % threshold.",
                "fields": {"workout": w["id"], "from": f"{w['title']} · {w['dur']} min", "to": f"Easy {w['sport']} · {lighter} min",
                           "dur": lighter, "reason": f"Readiness {readiness} %"}}}
        self.post(f"recovery-{today}", "recovery", "health", f"Readiness {readiness} %",
                  "Under your threshold. A lighter session is ready to prepare." if action else "Train as planned.",
                  action=action, go="health")

    def _week(self, today: date) -> tuple[date, list[dict[str, Any]]]:
        monday = today - timedelta(days=today.weekday())
        days = {(monday + timedelta(days=i)).isoformat() for i in range(7)}
        return monday, [w for w in self.store.read({"entity": "workout"}) if w.get("date") in days]

    def _goal_check(self) -> None:
        today = self.clock().date()
        goals = (self.store.read({"entity": "fitness_goals", "id": "week"}) or [None])[0]
        monday, workouts = self._week(today)
        if "sessions" not in goals_reached(weekly_training_stats([w for w in workouts if w.get("done")]), goals):
            return
        key = f"goal-{monday.isoformat()}"
        if not self.store.read({"entity": "notification", "id": _uid(key)}):
            self.post(key, "goal_reached", "fitness", "Weekly goal reached", f"{goals['sessions']} sessions this week.", go="fitness")

    def _week_review(self, now: datetime) -> None:
        if (now.weekday(), now.hour) < WEEK_REVIEW or now.weekday() != WEEK_REVIEW[0]:
            return
        monday, workouts = self._week(now.date())
        stats = weekly_training_stats([w for w in workouts if w.get("done")])
        planned = []  # only this week's plan rows (synced activities are not a plan) that pass the plan check alone
        for w in sorted((w for w in workouts if str(w.get("id", "")).startswith("plan:")), key=lambda w: w.get("day", -1)):
            entry = {"day": w.get("day"), "sport": w.get("sport"), "title": w.get("title"), "dur": w.get("dur")}
            try:
                planned.extend(validate_plan({"days": [entry]}))
            except ValueError:
                continue
        action = None
        if planned:
            nxt = (monday + timedelta(days=7)).isoformat()
            action = {"label": "Plan next week", "kind": "card", "card_kind": "workout_plan", "payload": {
                "title": "Next week's plan", "agent": "fitness-coach", "cta": "Accept", "tool": "fitness.plan",
                "why": "The same sessions as this week; change any day before you accept.",
                "fields": {"week": nxt, "personalised": True,
                           "days": planned}}}
        self.post(f"week-{monday.isoformat()}", "week_review", "fitness", "Your week in review",
                  f"{stats['sessions']} sessions · {stats['total_min']} min · {stats['total_km']} km", action=action, go="fitness")

    def _month_summary(self, now: datetime) -> None:
        if now.day != 1:
            return
        last = (now.date() - timedelta(days=1)).strftime("%Y-%m")
        month = (self.store.read({"entity": "finance_month", "id": last}) or [{}])[0]
        body = f"Income {month.get('income', 0)} € · expenses {month.get('expense') or 0} €" if month else "No totals recorded."
        self.post(f"month-{last}", "month_summary", "finance", f"{last} summary", body,
                  action={"label": "Open export", "kind": "go", "go": "finance"}, go="finance")

    def _renewals(self, now: datetime) -> None:
        today = now.date()
        for sub in self.store.read({"entity": "subscription"}):
            try:
                due = date.fromisoformat(str(sub.get("next")))
            except ValueError:
                continue
            if not 0 <= (due - today).days <= RENEWAL_DAYS:
                continue
            remind = max(today, due - timedelta(days=1)).isoformat()
            self.post(f"renew-{sub['id']}-{due.isoformat()}", "renewal", "finance", f"{sub['n']} renews {due.strftime('%d %b')}",
                      f"{sub['price']} € · {sub['cyc']}", go="finance", action={"label": "Remind me to cancel", "kind": "card", "card_kind": "shift", "payload": {
                          "title": f"Reminder: cancel {sub['n']}?", "cta": "Add reminder", "tool": REMINDER_TOOL,
                          "why": f"{sub['n']} renews on {due.isoformat()}. A calendar reminder the day before.",
                          "fields": {"events": [{"date": remind, "title": f"Cancel {sub['n']}?", "dur": 15}]}}})

    # --- approved cards of this module --------------------------------------------------------------------------

    def on_card(self, card: dict[str, Any]) -> dict[str, Any] | None:
        fields = card.get("fields") if isinstance(card.get("fields"), dict) else {}
        if card.get("run"):  # a card an agent run waits on goes back to that run
            return None
        if card.get("kind") == "plan_adjust":
            source = self._source(card)
            if source is None:
                return None
            fields = source  # what the brain wrote into the update, not what the card carries
            rows = self.store.read({"entity": "workout", "id": fields.get("workout")}) if fields.get("workout") else []
            if not rows or not isinstance(fields.get("dur"), int):
                raise CommandError("bad_card", "The workout of this card is gone")
            if rows[0].get("done"):
                raise CommandError("bad_card", "The workout is already complete")
            if rows[0].get("date") != self.clock().date().isoformat() or not 10 <= fields["dur"] < int(rows[0].get("dur") or 0):
                raise CommandError("bad_card", "Only today's workout can be made shorter")
            sport = rows[0]["sport"]
            self.store.apply({"entity": "workout", "op": "update", "id": rows[0]["id"],
                              "data": {"dur": fields["dur"], "title": f"Easy {sport}"}}, by="you")
            return {"status": "adjusted", "workout": rows[0]["id"]}
        if card.get("kind") == "subscription_add":
            try:
                data = {"n": str(fields["name"]).strip()[:80], "price": float(fields["price"]), "cyc": fields["cycle"],
                        "next": date.fromisoformat(str(fields["next"])).isoformat()}
                if not data["n"] or not 0 <= data["price"] < 1e6 or data["cyc"] not in CYCLES:
                    raise ValueError
            except (KeyError, TypeError, ValueError):
                raise CommandError("bad_card", "The subscription needs a name, a price, a cycle (mo or yr) and a renewal date") from None
            self.store.apply({"entity": "subscription", "op": "insert", "data": {"id": "sub_" + _slug(card["id"]), **data}}, by="you")
            return {"status": "added"}
        if card.get("kind") == "shift" and card.get("tool") == REMINDER_TOOL:
            for event in fields.get("events") or []:
                try:
                    when = date.fromisoformat(str(event["date"]))
                except (KeyError, TypeError, ValueError):
                    raise CommandError("bad_card", "A reminder needs a date") from None
                self.store.apply({"entity": "event", "op": "insert", "data": {
                    "id": "rem_" + _slug(card["id"] + "-" + event["date"]), "att": 0, "src": "tandem", "hopTo": [],
                    "wk": calendar_week(when), "day": when.weekday(), "start": 9.0, "dur": 0.25,
                    "title": str(event["title"])[:80], "cat": "admin"}}, by="you")
            return {"status": "added"}
        return None

    # --- helpers ---------------------------------------------------------------------------------------------------

    def _source(self, card: dict[str, Any]) -> dict[str, Any] | None:
        """The fields of the update whose follow-up prepared `card` (its id is `upd-<update id>`), else None."""
        for row in self.store.read({"entity": "notification"}):
            action = row.get("action") if isinstance(row.get("action"), dict) else {}
            if action.get("kind") == "card" and card.get("id") == "upd-" + _slug(row["id"]):
                payload = action.get("payload") if isinstance(action.get("payload"), dict) else {}
                return payload.get("fields") if isinstance(payload.get("fields"), dict) else {}
        return None

    @staticmethod
    def _area(value: Any) -> str | None:
        if value in (None, "", "all"):
            return None
        if value not in AREAS:
            raise CommandError("bad_args", f"area must be one of {', '.join(AREAS)}")
        return value

    def _row(self, uid: Any) -> dict[str, Any]:
        rows = self.store.read({"entity": "notification", "id": uid}) if isinstance(uid, str) and uid else []
        if not rows or rows[0].get("area") not in AREAS:
            raise CommandError("not_found", f"No update {uid!r}")
        return rows[0]
