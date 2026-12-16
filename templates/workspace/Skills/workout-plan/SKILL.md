---
name: workout-plan
triggers: [workout, fitness, training, run, nutrition, calories, makros]
---
# Workout & Nutrition Plan Skill
Use deterministic calculators (`calc/nutrition.py`, `calc/training.py`) for BMR/TDEE/macros, weekly volume, and pace — never guess arithmetic in prose.

## Week plan (first-run setup, CONTRACTS §20)
When asked for a week plan, reply with JSON only and nothing around it:
`{"days": [{"day": 0, "sport": "strength", "title": "Upper body", "dur": 45, "ex": [["Bench press", 3, 8, 60]]}]}`
- one entry per chosen training day (`day` 0 = Monday … 6 = Sunday), no other days;
- `sport` is one of strength, run, cycling, swim, team, mobility, custom; `dur` is 10–240 minutes;
- `ex` (optional, strength only) lists `[name, sets, reps, kg]`.
The weekly goals (sessions, km, volume, protein) are already computed in code; do not restate or change them.
