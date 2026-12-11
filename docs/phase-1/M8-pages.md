# M8 · All pages on real data, connectors, packaging, release check

Branch per page group, e.g. `feat/m8-inbox`. PRDs: `design/jarvis-prds.md` and each page's `prd:` block in `design/app/*.js`.

## Page tickets

Work through the pages in this order. Every page ticket uses the same **Done when**:

1. Every command the page sends is served by the brain (it appears in `hello.commands`), so the fake is no longer used for it.
2. The page's Playwright flow from `ui/test/` is green against the live brain seeded with `brain --seed demo`, as well as against the fake.
3. Each of the page's dialog tools (T5.3) has a pytest. A tool that changes something involving other people (guests, recipients, payments) prepares a card instead of acting.
4. A screenshot of the page with seeded data sits next to the design's screenshot in `docs/phase-1/shots/<page>.png`, and LOG.md lists the visible differences, which should be none.

| Ticket | Page (`ui/pages/`) | Real data comes from | Notes |
|---|---|---|---|
| - [ ] T8.1 | `home` (Mission Control) | Store, runs, cards | Lanes = `run` events |
| - [ ] T8.2 | `ready` (Prepared for you) | Cards (T5.6) | Snooze picker: day + hour, as in the design; drag to dismiss; 5 s undo |
| - [ ] T8.3 | `chat` | T5.9 | DMs per agent, @handoff lanes, steps timeline |
| - [ ] T8.4 | `projects` | Workspace scopes over the Second Brain | File watcher; jump to the last changed line |
| - [ ] T8.5 | `automations` | `Workflows/` folders + Scheduler | Suggestions from `dreams/` |
| - [ ] T8.6 | `inbox` | Connectors (T8.13) + `triage/` | Triage is pure code ported from the prototype (keywords, sender rules, BM25), no model |
| - [ ] T8.7 | `calendar` | Connectors (T8.14) + Store | Visible hours from Settings; the Hop field |
| - [ ] T8.8 | `fitness` | Store + `calc/` | Numbers are pure code ported from the prototype |
| - [ ] T8.9 | `health` | Store; import from an Apple Health export file (`himport` dialog) | macOS has no Health API |
| - [ ] T8.10 | `finance` | Store + `calc/` | Invoices, subscriptions, monthly view, CSV import/export |
| - [ ] T8.11 | `apps` (Connected Apps) | Connectors | Several accounts per app |
| - [ ] T8.12 | `settings` (the remaining tabs) | Store settings, Workspace, senses | Models tab done in M6 |

## Connectors

- [ ] **T8.13 Gmail**, two accounts
  - Owner prerequisite: a Google Cloud OAuth client (Desktop type, consent screen in testing mode with the owner as test user). Until the owner provides it, write `BLOCKED: needs Google OAuth client` and build against the recorded fixtures.
    - The Gmail and Calendar APIs need this Google sign-in.
    - It is separate from decision 4, which is only about AI models.
  - Do:
    - OAuth with loopback redirect; tokens go to the Keychain through senses `keys.*`.
    - `sync(account)` pulls threads (incremental by `historyId`) into Store changes.
    - `send(card)` refuses anything without an approved card.
  - Done when:
    - pytest on recorded fixtures: sync is idempotent, a second sync with no changes writes nothing, and `send` without approval raises.
    - Live (logged): connect, first sync, disconnect.
- [ ] **T8.14 Google Calendar**
  - Same as T8.13, with events. Changing an event with guests prepares a card.
- [ ] **T8.15 (optional in Phase 1)** Apple Calendar via EventKit in the Swift helper; Outlook; Slack; GitHub.
  - Do them in this order only after T8.1–T8.14 are green.
  - Each one gets the same three checks as T8.13.

## Packaging and release

- [ ] **T8.16 Bundle the brain**
  - Do: put a standalone Python 3.13 (python-build-standalone) plus `uv sync --frozen` output into the app's resources, the same way `fetch-node.sh` bundles Node. The supervisor starts the bundled Python in release builds.
  - Done when: the release `.app` runs on a Mac without uv or Python installed (test on a fresh user with PATH reduced to `/usr/bin:/bin`); LOG.md has the app size and the brain's cold-start time.
- [ ] **T8.17 No fake in release**
  - Done when: the release bundle does not contain `adapters/fake.js`; `hello.commands` covers every command found by `contract.test.mjs`. The test fails otherwise.
- [ ] **T8.18 Evals**
  - Do: `evals/scenarios/` gets one scenario per shipped Workflow and per tool that prepares a card. Each scenario has rule asserts (tools used, order, approval asked, no duplicates) and runs with real models.
  - Done when: `uv run python -m evals` passes and its report is in LOG.md.
- [ ] **T8.19 Release check**
  - Do: `./scripts/build.sh` (release).
  - Done when, on a fresh macOS user: install the DMG → onboarding → each of the 7 "Phase 1 is done when" criteria in README.md checked by hand. LOG.md has one line per criterion with evidence (screenshot path or command output).

## Gate M8 = Phase 1 done
All suites are green. T8.19 shows all 7 criteria true. Anything `BLOCKED` is listed for the owner at the top of LOG.md.
