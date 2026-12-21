"""M21 (CONTRACTS §20): weekly goals computed in code, the coach's week plan as a card, approval creates workouts and
asks separately for the calendar."""

import json
import shutil
from datetime import date
from pathlib import Path

import pytest

from tandem_brain.calc.nutrition import macro_targets
from tandem_brain.calc.training import WEEKLY_TABLE, weekly_goals
from tandem_brain.cards import Cards
from tandem_brain.errors import CommandError
from tandem_brain.fitness import Fitness, validate_plan
from tandem_brain.store import Store

TEMPLATES = Path(__file__).resolve().parents[2] / "templates" / "workspace"
WEDNESDAY = date(2026, 12, 16)


# ---------- T21.1 weekly_goals ----------

@pytest.mark.parametrize(("goal", "level", "km", "vol"), [
    ("build", "beginner", 5, 6000), ("build", "intermediate", 8, 10000), ("build", "advanced", 10, 15000),
    ("endurance", "beginner", 15, 2000), ("endurance", "intermediate", 30, 3000), ("endurance", "advanced", 50, 4000),
    ("lose", "beginner", 10, 3000), ("lose", "intermediate", 20, 5000), ("lose", "advanced", 30, 7000),
    ("health", "beginner", 8, 2000), ("health", "intermediate", 15, 3000), ("health", "advanced", 25, 4000),
])
def test_the_weekly_table_per_goal_and_level(goal, level, km, vol):
    goals = weekly_goals(goal, ["run", "strength"], [0, 2, 4], 45, level, weight_kg=80, calories=2600)
    assert goals == {"sessions": 3, "min": 135, "km": km, "vol": vol,
                     "protein": macro_targets(calories=2600, weight_kg=80)["protein_g"]}
    assert len(WEEKLY_TABLE) == 12


def test_no_training_days_and_mobility_only_set_no_distance_or_volume():
    none = weekly_goals("build", ["strength", "run"], [], 60, "advanced", weight_kg=70, calories=2400)
    assert (none["sessions"], none["min"], none["km"], none["vol"]) == (0, 0, 0, 0)
    mobility = weekly_goals("health", ["mobility"], [1, 3], 30, "beginner", weight_kg=60, calories=2000)
    assert (mobility["sessions"], mobility["min"], mobility["km"], mobility["vol"]) == (2, 60, 0, 0)
    with pytest.raises(ValueError):
        weekly_goals("relax", [], [], 30, "beginner", weight_kg=60, calories=2000)


# ---------- T21.3 fitness.setup and the week plan ----------

class Run:
    def __init__(self, text=None, error=None):
        self.text, self.error = text, error

    async def events(self):
        yield {"kind": "result", "data": {"error": self.error} if self.error else {"text": self.text}}


@pytest.fixture
def home(tmp_path):
    root = tmp_path / "Tandem"
    shutil.copytree(TEMPLATES / "Agents" / "templates" / "fitness-coach", root / "Agents" / "templates" / "fitness-coach")
    shutil.copytree(TEMPLATES / "Skills" / "workout-plan", root / "Skills" / "workout-plan")
    return root


def fitness(home, tmp_path, answer=None):
    store = Store(tmp_path / "f.db")
    cards = Cards(home, store)
    started = []

    async def start_run(agent, task):
        started.append((agent, task))
        return answer

    return Fitness(home, store, cards, start_run=start_run if answer is not None else None, today=lambda: WEDNESDAY), store, cards, started


ANSWERS = {"goal": "build", "sports": ["strength", "run"], "days": [0, 2, 4], "minutes": 60, "level": "intermediate",
           "profile": {"sex": "m", "age": 30, "h": 180, "weight": 80}, "act": 1.55}
PLAN = {"days": [{"day": 0, "sport": "strength", "title": "Upper body", "dur": 60, "ex": [["Bench", 3, 8, 60]]},
                 {"day": 2, "sport": "run", "title": "Easy run", "dur": 45},
                 {"day": 4, "sport": "strength", "title": "Lower body", "dur": 60}]}


async def test_setup_writes_profile_weight_and_goals_and_the_coach_plan_becomes_a_card(home, tmp_path):
    service, store, cards, started = fitness(home, tmp_path, Run(text=f"Here you go:\n```json\n{json.dumps(PLAN)}\n```"))
    result = await service.setup(ANSWERS)
    await service.drain()
    assert result["goals"]["sessions"] == 3 and result["goals"]["min"] == 180 and result["plan"] == "preparing"
    assert store.read({"entity": "fitness_goals", "id": "week"})[0]["vol"] == 10000
    assert store.read({"entity": "fitness_profile", "id": "me"})[0]["goal"] == "bulk"
    assert store.read({"entity": "health", "id": "today"})[0]["weight"] == [80.0]
    assert started[0][0] == "fitness-coach" and (home / "Agents" / "fitness-coach" / "AGENT.md").is_file()
    [card] = [c for c in cards.list() if c["kind"] == "workout_plan"]
    assert card["fields"]["days"] == validate_plan(PLAN) and card["fields"]["personalised"] is True


@pytest.mark.parametrize("answer", [Run(text="I think three days is good."), Run(text=json.dumps({"days": [{"day": 9}]})),
                                    Run(error="model unavailable"), None])
async def test_an_invalid_answer_or_no_model_gives_the_marked_template(home, tmp_path, answer):
    service, _, cards, _ = fitness(home, tmp_path, answer)
    await service.setup(ANSWERS)
    await service.drain()
    [card] = [c for c in cards.list() if c["kind"] == "workout_plan"]
    assert card["fields"]["personalised"] is False and "template" in card["title"].lower()
    assert [d["day"] for d in card["fields"]["days"]] == [0, 2, 4]
    assert {d["sport"] for d in card["fields"]["days"]} <= {"strength", "run"}


async def test_a_plan_on_other_days_than_chosen_is_rejected(home, tmp_path):
    other = {"days": [{"day": 1, "sport": "run", "title": "Run", "dur": 30}]}
    service, _, cards, _ = fitness(home, tmp_path, Run(text=json.dumps(other)))
    await service.setup(ANSWERS)
    await service.drain()
    assert cards.list()[0]["fields"]["personalised"] is False


async def test_bad_answers_are_refused(home, tmp_path):
    service, *_ = fitness(home, tmp_path)
    for bad in ({**ANSWERS, "goal": "relax"}, {**ANSWERS, "days": [7]}, {**ANSWERS, "sports": ["chess"]},
                {**ANSWERS, "profile": {"age": 30}}):
        with pytest.raises(CommandError):
            await service.setup(bad)


async def test_accepting_creates_template_and_this_weeks_workouts_and_only_a_calendar_card(home, tmp_path):
    service, store, cards, _ = fitness(home, tmp_path, Run(text=json.dumps(PLAN)))
    await service.setup(ANSWERS)
    await service.drain()
    plan = next(c for c in cards.list() if c["kind"] == "workout_plan")
    result = service.on_card(plan)
    assert result["workouts"] == 2, "Monday is already past on Wednesday: it is not planned any more"
    workouts = sorted(store.read({"entity": "workout"}), key=lambda w: w["date"])
    assert [(w["date"], w["done"], w["sport"]) for w in workouts] == [("2026-12-16", False, "run"), ("2026-12-18", False, "strength")]
    assert len(store.read({"entity": "workout_template"})) == 1
    assert store.read({"entity": "event"}) == [], "no calendar entry without its own approval"
    calendar = next(c for c in cards.list() if c["id"] == result["calendar_card"])
    assert calendar["kind"] == "shift" and calendar["status"] == "open"
    assert service.on_card(calendar) == {"status": "added", "events": 2}
    assert sorted((e["day"], e["start"], e["cat"]) for e in store.read({"entity": "event"})) == [(2, 18.0, "fitness"), (4, 18.0, "fitness")]
    service.on_card(plan)  # approving twice keeps one workout per day, one template and one open calendar card
    assert len(store.read({"entity": "workout"})) == 2
    assert len(store.read({"entity": "workout_template"})) == 1
    assert len([c for c in cards.list() if c["kind"] == "shift" and c["status"] == "open"]) == 1


async def test_an_edited_plan_is_checked_again_and_other_cards_are_not_this_modules(home, tmp_path):
    service, *_ = fitness(home, tmp_path)
    with pytest.raises(CommandError):
        service.on_card({"kind": "workout_plan", "fields": {"days": [{"day": 0, "sport": "run", "title": "x", "dur": 5}]}})
    assert service.on_card({"kind": "shift", "tool": "calendar.move"}) is None
    assert service.on_card({"kind": "email"}) is None


def test_replan_preserves_completed_workout_and_clears_obsolete_exercises(home, tmp_path):
    service, store, _, _ = fitness(home, tmp_path)
    service.on_card({"kind": "workout_plan", "fields": PLAN})
    store.apply({"entity": "workout", "op": "update", "id": "plan:2026-12-16", "data": {"done": True}}, by="you")
    service.on_card({"kind": "workout_plan", "fields": {"days": [
        {"day": day, "sport": "cycling", "title": "Ride", "dur": 30} for day in (2, 4)]}})
    rows = {r["date"]: r for r in store.read({"entity": "workout"})}
    assert rows["2026-12-16"]["done"] and rows["2026-12-16"]["sport"] == "run"
    assert rows["2026-12-18"]["sport"] == "cycling" and not rows["2026-12-18"].get("ex")


def test_plan_rejects_non_tabular_exercises():
    with pytest.raises(ValueError):
        validate_plan({"days": [{**PLAN["days"][0], "ex": [{"name": "Bench"}]}]})


async def test_calendar_card_writes_only_accepted_workouts_and_run_cards_go_back_to_their_run(home, tmp_path):
    """M22 review: the calendar card's own dates, titles and lengths are not trusted; a card a run waits on is the run's."""
    service, store, *_ = fitness(home, tmp_path)
    service.on_card({"kind": "workout_plan", "fields": PLAN})
    forged = {"kind": "shift", "tool": "fitness.calendar", "fields": {"events": [{"date": "1999-01-01", "title": "x", "dur": 99999}]}}
    with pytest.raises(CommandError):
        service.on_card(forged)
    service.on_card({**forged, "fields": {"events": [{"date": "2026-12-16", "title": "<b>other</b>", "dur": -60}]}})
    [event] = store.read({"entity": "event"})
    assert (event["day"], event["dur"], event["title"]) == (2, round(PLAN["days"][1]["dur"] / 60, 2), PLAN["days"][1]["title"])
    assert service.on_card({"kind": "workout_plan", "run": "r1", "fields": PLAN}) is None


async def test_profile_and_days_reject_wrong_types(home, tmp_path):
    service, *_ = fitness(home, tmp_path)
    for bad in ({**ANSWERS, "profile": [1]}, {**ANSWERS, "profile": {**ANSWERS["profile"], "sex": None}}, {**ANSWERS, "days": [True]}):
        with pytest.raises(CommandError):
            await service.setup(bad)
    with pytest.raises(ValueError):
        validate_plan({"days": [{**PLAN["days"][0], "day": True}]})


async def test_re_running_setup_supersedes_open_workout_plan_cards(home, tmp_path):
    service, _, cards, _ = fitness(home, tmp_path, Run(text=json.dumps(PLAN)))
    await service.setup(ANSWERS)
    await service.drain()
    await service.setup(ANSWERS)
    await service.drain()
    open_plans = [c for c in cards.list() if c["kind"] == "workout_plan" and c["status"] in ("open", "pending")]
    assert len(open_plans) == 1
