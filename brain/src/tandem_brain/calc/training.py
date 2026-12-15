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
