"""Deterministic training calculators: pace, weekly volume, duration, and average RPE."""

from __future__ import annotations

from typing import Any


def pace_min_per_km(duration_min: float, distance_km: float) -> str:
    if distance_km <= 0 or duration_min <= 0:
        return "0:00"
    total_sec = round((float(duration_min) * 60.0) / float(distance_km))
    mins, secs = divmod(total_sec, 60)
    return f"{mins}:{secs:02d}"


def weekly_training_stats(workouts: list[dict[str, Any]]) -> dict[str, Any]:
    completed = [w for w in workouts if w.get("done", True)]
    total_min = sum(int(w.get("dur") or w.get("duration_min") or 0) for w in completed)
    total_km = round(sum(float(w.get("km") or w.get("distance_km") or 0.0) for w in completed), 2)
    rpes = [float(w["rpe"]) for w in completed if w.get("rpe") is not None]
    avg_rpe = round(sum(rpes) / len(rpes), 2) if rpes else 0.0
    by_sport: dict[str, int] = {}
    for w in completed:
        sport = str(w.get("sport") or "other").lower()
        by_sport[sport] = by_sport.get(sport, 0) + 1
    return {
        "sessions": len(completed),
        "total_min": total_min,
        "total_km": total_km,
        "avg_pace": pace_min_per_km(total_min, total_km) if total_km > 0 else "0:00",
        "avg_rpe": avg_rpe,
        "by_sport": by_sport,
    }


GOALS = ("build", "endurance", "lose", "health")
LEVELS = ("beginner", "intermediate", "advanced")
# Weekly distance (km) and strength volume (kg) per goal and level (CONTRACTS §20). Data, pinned in
# tests/test_phase3_m21_fitness.py; counted only for the sports that need it.
WEEKLY_TABLE = {
    ("build", "beginner"): (5, 6000), ("build", "intermediate"): (8, 10000), ("build", "advanced"): (10, 15000),
    ("endurance", "beginner"): (15, 2000), ("endurance", "intermediate"): (30, 3000), ("endurance", "advanced"): (50, 4000),
    ("lose", "beginner"): (10, 3000), ("lose", "intermediate"): (20, 5000), ("lose", "advanced"): (30, 7000),
    ("health", "beginner"): (8, 2000), ("health", "intermediate"): (15, 3000), ("health", "advanced"): (25, 4000),
}
DISTANCE_SPORTS = frozenset({"run", "cycling", "swim"})


def weekly_goals(goal: str, sports: list[str], days: list[int], minutes: int, level: str, *, weight_kg: float,
                 calories: float) -> dict[str, int]:
    """The week's goals from the first-run answers: sessions and minutes from the chosen days, km and strength volume
    from WEEKLY_TABLE (only for chosen distance sports / strength), protein from macro_targets."""
    from tandem_brain.calc.nutrition import macro_targets

    if (goal, level) not in WEEKLY_TABLE:
        raise ValueError(f"unknown goal or level: {goal}, {level}")
    km, vol = WEEKLY_TABLE[(goal, level)]
    chosen = set(sports) if days else set()
    return {
        "sessions": len(days),
        "min": len(days) * int(minutes),
        "km": km if chosen & DISTANCE_SPORTS else 0,
        "vol": vol if "strength" in chosen else 0,
        "protein": macro_targets(calories=calories, weight_kg=weight_kg)["protein_g"],
    }


def goals_reached(stats: dict[str, Any], goals: dict[str, Any] | None) -> list[str]:
    """Which weekly goals the week's completed workouts meet (§22 `goal_reached`): sessions, minutes, km. A goal of
    0 counts as not set."""
    if not goals:
        return []
    pairs = (("sessions", stats.get("sessions", 0)), ("min", stats.get("total_min", 0)), ("km", stats.get("total_km", 0)))
    return [name for name, done in pairs if (goals.get(name) or 0) > 0 and done >= goals[name]]

