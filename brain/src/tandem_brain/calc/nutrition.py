"""Deterministic nutrition calculators: Mifflin-St Jeor BMR, TDEE, and daily macro splits."""

from __future__ import annotations

ACTIVITY_MULTIPLIERS = {
    "sedentary": 1.2,
    "light": 1.375,
    "moderate": 1.55,
    "active": 1.725,
    "very_active": 1.9,
}


def bmr_mifflin_st_jeor(*, weight_kg: float, height_cm: float, age: int, sex: str = "male") -> float:
    base = 10.0 * float(weight_kg) + 6.25 * float(height_cm) - 5.0 * int(age)
    offset = 5.0 if str(sex).lower().startswith("m") else -161.0
    return round(base + offset, 1)


def tdee(*, weight_kg: float, height_cm: float, age: int, sex: str = "male", activity: str = "moderate") -> float:
    mult = ACTIVITY_MULTIPLIERS.get(str(activity).lower(), 1.55)
    return round(bmr_mifflin_st_jeor(weight_kg=weight_kg, height_cm=height_cm, age=age, sex=sex) * mult, 1)


def macro_targets(
    *,
    calories: float,
    weight_kg: float,
    protein_g_per_kg: float = 2.0,
    fat_share: float = 0.25,
) -> dict[str, int]:
    kcal = max(800.0, float(calories))
    protein_g = round(float(weight_kg) * float(protein_g_per_kg))
    fat_g = round((kcal * float(fat_share)) / 9.0)
    rem_kcal = max(0.0, kcal - protein_g * 4.0 - fat_g * 9.0)
    carbs_g = round(rem_kcal / 4.0)
    return {"kcal": round(kcal), "protein_g": protein_g, "carbs_g": carbs_g, "fat_g": fat_g}
