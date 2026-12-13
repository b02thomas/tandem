# M7 · Onboarding

Branch `feat/m7-onboarding`. Design: `design/onboarding.html` (10 steps; walk through it in a browser). It replaces `ui/onboarding-legacy/`.

First run = `~/Tandem/_config/owner.md` does not exist. Onboarding then opens instead of the workspace window. Every step writes its result immediately, so quitting halfway resumes at that step.

| Step | Writes / calls |
|---|---|
| 1 Welcome (name) | `_config/owner.md` (name); shows the live path `~/Desktop/<Name>/Projekte` |
| 2 Look (colour, size Default/Small/Cursor) | the existing orb prefs in `Data/settings.json`; the orb on the left previews the size |
| 3 Your AI | the same calls as M6: `auth.login` for Claude and ChatGPT, `keys.set` for Gemini (inline field), harness detection plus Download (with approval) for the CLIs, API keys and local models behind "API keys and local models", main model → `models.toml` `chat` |
| 4 Voice | Classic or Gemini Live (Live needs a Gemini key; without one the option says so and links back to step 3), reply voice, auto-listen, wake word on/off, a **custom wake word** saved through senses `cleanWakeName` (`senses/wakename.mjs:11`) into `config.wakeName`, "Try it" uses the existing wake listener |
| 5 Second brain | `workspace.create` makes `~/Tandem/` from `templates/workspace/` and `~/Desktop/<Name>/Projekte/<chosen projects>/` with `AGENTS.md _context/ _research/ _raw/`; or choose an existing folder |
| 6 Apps (optional) | the connector list, **plus Google Drive** (not in `design/onboarding.html:266`; log it as DEVIATION); connecting is M8 through Composio, so here it records the wish and shows "after setup · needs a Composio key" for Gmail, Calendar and Drive |
| 7 Permissions | requests mic, accessibility and screen recording through the existing helpers; a new bundle id means they are asked again (M1 T1.7) |
| 8 About you (optional) | each answer → `memory.note(text, source="onboarding")` |
| 9 Shortcuts | holding ⌃⌥ reacts live, as in the design |
| 10 Ready | recap; "Open Tandem" opens the workspace window and marks onboarding done |

- [x] **T7.1 Port the screens** to `ui/onboarding/` as ES modules, with the LED globe from the design.
  - Done when: `ui/test/ob3.mjs` (ported) is green against the fake.
- [ ] **T7.2 Wire the steps** per the table, through the Bridge.
  - Done when: a pytest for `workspace.create` on a temp HOME passes (the tree matches CONTRACTS §6, the projects exist, running it twice changes nothing), and the wake-word senses test covers a custom name.
- [ ] **T7.3 First-run switch and resume.**
  - Done when: manual check on a fresh macOS user (logged): onboarding appears, quitting at step 5 resumes at step 5, and finishing opens the workspace with the chosen name, colour and main model.
- [ ] **T7.4 Remove `ui/onboarding-legacy/`** and its routes.
  - Done when: `git grep onboarding-legacy` is empty and all suites are green.

## Gate M7
Phase-1 criterion 2 (README) is true on a fresh macOS user. All suites are green.
