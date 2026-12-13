# Chat
## Sub-features
Direct reply, streaming text and agent handoff.
## How to get to it (user POV)
Open Chat, enter a question and press Enter. Mention Fitness Coach in a second message.
## Driving it with Playwright
Run `cd ui && npx playwright test chat.spec.mjs --trace on`. Check #ask-in, transient .msg.live and the completed #msgs .subcard. Inspect the trace under ui/test-results before another suite runs.
## Gotchas
This exercises the fixture adapter. For a live run check the final message after reopening and the associated run in the scratch Store. Record the harness used.
