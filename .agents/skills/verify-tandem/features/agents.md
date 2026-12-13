# Agent discovery
## Sub-features
Folder changes populate the sidebar and the open mention menu.
## How to get to it (user POV)
Open Tandem with Control-Option-J. Open Chat and type @ in the composer.
## Driving it with native.py and Playwright
Run `.agents/skills/verify-tandem/scripts/native.py agents` for the sidebar. Run `cd ui && npx playwright test agents.spec.mjs` for the picker. Fitness Coach should appear and disappear without reopening the workspace or picker.
## Gotchas
The browser test simulates agent changes. The native run checks only the sidebar. A real open picker still needs its own live observation.
