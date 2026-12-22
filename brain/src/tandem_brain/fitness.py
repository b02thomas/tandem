"""First-run fitness setup (Phase 3 M21, CONTRACTS §20, decision A1): the code computes the week's goals, the fitness
coach proposes the week plan as a `workout_plan` card, and only its approval creates workouts; calendar blocks need a
second card of their own."""

from __future__ import annotations

import asyncio
import json
import logging
import re
import shutil
import uuid
from datetime import date, timedelta
from pathlib import Path
from typing import Any, Callable

from tandem_brain.calc.calendar import calendar_week
from tandem_brain.calc.nutrition import bmr_mifflin_st_jeor
from tandem_brain.calc.training import GOALS, LEVELS, weekly_goals
from tandem_brain.errors import CommandError

log = logging.getLogger(__name__)

SPORTS = ("strength", "run", "cycling", "swim", "team", "mobility", "custom")
PROFILE_GOAL = {"build": "bulk", "endurance": "maintain", "lose": "cut", "health": "maintain"}
CALORIE_ADJUST = {"cut": -400, "maintain": 0, "bulk": 300}  # as ui/pages/fitness.js calc()
COACH = "fitness-coach"
CALENDAR_TOOL = "fitness.calendar"  # marks the calendar card this module issues
WORKOUT_HOUR = 18.0  # calendar blocks start at 18:00 until the user moves them
DEFAULTS = "defaults.json"
COACH_TIMEOUT = 120  # seconds the coach may take before the template plan is used
SEXES = {"m": "m", "male": "m", "f": "f", "female": "f"}


def validate_plan(value: Any) -> list[dict[str, Any]]:
    """The skill's answer (CONTRACTS §20): {days: [{day 0-6, sport, title, dur 10-240, ex?}]}, one entry per day.
    Raises ValueError for anything else; the brain never stores a plan it did not check."""
    days = value.get("days") if isinstance(value, dict) else None
    if not isinstance(days, list) or not 1 <= len(days) <= 7:
        raise ValueError("days must list 1 to 7 sessions")
    plan, seen = [], set()
    for item in days:
        if not isinstance(item, dict):
            raise ValueError("every day is an object")
        day, sport, title, dur = item.get("day"), item.get("sport"), item.get("title"), item.get("dur")
        if type(day) is not int or not 0 <= day <= 6 or day in seen:  # a bool is no weekday
            raise ValueError("day is a weekday 0-6, each once")
        if sport not in SPORTS or not isinstance(title, str) or not title.strip() or len(title) > 80:
            raise ValueError("sport or title is invalid")
        if not isinstance(dur, int) or not 10 <= dur <= 240:
            raise ValueError("dur is 10 to 240 minutes")
        entry = {"day": day, "sport": sport, "title": title.strip(), "dur": dur}
        if item.get("ex") is not None:
            if not isinstance(item["ex"], list) or not all(
                isinstance(row, list) and 4 <= len(row) <= 6 and isinstance(row[0], str)
                and all(type(n) in (int, float) and 0 <= n < float("inf") for n in row[1:])
                for row in item["ex"]
            ):
                raise ValueError("exercise rows need a name, sets, reps and weight")
            entry["ex"] = item["ex"]
        seen.add(day)
        plan.append(entry)
    return sorted(plan, key=lambda entry: entry["day"])


def _json_in(text: str) -> Any:
    """The JSON object in a model's answer (a fenced block or the bare object)."""
    fenced = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text or "", re.DOTALL)
    raw = fenced.group(1) if fenced else (text or "")[(text or "").find("{"):(text or "").rfind("}") + 1]
    return json.loads(raw)


class Fitness:
    def __init__(self, home: str | Path, store: Any, cards: Any, *, start_run: Callable[..., Any] | None = None,
                 today: Callable[[], date] = date.today):
        self.home = Path(home).expanduser()
        self.store, self.cards, self.start_run, self.today = store, cards, start_run, today
        self._tasks: set[asyncio.Task] = set()

    def commands(self) -> dict[str, Callable[[dict[str, Any]], Any]]:
        return {"fitness.setup": self.setup}

    # --- fitness.setup ----------------------------------------------------------------------------------------------

    async def setup(self, args: dict[str, Any]) -> dict[str, Any]:
        answers = self._answers(args)
        profile = answers["profile"]
        goal = PROFILE_GOAL[answers["goal"]]
        calories = bmr_mifflin_st_jeor(weight_kg=profile["weight"], height_cm=profile["h"], age=profile["age"],
                                       sex=profile["sex"]) * answers["act"] + CALORIE_ADJUST[goal]
        goals = weekly_goals(answers["goal"], answers["sports"], answers["days"], answers["minutes"], answers["level"],
                             weight_kg=profile["weight"], calories=calories)
        self._upsert("fitness_profile", "me", {"sex": profile["sex"], "age": profile["age"], "h": profile["h"],
                                               "act": answers["act"], "goal": goal})
        self._add_weight(profile["weight"])
        self._upsert("fitness_goals", "week", goals)
        if answers["days"]:
            task = asyncio.get_running_loop().create_task(self._propose(answers))
            self._tasks.add(task)
            task.add_done_callback(self._tasks.discard)
        return {"goals": goals, "plan": "preparing" if answers["days"] else "none"}

    async def drain(self) -> None:
        while self._tasks:
            await asyncio.gather(*list(self._tasks), return_exceptions=True)

    def _answers(self, args: dict[str, Any]) -> dict[str, Any]:
        goal, level = args.get("goal"), args.get("level")
        if goal not in GOALS or level not in LEVELS:
            raise CommandError("bad_args", f"goal is one of {', '.join(GOALS)}; level one of {', '.join(LEVELS)}")
        days, sports = args.get("days") or [], args.get("sports") or []
        if not isinstance(days, list) or any(type(d) is not int or not 0 <= d <= 6 for d in days):
            raise CommandError("bad_args", "days are weekdays 0-6")
        if not isinstance(sports, list) or any(s not in SPORTS for s in sports):
            raise CommandError("bad_args", f"sports are some of {', '.join(SPORTS)}")
        profile = args.get("profile") or {}
        if not isinstance(profile, dict) or str(profile.get("sex", "m")).lower() not in SEXES:
            raise CommandError("bad_args", "profile is an object with sex m or f, age, h (cm) and weight (kg)")
        try:
            clean = {"sex": SEXES[str(profile.get("sex", "m")).lower()],
                     "age": int(profile["age"]), "h": int(profile["h"]), "weight": float(profile["weight"])}
            minutes, act = int(args.get("minutes") or 45), float(args.get("act") or 1.55)
        except (KeyError, TypeError, ValueError):
            raise CommandError("bad_args", "profile needs age, h (cm) and weight (kg)") from None
        if not (10 <= clean["age"] <= 100 and 100 <= clean["h"] <= 250 and 30 <= clean["weight"] <= 300
                and 10 <= minutes <= 240 and 1.1 <= act <= 2.0):
            raise CommandError("bad_args", "age, height, weight, minutes or activity is out of range")
        return {"goal": goal, "level": level, "days": sorted(set(days)), "sports": list(dict.fromkeys(sports)),
                "minutes": minutes, "act": act, "profile": clean}

    def _upsert(self, entity: str, row_id: str, data: dict[str, Any]) -> None:
        op = "update" if self.store.read({"entity": entity, "id": row_id}) else "insert"
        change = {"entity": entity, "op": op, "data": data if op == "update" else {"id": row_id, **data}}
        if op == "update":
            change["id"] = row_id
        self.store.apply(change, by="you")

    def _add_weight(self, kg: float) -> None:
        """Into the `health` row the Health page reads (`today`, the last seven entries)."""
        rows = self.store.read({"entity": "health", "id": "today"})
        if rows:
            self.store.apply({"entity": "health", "op": "update", "id": "today",
                              "data": {"weight": [*(rows[0].get("weight") or [])[-6:], kg]}}, by="you")
        else:
            self.store.apply({"entity": "health", "op": "insert", "data": {
                "id": "today", "watch": False, "sleep7": [], "sleepDays": [], "stages": [], "bed7": [], "weight": [kg],
                "water": 0, "waterGoal": 12, "steps": 0, "mood": 0}}, by="you")

    # --- the week plan ----------------------------------------------------------------------------------------------

    async def _propose(self, answers: dict[str, Any]) -> str | None:
        plan, note = None, ""
        try:
            plan = await asyncio.wait_for(self._coach(answers), COACH_TIMEOUT)
        except Exception as error:  # no model, a failed or stuck run, an invalid answer: the fixed proposal instead
            log.info("fitness coach gave no plan: %s", error)
            note = "Template, not personalised: the fitness coach could not plan this week."
        try:
            if plan is None:
                plan = self._defaults(answers)
            today = self.today()
            # From Friday on the plan is for next week, so it does not start in the past.
            monday = today - timedelta(days=today.weekday()) + timedelta(days=7 if today.weekday() >= 4 else 0)
            # Supersede any open workout_plan cards so re-running setup does not pile up duplicate proposals.
            for existing in self.store.read({"entity": "card"}):
                if existing.get("kind") == "workout_plan" and existing.get("status") in ("open", "pending"):
                    self.cards.decide(existing["id"], "dismiss")
            return self.cards.prepare({
                "kind": "workout_plan", "app": "tandem", "agent": COACH, "cta": "Accept",
                "title": "Your week plan" if not note else "Your week plan (template)",
                "why": note or "Planned by the fitness coach from your answers; the goals were computed in code.",
                "fields": {"days": plan, "personalised": not note, "week": monday.isoformat()},
            })
        except Exception:  # a broken defaults file or card folder: logged, the setup itself already answered
            log.exception("fitness: no week plan card")
            return None

    async def _coach(self, answers: dict[str, Any]) -> list[dict[str, Any]]:
        if self.start_run is None:
            raise RuntimeError("no harness")
        self._ensure_coach()
        task = ("Skill: workout-plan. Plan this week from these answers and reply with JSON only, "
                '{"days": [{"day": 0-6, "sport": ..., "title": ..., "dur": minutes, "ex": optional}]}, '
                "one session per training day.\n" + json.dumps({k: answers[k] for k in ("goal", "level", "days", "sports", "minutes")}))
        run = await self.start_run(COACH, task)
        text = None
        async for event in run.events():
            if event.get("kind") == "result":
                data = event.get("data") or {}
                if data.get("error"):
                    raise RuntimeError(data["error"])
                text = data.get("text")
        plan = validate_plan(_json_in(text or ""))
        if {entry["day"] for entry in plan} != set(answers["days"]):
            raise ValueError("the plan does not use the chosen training days")
        return plan

    def _ensure_coach(self) -> None:
        """The coach lives in Agents/fitness-coach/, copied from Agents/templates/ the first time."""
        target = self.home / "Agents" / COACH
        source = self.home / "Agents" / "templates" / COACH
        if not target.exists() and source.is_dir():
            shutil.copytree(source, target)

    def _defaults(self, answers: dict[str, Any]) -> list[dict[str, Any]]:
        """Skills/workout-plan/defaults.json: sessions per goal, laid onto the chosen days, chosen sports first."""
        file = self.home / "Skills" / "workout-plan" / DEFAULTS
        if not file.is_file():
            from tandem_brain.workspace.onboarding import TEMPLATE_ROOT

            file = Path(TEMPLATE_ROOT) / "Skills" / "workout-plan" / DEFAULTS
        try:
            sessions = json.loads(file.read_text(encoding="utf-8"))[answers["goal"]]
        except (OSError, ValueError, KeyError, TypeError):  # the workspace copy is broken: the shipped one
            from tandem_brain.workspace.onboarding import TEMPLATE_ROOT

            sessions = json.loads((Path(TEMPLATE_ROOT) / "Skills" / "workout-plan" / DEFAULTS).read_text(encoding="utf-8"))[answers["goal"]]
        preferred = [s for s in sessions if s["sport"] in answers["sports"]] or sessions
        return [{"day": day, "sport": s["sport"], "title": s["title"], "dur": answers["minutes"]}
                for day, s in zip(answers["days"], (preferred * 7)[:len(answers["days"])])]

    # --- approvals --------------------------------------------------------------------------------------------------

    def on_card(self, card: dict[str, Any]) -> dict[str, Any] | None:
        """An approved card of this module, else None (the caller resumes a run as usual)."""
        if card.get("run"):
            return None
        if card.get("kind") == "workout_plan":
            return self._accept(card)
        if card.get("kind") == "shift" and card.get("tool") == CALENDAR_TOOL:
            return self._calendar(card)
        return None

    def _week(self, start: Any = None) -> list[date]:
        """This week, or a later week whose Monday the card names (`fields.week`, from the Sunday review §22)."""
        monday = self.today() - timedelta(days=self.today().weekday())
        try:
            given = date.fromisoformat(start) if isinstance(start, str) else None
        except ValueError:
            given = None
        if start is not None and (not given or given.weekday() != 0 or given < monday):
            raise CommandError("bad_card", "This plan needs a valid current or future week")
        if given:
            monday = given
        return [monday + timedelta(days=i) for i in range(7)]

    def _accept(self, card: dict[str, Any]) -> dict[str, Any]:
        try:
            plan = validate_plan(card.get("fields") or {})
        except ValueError as error:
            raise CommandError("bad_card", f"The week plan is not valid: {error}") from None
        week = self._week((card.get("fields") or {}).get("week"))
        completed = {row["id"] for row in self.store.read({"entity": "workout"}) if row.get("done")}
        plan = [entry for entry in plan if f"plan:{week[entry['day']].isoformat()}" not in completed
                and week[entry["day"]] >= self.today()]  # a day already past is not planned any more
        if not plan:
            raise CommandError("bad_card", "These workouts are already complete or past")
        self._upsert("workout_template", f"tpl_week_{week[0].isoformat()}", {
            "name": "Week plan", "used": week[0].isoformat(),
            "d": " · ".join(f"{('Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun')[e['day']]} {e['title']}" for e in plan)})
        for entry in plan:
            when = week[entry["day"]].isoformat()
            row = {"done": False, "day": entry["day"], "date": when, "sport": entry["sport"], "title": entry["title"],
                   "dur": entry["dur"], "ex": entry.get("ex", [])}
            self._upsert("workout", f"plan:{when}", row)
        missing = [
            e for e in plan
            if not self.store.read({"entity": "event", "id": f"fit:{week[e['day']].isoformat()}"})
        ]
        if not missing:
            return {"status": "accepted", "workouts": len(plan), "calendar_card": None}
        calendar_id = f"fit-cal-{week[0].isoformat()}"
        old = self.store.read({"entity": "card", "id": calendar_id})
        if old and old[0].get("status") == "open":  # a re-accepted plan replaces its open calendar card
            self.cards.decide(calendar_id, "dismiss")
        if old:
            calendar_id += "-" + uuid.uuid4().hex[:6]
        calendar = self.cards.prepare({
            "id": calendar_id, "kind": "shift", "app": "tandem", "agent": COACH, "tool": CALENDAR_TOOL, "cta": "Add to calendar",
            "title": f"Block {len(missing)} workouts in your calendar",
            "why": "Calendar entries are only made with their own approval (CONTRACTS §20).",
            "fields": {"events": [{"date": week[e["day"]].isoformat(), "day": e["day"], "title": e["title"], "dur": e["dur"]} for e in missing]},
        })
        return {"status": "accepted", "workouts": len(plan), "calendar_card": calendar}

    def _calendar(self, card: dict[str, Any]) -> dict[str, Any]:
        """Only dates of accepted plan workouts become events, with that workout's title and length (CONTRACTS §20)."""
        events = (card.get("fields") or {}).get("events")
        if not isinstance(events, list) or not 1 <= len(events) <= 7:
            raise CommandError("bad_card", "The calendar card lists 1 to 7 workouts")
        rows = []
        for event in events:
            day = event.get("date") if isinstance(event, dict) else None
            workout = self.store.read({"entity": "workout", "id": f"plan:{day}"}) if isinstance(day, str) else []
            if not workout:
                raise CommandError("bad_card", f"No planned workout on {day}")
            rows.append(workout[0])
        for w in rows:
            when = date.fromisoformat(w["date"])
            self._upsert("event", f"fit:{w['date']}", {
                "att": 0, "src": "tandem", "hopTo": [{"l": "Workout plan", "s": f"Fitness · {w['title']}", "go": "fitness"}],
                "wk": calendar_week(when), "day": when.weekday(), "start": WORKOUT_HOUR,
                "dur": round(int(w["dur"]) / 60, 2), "title": str(w["title"])[:80], "cat": "fitness"})
        return {"status": "added", "events": len(rows)}


def _norm_workout_title(title: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9äöüß]+", " ", str(title or "").lower())).strip()


def _is_rest_day_workout(row: dict[str, Any]) -> bool:
    dur = int(row.get("dur") or 0)
    norm = _norm_workout_title(row.get("title") or "")
    return dur <= 0 and bool(re.match(r"^(rest(\s+day)?|ruhetag|no\s+(time|workout|training))", norm))


def cleanup_workouts(store: Any, *, apply: bool = False) -> dict[str, Any]:
    """Identify (and optionally delete) 0-min rest-day workouts and duplicate sessions on the same date & sport.
    Completed workouts (`done=True`) are always kept over planned duplicates."""
    rows = list(store.read({"entity": "workout"}))
    rest_ids: list[str] = []
    duplicate_ids: list[str] = []
    missing_date_ids: list[str] = []

    kept_by_date_sport: dict[tuple[str, str], list[dict[str, Any]]] = {}
    # Sort so completed rows and `plan:` rows are evaluated first and kept over duplicates.
    ordered = sorted(
        rows,
        key=lambda r: (
            0 if r.get("done") else 1,
            0 if str(r.get("id") or "").startswith("plan:") else 1,
            str(r.get("id") or ""),
        ),
    )
    for row in ordered:
        wid = str(row.get("id") or "")
        if not row.get("date"):
            missing_date_ids.append(wid)
        if _is_rest_day_workout(row):
            rest_ids.append(wid)
            continue
        when = str(row.get("date") or f"day:{row.get('day')}")
        sport = str(row.get("sport") or "").strip().lower()
        norm = _norm_workout_title(row.get("title") or "")
        bucket = kept_by_date_sport.setdefault((when, sport), [])
        is_dup = False
        for existing in bucket:
            ex_norm = _norm_workout_title(existing.get("title") or "")
            if norm and ex_norm and (norm == ex_norm or norm.startswith(ex_norm) or ex_norm.startswith(norm)):
                is_dup = True
                break
        if is_dup and not row.get("done"):
            duplicate_ids.append(wid)
        else:
            bucket.append(row)

    to_delete = list(dict.fromkeys([*rest_ids, *duplicate_ids]))
    if apply:
        for wid in to_delete:
            store.apply({"entity": "workout", "op": "delete", "id": wid}, by="you")

    return {
        "applied": bool(apply),
        "total_workouts": len(rows),
        "rest_days": rest_ids,
        "duplicates": duplicate_ids,
        "missing_date": missing_date_ids,
        "deleted": len(to_delete) if apply else 0,
    }
