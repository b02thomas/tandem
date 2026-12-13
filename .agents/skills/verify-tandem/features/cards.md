# Prepared cards
## Sub-features
Review drafts, edit, snooze, dismiss and confirm.
## How to get to it (user POV)
Open Prepared for you or use a Mission Control action card. Select a day and hour from Snooze.
## Driving it with Playwright
Run `cd ui && npx playwright test ready.spec.mjs ac2.spec.mjs --trace on`. Check the snoozed time, dismissed card and edited draft in the trace. Run `cd brain && uv run --frozen pytest tests/test_cards.py tests/test_scheduler.py` from the repository root to check persistence and rearming independently.
## Gotchas
Keep send actions on fixture connectors. A visible success toast cannot prove delivery. Verify approval and exactly one recorded connector action before claiming a live integration pass.
