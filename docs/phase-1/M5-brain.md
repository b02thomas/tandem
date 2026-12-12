# M5 · Brain: modules, folders, main agent

Branch `feat/m5-brain`. Contracts: CONTRACTS §4–§9. Each ticket adds its module's commands to `hello.commands`, so the UI switches from fake to real data automatically (T4.5).

Before using deepagents, print the installed API and code against it, not against memory:

```sh
uv run python -c "import inspect, deepagents; print(deepagents.__version__); print(inspect.signature(deepagents.create_deep_agent))"
```

- [x] **T5.1 Store**
  - Do:
    - `store/` owns `Data/tandem.db` (SQLite, WAL, FTS5), with `migrations/001_init.sql` and up.
    - Derive the tables from the **shapes in `ui/adapters/fake.js`** (accounts, inbox threads, events, workouts, meals, health entries, invoices, subscriptions, projects, automations, notifications, settings), plus `cards`, `agents`, `runs`, `outcomes`, `memory_index` and one FTS table.
    - `apply(change)` is the only write path. It validates against the table constraints (types, required columns) and emits `changed`. Tool-argument schemas come later, in T5.3.
    - Add `brain --seed demo`, which loads the fake adapter's data so pages can be compared side by side.
  - Done when: pytest covers these cases:
    - Migrations run on an empty database and on one at the previous version.
    - `apply` → `read` round trip.
    - Exactly one `changed` event per apply.
    - An invalid change is rejected and nothing is written.

- [x] **T5.2 Workspace**
  - Do: `load(root) -> Snapshot`, `watch(root, cb)` (300 ms debounce) and `scope(agent) -> Scope` per CONTRACTS §6–§8.
    - Parse frontmatter with a real YAML parser (`yaml.safe_load`); `AGENT.md` has nested keys (`scope:`). `senses/skills.mjs` `parseSkillFile` is **not** a template: it reads only flat `key: value` lines and validates nothing. Existing `Skills/<slug>/SKILL.md` files must still load.
    - Validation errors become `error` entries in the snapshot.
    - Import the Second Brain locations that `senses/secondbrain.mjs` stores today, so the Workspace knows the existing folder; afterwards `secondbrain.mjs` asks the brain.
    - Scopes resolve symlinks and `..`; `_raw/` is read-only.
    - `GET /workspace/snapshot` returns the real snapshot.
    - Fill `templates/workspace/` with the tree from CONTRACTS §6, built-in `Harnesses/{deepagents,claude-code,codex,gemini-cli}/HARNESS.toml`, `Agents/main/AGENT.md` and the `_templates/`.
  - Done when: pytest on a temp folder covers:
    - Add `Agents/x/AGENT.md` → the event within 2 s; delete it → gone.
    - A malformed file gives an entry with `error`.
    - `_templates/` and `runs/` are never agents.
    - A scope for `Projekte/Verein` cannot read `Projekte/Studium`, and a write to `_raw/` fails.

- [x] **T5.3 Tools**
  - Do:
    - `tools/` holds one JSON schema plus one function per tool.
    - Generate the dialog tools from the prototype's `J.DLG` (26 tools; see CONTRACTS §4 for which dialogs are skipped). 10 dialogs define `fields` as a function, so read `J.DLG` from the **running prototype** with Playwright and call `fields({})` where needed. Commit the generated schemas, together with the generator script.
    - Add `calendar.read` and `inbox.draft` here. `cards.prepare` and `memory.*` are registered by their own modules (T5.6, T5.8).
    - Serve the same registry in-process and over `/mcp`, replacing `echo` from T3.5.
  - Done when: pytest checks that every schema validates; each data tool changes the Store (`export_accounting` returns a file, connector tools return `not_connected` until M8); the MCP listing equals the in-process listing for the same allowed set.

- [ ] **T5.4 Harness and runs**
  - Do:
    - `harness.start(agent, task)` loads the snapshot, picks the adapter from `harness:` in AGENT.md, and creates `Agents/<agent>/runs/<run-id>/{inputs,work,files}`. If `scope.repo` is set, it uses a Git worktree instead.
    - Runs survive restarts: LangGraph `SqliteSaver` in `Data/agent-state.db`.
    - A tool on the approval list (`_config/approvals.md`) becomes an `ask` event, and the run parks.
    - The deepagents adapter uses `models.chat_model(...)` and the tools from T5.3.
    - Run tokens for CLI harnesses come from the registry in `server/` (T3.5).
    - **Migration:** Jarvis run folders at `~/Tandem/Agents/<id>/` (identified by `.agent.json`, see `senses/agents.mjs:140,273,291`) move to `Agents/main/runs/<id>/`, because they were all started from the main chat.
    - Point `senses/agents.mjs` (`dirOf`, `:258`) at `Agents/main/runs` until the Node background-agent code is retired.
  - Done when: pytest with a scripted fake adapter covers:
    - The order of `step`/`progress`/`result` events.
    - `ask` → `answer(yes)` resumes the run.
    - A restart between ask and answer still resumes (new process, same database).
    - `cancel` stops the run.
    - The migration moves 2 fake run folders and leaves `main/AGENT.md` untouched.

- [ ] **T5.5 CLI adapters**
  - Do:
    - Finish `claude_code.py` (from T3.6) and `codex.py` (port flags and parsing from `senses/codex.mjs` and `agentrun.mjs`).
    - `gemini_cli.py` has **no existing code to port**: nothing in senses starts the Gemini CLI. Install it, read `gemini --help` for its headless and JSON-output options, and write them into `Harnesses/gemini-cli/HARNESS.toml`; if possible, make it a plain `cli.py` harness with no adapter of its own.
    - Write `cli.py`, which runs any `HARNESS.toml`: `command`/`args` placeholders `{scope}` `{task}`, `protocol = jsonl` mapped through `[events]`.
    - Every CLI gets the brain tools over MCP with a run token.
    - The CLI child environment never carries `TANDEM_*` variables (token, ports): a shell-capable harness must not reach senses or the brain outside its run token.
  - Done when: pytest drives `cli.py` with a fake CLI script that prints jsonl lines, and the run events match; a pytest asserts the child environment has no `TANDEM_*` key. Live checks (logged): one run each on claude-code, codex and gemini-cli.

- [ ] **T5.6 Cards**
  - Do: `prepare/list/decide/snooze/reopen_due` per CONTRACTS §9, plus the tool `cards.prepare`. `reopen_due(now)` reopens snoozed cards; the Scheduler (T5.7) calls it. The file is the truth and the Store indexes it. `decide(send)` gives 5 s of `pending` (undo), then resumes the parked run; the run's connector call is the only way anything is sent. Archive to `done/<yyyy-mm>/` with `## Outcome`.
  - Done when: pytest with a fake clock covers:
    - prepare → snooze until 09:00 → `reopen_due(08:59)` leaves it snoozed, `reopen_due(09:00)` → `open`.
    - send → undo within 5 s → `open`, and nothing is sent.
    - send without undo → `connectors/fake` records exactly one send, and the file is in `done/`.
    - Editing the Markdown by hand updates the index.

- [ ] **T5.7 Scheduler**
  - Do: `at/every/on` with an injected clock. Drives `cards.reopen_due`, the hourly heartbeat (a `[quiet]` answer posts nothing), quiet hours, and dreaming at 02:00 plus when `buffer.md` exceeds a size threshold.
    - Take over `senses/jobs.mjs`: import `Data/jobs.json` once (same schedule and catch-up rule: runs missed during sleep come back as one run), then switch the Node scheduler off.
  - Done when: pytest with a fake clock checks: a heartbeat with nothing to do posts nothing; nothing fires during quiet hours; a snoozed card reopens on time.

- [ ] **T5.8 Memory**
  - Do: register the tools `memory.note` and `memory.recall`. Import the existing memory once: the commitments memory and facts in `senses/store.mjs` and what the memory pass in `senses/brain.mjs` has learned. Afterwards that pass writes through `POST /memory/note`.
    - `note` appends to `Memory/buffer.md` with its source; `recall` uses FTS plus topic files; `dream()` merges the buffer into `topics/`, keeps sources, removes duplicates, never loses notes written during the dream, and writes `dreams/<date>.md` for Approve/Reject.
  - Done when: pytest checks: 3 notes, one of them a duplicate → `dream()` → one topic entry with both sources; a note added mid-dream survives.

- [ ] **T5.9 Main agent and chat**
  - Do:
    - Implement `Agents/main/AGENT.md` with harness deepagents and its model from `_config/models.toml`. When that model is `harnessOnly`, the main agent runs on the harness named there (today claude-code for a Claude subscription; CONTRACTS §3).
    - The system prompt comes from `~/Tandem/AGENTS.md` and `CONTEXT.md`, plus the skills in `Skills/`.
    - Bridge commands: `chat.send` (streams `run` events into the chat UI), `agents.list` (snapshot), `chat.mention` (@agent hands off to that agent's harness, shown as a lane).
    - The main agent also gets the user's MCP servers from `Data/mcp.json` (the format `senses/mcp.mjs` uses). Their secrets live in the Keychain; get them through a senses endpoint that answers only the brain's token.
  - Done when:
    - Live check (logged): chat answers on a Claude subscription, on ChatGPT, on a Gemini key and on Ollama, each switched through `models.toml`.
    - The UI chat page shows the reply streaming.
    - @mentioning a folder agent shows a lane with progress and a result.

- [x] **T5.10 Default agents as folders**
  - Do:
    - Today's hardcoded `SUBAGENTS` (`senses/subagents.mjs:7`) become `templates/workspace/Agents/_templates/{scout,builder,writer,reviewer,tidier}/AGENT.md`. Each entry has `id, label, type, hint, role`: `label` → `name`, `type` → `type:`, `role` → the Markdown body, `hint` → `description`. There are no tool lists: tools come from `type`.
    - The starter templates: `fitness-coach` from the prototype's agent data (`design/app/core.js:152`). `coding-agent` and `project-assistant` have no source beyond their names; write a short first draft each and mark it `draft: true` for the owner to review.
    - `AGENT_TYPES` (`senses/agents.mjs:15`) stays as **tool profiles**, used through `type:`.
    - Remove the hardcoded list from the routing path once the brain serves the snapshot.
  - Done when: the existing `agents`, `subagents` and `jobs` tests in senses are green, and switching on a template (copying it out of `_templates/`) makes it appear in the sidebar.

## Gate M5
`brain` pytest green; `senses` and `ui` suites green; T5.9's live checks logged. Phase-1 criteria 3 and 4 (README) are true in the running app; criterion 5 is true with `connectors/fake` (real sending is checked in M8).
