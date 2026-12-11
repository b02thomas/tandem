# Jarvis Workspace — PRDs per page

Exported from the prototype (`jarvis-app.html`). The PRD button was removed from the app; this file is the reference.

## Mission Control

One screen that answers “what matters today?” across calendar, inbox, fitness, health, finance and suggestions. It is the default home and the same summary feeds iPhone and CarPlay.

**Functions**
- Daily brief written by Jarvis at a set time (default 07:00), refreshed on demand
- Today timeline with Hop In / Hop buttons per event
- Top 3 priority threads by deterministic score, with draft status
- Readiness ring + guardrail status from Health & Sleep
- Fitness week ring, next workout, kcal left (computed in code)
- Finance: invoices to review + renewals within 7 days
- Automation suggestions with Accept / Dismiss
- Quick-add: Event, Workout, Meal

**Data & storage**
- Reads only. Every card is a view over the category stores
- Daily brief stored as Markdown in the Second Brain (_context/daily/2026-12-09.md)

**Notifications & animations**
- Brief ready (07:00, silent)
- Cards animate in on load; counters update live

**Agent context**
- activeView: "home"
- selection: the card you clicked (event / thread / suggestion)

**Decisions**
- Q1 → B: Mission Control replaces “Visual Map” as home

## Agent Chat

Slack/Grok-style chat with the main Jarvis agent and any number of role agents. Each agent has its own DM and its own sandbox. Main Jarvis hands work to them with @mentions; the handoff runs as a Parallel Subagent.

**Functions**
- DM per agent; Main Jarvis pinned on top
- + New agent: name, role, model, avatar, scopes, sandbox policy
- @mention autocomplete → handoff card with live progress → result link
- Tool steps shown as plain-language chips (never raw tool names)
- 4 chat styles: Slack · Grok · Bubbles · Compact (Settings → Chat & Avatar)
- Voice: orb in the composer starts Gemini Live; transcript lands in the thread

**Data & storage**
- Threads stored per agent in ~/Jarvis/Data/sessions/<agent>/
- Agent definitions in ~/Jarvis/Agents/<slug>/AGENT.md (role, model, scopes, policy)

**Notifications & animations**
- Typing indicator
- Handoff card progress bar; toast when the subagent finishes
- Unread badge on the agent in the sidebar

**Agent context**
- activeView: "chat", agent id
- Main Jarvis also receives the last selection from other pages

**Decisions**
- Q2 → C: DM per agent + @mention handoff
- Each agent runs in its own Strands Box sandbox (Dogwood default-deny, credential injection)

## Inbox

One inbox for every connected messaging app. Code scores each thread before any AI runs, routes it to the right category or project folder, and drafts replies from that folder’s context. Nothing is sent or deleted without your approval.

**Functions**
- Sources are added/removed in Settings → Inbox sources (Gmail, Outlook, Slack, WhatsApp, GitHub, Telegram, Linear…)
- Deterministic triage: keyword/sender/header rules + BM25 match against project folders + optional local Bayes from your clicks
- Buckets by score thresholds: Priority ≥70 · Needs reply ≥40 · FYI ≥0 · Noise <0
- Cross-routing: invoices → Finance & Admin, meeting requests → Calendar proposal
- Folder-grounded draft (e.g. Verein/_context/), editable, with cited files and the skill used
- Approve & Send is the only send path; edits become style notes for the drafting agent

**Data & storage**
- Threads cached locally (SQLite or JSON), bodies never leave the Mac except to the chosen model
- Rules in ~/Jarvis/Data/triage-rules.json; per-project keywords live in the project’s AGENTS.md

**Notifications & animations**
- Banner only for Priority
- Approve & Send → card lifts, “Sent” state, toast
- Edited draft → “Style note saved” toast

**Agent context**
- selection: thread id, subject, score, route

**Decisions**
- Q3 → B + code-first triage
- Jarvis only sends after your approval; drafts are editable

## Calendar

A week calendar that merges Google Calendar, Apple Calendar and Jarvis’ own plan (workouts, focus blocks, reminders). Every event opens with a Hop field: join, jump to the right context, or shift time in one click.

**Functions**
- Week + Agenda view, colored by category, current-time line
- Hop in: Meet/Zoom link, Maps route with travel time, or phone call
- Hop to context: linked project folder, inbox thread, prep note (auto-linked by keyword/BM25 match)
- Quick hop time: +15m, +30m, next free slot (computed in code), tomorrow; asks before notifying attendees
- Prep by Jarvis for events with a linked folder
- Protected focus blocks; recovery guardrails can move workouts
- + Event dialog

**Data & storage**
- Events read/written via the connected calendar apps; Jarvis-plan events stored locally
- Hop links stored per event in the local DB, mirrored as Markdown in the project folder

**Notifications & animations**
- Event shift animates to its new slot
- Approval dialog for any change that notifies others
- Toast after change; reminder 10 min before Hop-in events

**Agent context**
- selection: event id, title, start, hop links, attendees → “hop this +30m” works by voice

**Decisions**
- Q4 → A: 3-in-1 Hop field (Hop in · Hop to · Quick hop time)

## Fitness

Plan and track training for many sports, see progress against weekly goals, and track food with exact numbers. The AI only parses what you say; code does all the math.

**Functions**
- Mon–Sun strip only on this page: click for detail, tick to mark done
- Workout detail: strength (sets × reps × kg, RPE, last time, volume) and cardio (distance, duration, pace/speed, HR zone, splits)
- Sports: strength, run, cycling, swim, team sport, mobility, custom
- Weekly goals: sessions, distance, volume, active time, protein, calories
- Weekly templates: save the current week, apply to next week
- Nutrition: Mifflin-St Jeor BMR → TDEE → target with cut/maintain/bulk; macros from body weight; local food DB per 100 g; saved meals
- Voice/text: “ate 250g Hähnchen” → parsed into Log meal for you to confirm

**Data & storage**
- Local DB tables: workouts, exercises, foods, meals, goals, templates
- Weekly summary mirrored to _context/fitness/2026-w50.md for the agents
- Watch workouts imported from Apple Health / Garmin / Strava when connected

**Notifications & animations**
- Goal reached → green bar + toast
- Sunday 20:00 weekly review (automation)
- Guardrail from Health can propose a lighter session

**Agent context**
- tab, selected workout, weeklyFitness stats

**Decisions**
- Q5 → A + many sports, weekly templates, weekly goals, deterministic food tracking

## Health & Sleep

Recovery and daily health in one place. With a watch the data syncs automatically and is stored and charted locally; without one, manual entry and file import produce the same charts.

**Functions**
- Watch or manual mode (Apple Health, Garmin, Whoop/Oura via Connected Apps)
- Sleep stages, 7-night chart with target, bedtime consistency + streak
- HRV, resting HR, readiness, steps
- Body weight trend; 7-day average feeds the Fitness calorie target
- Habits: water, supplements, energy/mood (each a tool for voice)
- Recovery guardrails that can move workouts or protect focus (always ask first)
- Import: Apple Health export.xml, Garmin FIT, CSV

**Data & storage**
- Local SQLite health.db; nothing leaves the Mac
- Daily summary line written to the Daily Brief

**Notifications & animations**
- Guardrail fired → banner + proposed change
- Water/supplement reminders (optional)

**Agent context**
- readiness, last sleep, 7-day weight average

**Decisions**
- Q6 → A + watch sync or manual import

## Finance & Admin

Handle admin without a bank login: invoices and receipts arrive through the inbox or by hand, get reviewed and filed into the Second Brain, subscriptions are tracked with renewal alerts, and monthly totals are exact.

**Functions**
- Auto-capture from Gmail/Outlook via keyword rules + PDF detection
- + Invoice/receipt dialog with photo/PDF attach
- Approve & File → PDF saved to Admin & Finanzen/_raw/YYYY-MM/, metadata to the local DB
- Subscriptions: monthly equivalent, yearly burn, renewal countdown, 7-day alert + Calendar reminder
- Monthly income vs expenses, category breakdown, tax-deductible flag
- Bank CSV import (no live bank API in v1), accounting export (DATEV-style CSV, PDF summary, ZIP of receipts)

**Data & storage**
- Local DB: invoices, subscriptions, months; documents as files in the project folder (_raw is read-only for agents)

**Notifications & animations**
- Approve & File: label flies to Projects, row turns “Filed”
- Renewal in ≤7 days → banner
- Overdue invoice → Daily Brief

**Agent context**
- tab, invoices that need review

**Decisions**
- Q7 → A: invoices + subscriptions + monthly totals + tax export, local-first

## Projects / Second Brain

Your Orca-style project folders as the agent’s long-term knowledge. Each project is a real folder on disk with the same structure, so Obsidian, Git and every sandboxed agent see the same files.

**Functions**
- Projects listed in the sidebar with color monograms (Orca style)
- Nested tree: folders first, a separator, then root files (AGENTS.md)
- Slots: _context/ (knowledge), _research/ (agent output), _raw/ (read-only evidence), skills/ (SKILL.md), code/ (scripts or a linked repo)
- One editable view: click a line of the rendered Markdown to edit in place
- Code viewer; Graph view of notes, skills, code, inbox and calendar links
- Per-project triage keywords + project agent in its own sandbox
- Dialogs: New project, New folder, New note/skill/code, Spawn agent, Add keyword

**Data & storage**
- Plain files under ~/Desktop/Benedikt OS/Projekte/<name>/
- AGENTS.md holds rules + keywords; the app indexes folders for BM25 matching

**Notifications & animations**
- Filed items flash in the tree
- “Synced to disk” state per file

**Agent context**
- selection: project, file path → “summarize this file” works

**Decisions**
- Q8 → A: real folders + built-in Markdown/skill editor + code viewer
- Feedback: single editable view (no source/preview split), no “Open in VS Code”, theme moved to Settings, separator between folders and files

## Automations

Let routine work run on its own, safely. You define triggers and actions; Jarvis also proposes automations when it sees you repeat the same thing.

**Functions**
- Triggers: schedule, new message matching rules, calendar condition, health metric, heartbeat
- Actions: draft, summarize, file, remind, run a skill, propose a calendar change
- Approval level per automation: always ask / drafts only / no external effect
- Each run in its own Strands Box sandbox with a scoped policy; full run log
- Suggestions from patterns with evidence; Accept / Edit first / Dismiss
- + Automation dialog

**Data & storage**
- Automations as files in ~/Jarvis/Automations/<slug>.json (or Markdown) so agents can read them
- Run log in the local DB; action history is the input for suggestions

**Notifications & animations**
- New suggestion → banner (configurable)
- Accept → card fades out, rule appears highlighted
- Run finished → Parallel Subagent lane + toast

**Agent context**
- activeView: automations

**Decisions**
- Q9 → B: user-defined + suggestions from patterns

## Connected Apps

Connect the apps Jarvis may read or act in, with one sign-in each. Access is per app and starts read-only.

**Functions**
- Catalog by category: mail, chat, engineering, calendar, health, docs, files
- One-click OAuth in the browser; progress steps shown in the dialog
- Per app: Read only / Allow actions (confirm), Show in Inbox (for messaging apps), Disconnect
- Messaging apps appear as Inbox sources (also editable in Settings → Inbox sources)

**Data & storage**
- Tokens in macOS Keychain; account metadata in local settings

**Notifications & animations**
- OAuth stepper animation; toast when the first sync finishes

**Agent context**
- activeView: apps

**Decisions**
- No integration-provider tool names in the UI
- App icons on every card

## Settings

All personal configuration in one place, reached only through the gear at the bottom of the sidebar.

**Functions**
- Profile, Second Brain folder, language, main model
- Appearance: V1 Dark / V2 Light + 6 accent colors + density (theme is never in a page header)
- Inbox sources: add/remove apps and several accounts per app (e.g. Outlook · Uni + Work)
- Calendar: visible hours (presets or custom), working hours, default event length
- Chat & avatar: 4 chat styles with live previews, 4 Jarvis avatars
- Floating orb: color, follow cursor, dock in ask bar, hotkeys
- Notifications & motion: banner types, quiet hours, motion map with previews
- Agent tools: every dialog → tool signature
- Safety and iPhone/CarPlay pairing

**Data & storage**
- Preferences in ~/Jarvis/Data/settings.json (prototype: localStorage)

**Notifications & animations**
- Changes apply instantly, no save button

**Decisions**
- Only V1 + V2 layouts, plus color customization
- Only the gear opens Settings; the profile picture opens status + devices
- Chat style is chosen only here, not in the chat header
