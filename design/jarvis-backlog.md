# Jarvis Workspace — Backlog & Gap Analysis

Status: 9 Dec 2026. Prototype: `design/jarvis-app.html` (open in a browser). PRDs per page: `design/jarvis-prds.md` (the PRD button was removed from the app).

## 1. Prototype status

All decisions Q1–Q9 and the design feedback are built into `jarvis-app.html`:

| Feedback / decision | Where in the prototype |
|---|---|
| Orb docks animated into the window, follows the cursor when closed | Red traffic light or ⌃⌥J. Click the orb on the desktop for the HUD, double-click to reopen |
| Ask bar centered | Bottom of the main column on every page |
| Rail logo toggles the sidebar · right pane toggle | Orb logo top-left · panel button top-right |
| Chat with several role agents (Slack/Grok) | Sidebar → Agents · `+ New agent` · `@mention` handoff → Parallel Subagent card |
| 3–4 chat styles with avatars | Chat header switch + Settings → Chat & avatar (Slack, Grok, Bubbles, Compact; 4 Jarvis avatars) |
| Inbox sources added/removed in Settings, app icons | Settings → Inbox sources · Connected Apps |
| Code-first triage + folder-grounded drafts | Inbox: score breakdown in the right pane, Triage rules dialog, Approve & Send |
| Calendar Hop field | Click any event |
| Fitness detail, many sports, templates, goals, deterministic nutrition | Fitness → Week / Nutrition / Templates & goals |
| Health functions, watch vs manual | Health & Sleep → Watch / Manual switch |
| Finance & Admin | Invoices (Approve & File), Subscriptions, Monthly |
| Orca folder structure, one editable view, separator line | Projects / Second Brain |
| Automations with suggestions (Q9 → B) | Automations |
| Animations + notifications mapped | Bell → Demo · Settings → Notifications & motion (play buttons) |
| Every dialog = future agent tool | Settings → Agent tools (all signatures) · `jarvis-prds.md` |
| Only V1 + V2 + colors, Settings only via the gear | Gear bottom-left → Settings; profile picture → status + devices; workspace name → workspace menu |
| Feedback round 10 Dec | Chat style only in Settings · Calendar hours/working hours in Settings → Calendar · several accounts per Inbox source · PRD button removed |
| Feedback round 10 Dec (2) | Main area gray (#0A0A0A) on all pages · light line under the title bar · Projects in the sidebar opens/closes the folder list · Mission Control → Recently changed jumps to the last changed line |
| Visual Map → Mission Control | Home |

App icons are simple letter tiles, not the official logos.

## 2. LangChain articles vs. Jarvis today

**Persistent agent** (article 1): it works toward a goal that outlasts one run, is always on, improves over time, and works across several surfaces. The authors build memory from four sources: seed, feedback, outcomes and discovery. They keep it in plain files with progressive disclosure. **Dreaming** is a scheduled background run that reads recent traces and curates memory: it removes stale or contradicting entries and folds in feedback.
**GTM agent** (article 2): the drafting agent diffs each draft against what the rep actually sent, stores style notes per rep, and compacts them weekly. Nothing is sent without approval, and those approvals are its best data source. The team defined success and built a scenario library before writing code.

| Capability | Jarvis today (code) | Verdict |
|---|---|---|
| Memory as plain files + progressive disclosure | Second Brain, AGENTS.md injected (`secondbrain.mjs`); 1-line skill index, full skill on demand (`skills.mjs`) | ✅ matches |
| Writes memory while working | Facts extracted after each chat (`brain.mjs memoryFacts`), commitments via `remember_commitment` | ✅ |
| Context management | Folding at 75 % budget + archive (`store.mjs compactTrigger`, `sidekick.mjs maybeCompact`) | ✅ |
| Procedural learning | Skills auto-learned after successful multi-step tasks; skipped when you say it was wrong (`shouldLearn`, `soundsWrong`) | ✅ partly |
| Agent schedules its own work | `schedule_job` tool + `jobs.mjs` (repeat, due, subagent runs) | ✅ |
| Deterministic governance | `safety.mjs`, HANDS_OFF, approvals | ✅ |
| **Goals** that drive what it does next | Intro chat asks for one goal; no goal object or measurable target | ❌ missing |
| **Heartbeat** (proactive check on an interval) | Morning brief only on your first voice request (`brief.mjs`); `agents.mjs` heartbeat is liveness only | ❌ missing |
| **Dreaming** (offline memory curation) | No consolidation job. Facts are capped by dropping the oldest (`FACT_CAP`), with no dedupe or contradiction check | ❌ missing |
| **Learning from edits** (draft vs. sent) | No diff, no style notes | ❌ missing |
| **Outcomes** fed back into memory | Not tracked | ❌ missing |
| Memory scopes (user / agent / project) | One global facts list | ⚠️ needed for role agents |
| Event triggers (new mail, webhook) | Jobs are time-based only | ⚠️ needed for Inbox |
| Parked runs waiting days for approval | Approvals happen inside the chat turn | ⚠️ needed for Inbox/iPhone |
| Traces + eval scenarios | JSONL logs (`logLine`), unit tests; no trace viewer, no behavior evals | ⚠️ |
| Multi-surface | Desktop only | ⚠️ iPhone/CarPlay planned |

**Answer:** Jarvis is already a long-running desktop agent with file memory, but it does not dream. Nothing runs offline to curate memory. It also has no goals and no heartbeat, and it does not learn from your edits or from outcomes.

## 3. Task list

### A — Prototype (design)
- [ ] A1 Review `jarvis-app.html`, collect the next feedback round
- [ ] A2 Design a **Memory & Goals** page: goals with targets, facts with source and scope, dream log with proposed memory diffs (approve/reject), style notes per project/sender
- [ ] A3 Add iPhone + CarPlay screens to the prototype (from mockup 07)
- [ ] A4 Decide: real app logos or neutral tiles

### B — Persistence & memory (from the articles)
- [ ] B1 Goals: `goals.md` in the Second Brain with measurable targets; used by the brief, the heartbeat and Mission Control
- [ ] B2 Heartbeat: interval run while the Mac is awake (e.g. 30 min) with a checklist the agent may edit; respects quiet hours
- [ ] B3 Dreaming: nightly job over the day’s sessions, logs and approvals → proposes memory edits (dedupe, contradictions, stale facts, skill merges, style notes, automation suggestions) as a diff you approve
- [ ] B4 Edit learning: diff draft vs. sent → style notes per project/recipient, read before the next draft
- [ ] B5 Outcomes: link actions to results (reply received, workout done, invoice paid) and feed them to dreaming
- [ ] B6 Memory scopes: user, per agent, per project folder
- [ ] B7 Memory viewer: see, edit and delete each fact with its source

### C — Runtime
- [ ] C1 Event triggers (mail and messaging polling, webhooks) next to `schedule_job`
- [ ] C2 Persistent approval queue (parked runs), shown in the Inbox, notifications and iPhone
- [ ] C3 Spike: Strands Box sandbox per role agent
- [ ] C4 Scenario library + behavior evals before building (GTM lesson 1); trace viewer

### D — Workspace build (after the tech-stack decision)
- [ ] D1 Decide the tech stack (deferred until A1 is done)
- [ ] D2 Second Tauri window + orb dock/follow
- [ ] D3 `workspace_context` bridge to the sidecar
- [ ] D4 Pages in order: Mission Control → Inbox → Calendar → Projects → Fitness/Health → Finance → Automations

### E — Mobile
- [ ] E1 iPhone companion over Tailscale (chat, brief, approvals)
- [ ] E2 CarPlay phase 1 (CallKit “Call Jarvis” → Gemini Live)

## 4. Planning order (decided 10 Dec 2026)

1. **Feedback round on the prototype** (A1). You annotate `jarvis-app.html`, I fix.
2. **Memory & Goals agent** (A2 + B1–B7): persistent-agent approach on an **ICM folder structure**, plus the main goals for v1.
3. **Tech stack**: Tauri window + a UI framework that fits the design and Vercel’s DESIGN.md, then the DB and folder structure.
4. **Later:** iPhone + CarPlay (E).

### Prep for step 2: ICM (Interpretable Context Methodology, Jake Van Clief / David McDermott)
Folder structure replaces orchestration code. Agents read down five layers and stop when they have enough:

| Layer | File | Role | Jarvis mapping (proposal) |
|---|---|---|---|
| 0 | `CLAUDE.md` / `AGENTS.md` | "Where am I?" Always loaded | Second Brain root AGENTS.md (already injected, ≤ 6,000 chars) |
| 1 | `CONTEXT.md` | Task routing | Per project: which stage/workflow handles what (e.g. Verein: replies, Vorstand prep) |
| 2 | `stages/NN-name/CONTEXT.md` | Stage contract: inputs table, process, outputs, checkpoints | Automations as numbered stages, e.g. `01-triage → 02-draft → 03-approve` |
| 3 | `_config/`, `references/`, `skills/` | Stable rules, configured once | Voice, style notes, goals: **where dreaming writes its approved edits** |
| 4 | `output/` per stage | Working artifacts, human-editable handoff | Drafts, briefs, dream proposals; every output is an edit surface = the approval step |

Fit with the LangChain findings: plain files, human review at every stage and observability by default all match. Where ICM does not fit (real-time multi-agent loops, automated branching), Jarvis keeps its sidecar runtime: heartbeat, event triggers, approval queue.
Sources: [ICM repo](https://github.com/RinDig/Interpretable-Context-Methodology), [paper arXiv 2603.16021](https://arxiv.org/pdf/2603.16021). Still to check: which video you mean by “newest” (I found “Folders Over Agents”).

## 5. Open questions (also listed in the PRDs)
- Can role agents message each other directly, or only through Main Jarvis?
- Learn inbox priority from clicks (Bayes) in v1 or v2?
- Does nightly pattern mining for automation suggestions run inside the dreaming job?

## Round 2026-12-11 · Motion choices + fixes
- Calendar: week navigation (← → buttons, ←/→/T keys), dates and ISO week computed, events per week (`wk`), repeating plan events (`rep`).
- Connected Apps: fixed an unclosed `<div class="row">` that nested every app card inside the previous one.
- Gallery: #19 drawer demo is now the Calendar event panel (PRD drawer removed); #26 handoff B rebuilt (curved light beam, no text squeeze, 4 working steps over ~7 s, % read from the bar); #29 orb states: B = port of the showcase LED globe, C = living globe + companion satellite + barge-in, D = old colour halo; new section 6 "Action cards" (#42–45: send + undo, dismiss + reason, draft updated, snooze + deck).
- App: `app/motion.js` + CSS block wires in all 40 chosen variants that have a surface in the prototype. Not wired (no surface yet): #27 chat approval card, #30 inline diff, #33 triage meter, #34 memory fact, #35 dreaming card, #37 setting changed by agent. #29 not chosen yet.
- Logo: Companion (rail, title bar, Dock icon, favicon). The voice orb stays the amber dot sphere.

## Round 2026-12-11 (2) · Snooze time, globe colour, action-card motion
- Snooze: presets plus "Pick a day and hour" (Today · Tomorrow · Fri · Sat · Mon, 07–21, past hours disabled); snoozed cards show a "Back Thu 09:00" pill on the filter row (click = back now).
- Each card shows its file (`Prepared/2026-12-09-….md`): cards live as Markdown files in the workspace, the parked run in agent-state.db.
- Action-card motion chosen in the gallery wired into the app: 42 B into the app bubble, 43 B drag/swipe left to dismiss (reasons under the stack), 44 B type in place, 45 C into the clock.
- Gallery #29: B and C use the orb colour (amber default, the four Settings colours as dots).
- Connected Apps: 4 px between account rows (was 2).
- New: `docs/project-structure.html` (name, deep modules, repo + workspace trees, harness folders, card lifecycle, build order).

## Round 2026-12-11 (3) · Open Ring, LED orb, onboarding
- Logo changed to **Open Ring** (ring open at the upper right, blue dot in the gap): rail, title bar, Dock icon, favicon, structure page.
- Gallery #29 chosen **B**: the app orb (ask bar + free-floating) is now the LED globe in the Settings orb colour; listening / thinking (agent typing) / speaking (reply streaming) states.
- Second Brain moves to `~/Desktop/<name>/Projekte/`, `<name>` typed on the first onboarding screen (existing folder still possible).
- New `design/onboarding.html`: 10 steps (Welcome + name, Look, Your AI, Voice, Second brain, Apps, Permissions, About you, Shortcuts, Ready) replacing the pixel-style Jarvis onboarding.
