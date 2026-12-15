"""Deterministic calculators (zero LLM math — Phase 2 M16 T16.2)."""

from tandem_brain.calc.finance import finance_summary
from tandem_brain.calc.nutrition import bmr_mifflin_st_jeor, macro_targets, tdee
from tandem_brain.calc.training import pace_min_per_km, weekly_training_stats

__all__ = [
    "bmr_mifflin_st_jeor",
    "finance_summary",
    "macro_targets",
    "pace_min_per_km",
    "tdee",
    "weekly_training_stats",
]
