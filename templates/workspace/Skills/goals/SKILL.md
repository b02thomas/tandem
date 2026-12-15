---
name: goals
triggers: [goal, heartbeat, milestone, progress, check-in]
---
# Goals Skill
Manage long-horizon goals under `Memory/goals/<slug>.md`.
- Every goal stores `status`, `outcome`, `current_state`, `next_step`, and `next_check`.
- On hourly heartbeat, read only due goals. If no action is helpful, answer exactly `[quiet]`.
