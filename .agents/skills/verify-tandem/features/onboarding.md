# Onboarding

## Sub-features

First launch, saved progress, project creation, memory and workspace handoff.

## How to get to it (user POV)

Open Tandem with an empty workspace. Enter a name, choose preferences and reach Second brain. Quit and reopen. Finish setup and check the workspace.

## Driving it with native.py and Playwright

From the repository run `.agents/skills/verify-tandem/scripts/native.py onboarding`. Check the captured window for Tandem and the name prompt. Run `(cd ui && npm run test:live)`. Confirm step 5 survives reload and check the assertions for project files, memory, owner and workspace navigation.

## Gotchas

The native check stops at Welcome. The browser test reloads the document with the same Store and simulates Senses and Tauri. A fresh macOS account, process restart, live sign-in, permissions and wake detection require separate evidence. Never put personal credentials into the fixture.
