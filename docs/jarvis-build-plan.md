# Jarvis Workspace: build plan v1

Status: draft for approval, 10 Dec 2026.
- Architecture: `docs/jarvis-agent-architecture.html`
- Design: `design/jarvis-app.html`
- Motion and logo choice: `design/jarvis-motion-gallery.html`

## Decisions so far

| Topic | Decision | Source |
|---|---|---|
| Shell | Tauri v2 (Rust), the existing Jarvis app | user |
| Main agent | Python agent service on the open-source `deepagents` library, ICM folder structure like the GTM agent; Rust rewrite later | user, 10 Dec |
| Other agents | Claude or Gemini sessions scoped to a project folder | user, 10 Dec |
| UI | Plain HTML/CSS/JS like the prototype, Geist tokens, motion set picked from the gallery | user, 10 Dec |
| Memory | Markdown first (buffer → dreaming → topics, goals, style notes), SQLite as index and for app data; dreaming nightly and when memory grows | user, 10 Dec |
| Hosted vs local | Local `deepagents`, not hosted Managed Deep Agents (keeps mail and notes on the Mac) | proposal |
| Subscriptions | Keep all of them (Claude, ChatGPT/Codex, API keys incl. Grok, local LLMs) through the existing Node model gateway | user, 11 Dec |
| Agents | An agent is a folder (`Agents/<name>/AGENT.md`); any harness can be added later as a folder (`Harnesses/<name>/HARNESS.toml`) | user, 11 Dec |
| Order | Step 1 the app with all its functions, step 2 the Jarvis update (voice keeps Gemini Live + Classic) | user, 11 Dec |
| Name + structure | New name instead of Jarvis (proposal: Tandem) and deep-module layout: `docs/project-structure.html` | proposal, 11 Dec |

Facts checked on this Mac:
- The Rust shell is about 3,800 lines; the Node agent is about 14,000 lines (`wc -l`).
- The bundled Node v24.22.2 runs SQLite with FTS5/BM25 (`jarvis-node -e …`).
- `deepagents` 0.7.48 and `langgraph-checkpoint-sqlite` 3.2.0 are on PyPI; the latter includes `SqliteSaver` and `SqliteStore`.

## Phases, each one ends with a check

### Phase 0: Spikes (prove the risky parts first)
1. **Python inside the .app.** Bundle a standalone Python 3.13 plus `uv` and the locked dependencies, the same way `fetch-node.sh` bundles Node. Measure app size and cold start.
2. **Local deep agent.** `create_deep_agent` with Claude, a `CompositeBackend` (`/memories/` → `~/Jarvis/memory`, `/workspace/` → the Second Brain), `MemoryMiddleware` and `SkillsMiddleware`.
3. **Parked approval.** A tool with `interrupt_on` plus `SqliteSaver`: start a run, quit the app, restart, approve, and the run finishes.
4. **Bridge.** The Rust supervisor starts the agent service, which serves a WebSocket on 127.0.0.1 with a token. The UI connects; Node voice tools forward to the agent service.
5. **Session agents.** The Verein-Assistent runs as a Claude session in `Projekte/Verein/`, in Strands Box with network blocked.

**Check:** each spike has a script that shows it working, with timings written down. If Python bundling fails, the fallback is the brain on Node: LangChain JS `deepagents` has the same ideas.

### Phase 1: Foundation
- `~/Jarvis/` (exists today with `Data/` and `Skills/`) extended by onboarding from `agent/templates/workspace/`: ICM folders from the architecture page, no personal agents, starter templates for Fitness Coach, Coding agent and Project assistant.
- `jarvis.db` schema plus versioned migrations (accounts, inbox, calendar, fitness, health, finance, automations, runs, outcomes, approvals, notifications, settings, FTS index).
- Workspace window in Tauri: the ⌃⌥J toggle, and the orb docking in and following the cursor (ported from the prototype).
- The UI ported from the prototype into ES modules. The data layer moves from in-memory objects to a `brain` client (requests plus events).
- Event protocol: `changed`, `approval`, `notify`, `lane` (Parallel Subagent progress), `context` (workspace_context).

**Check:** the window opens and closes, all 11 pages render from database data (seeded), and the Playwright suite from the prototype runs against the real UI (adapted from today's 37-step script).

### Phase 2: The persistent agent
- Main agent with `AGENTS.md` / `CONTEXT.md` routing and app tools (every dialog becomes a tool).
- Memory buffer, nightly dreaming plus a buffer-size trigger, and a dream log with Approve/Reject.
- Goals plus an hourly heartbeat with `[quiet]`, quiet hours and presence (Focus/DND).
- Edit learning: draft vs. sent → style notes.
- Async subagents (researcher, reviewer, clone) shown as Parallel Subagent lanes.
- Memory & Goals page (new, from the backlog, A2).
- Action cards (“Prepared for you”): every prepared send, invite or filing is a card with Send / Edit / Dismiss and a 5-second Undo before anything leaves the Mac.

**Check:**
- Unit tests for the scheduler, dreaming merge (no duplicates, keeps the source, never clears new notes) and goal records.
- An eval scenario per skill.
- A heartbeat with nothing to do produces no message.

### Phase 3: Pages on real data
In order: Mission Control → Chat (DMs, @handoff) → Projects (real folders, file watcher, jump to the last changed line) → Automations (ICM workflows, suggestions from dreaming) → Inbox (triage code: keywords, sender rules, BM25, Bayes) → Calendar (local + Hop field) → Fitness/Health/Finance (manual entry, deterministic calculations ported from the prototype) → Settings.

**Check:** per page, a Playwright flow plus an eval for its agent tools (e.g. `shift_event` asks before changing an event with guests).

### Phase 4: Connections
1. Gmail (2 accounts) + Google Calendar
2. Apple Calendar (EventKit through the Swift helper)
3. Outlook (Microsoft Graph, 3 accounts)
4. Slack
5. GitHub

**Risks:**
- WhatsApp has no official API for personal accounts; reading WhatsApp is open.
- Apple Health has no macOS API, so health data comes through the iPhone companion or an export file.

**Check:** sign-in, first sync and disconnect per account; triage on real mail with no send unless you approve.

### Phase 5: Evals and the release check
- `evals/scenarios/` for every workflow and skill: rule asserts (tools used, order, no duplicates, approval asked) plus an LLM judge with a rubric.
- A full click-through of the real app, plus a 24-hour soak test: heartbeat, dreaming and automations run without errors or memory growth.

**Check:** all evals green, no errors in the logs, and a written report of what was verified and how.

### Later
iPhone companion + CarPlay; the Rust brain, which replaces Python only when every eval scenario passes and the new brain is faster.

## How "verify everything" works
| Layer | Tool |
|---|---|
| Brain | pytest (offline, models mocked) + eval scenarios with real models |
| Node senses | existing `npm test` (sidecar/test) |
| UI | Playwright against the UI served with a live brain (WKWebView has no WebDriver on macOS) |
| Real app | Click-through of the built Jarvis.app via computer use, with screenshots |
| Data | Migration tests: an empty database, plus a database from the previous version |

## Open questions
1. **Scope of the first build:** all pages with integrations in stages (recommended), or everything at once?
2. ~~Brain folder~~ decided: `~/Jarvis/` itself is the workspace (it already exists).
3. **Repo:** build in `jarvis/` (the clone of EricTechPro/jarvis, AGPL-3.0) on a new branch `feat/workspace-brain`?
