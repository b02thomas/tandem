# Contracts: interfaces and file formats

Every milestone builds against these. Change a contract only on purpose: update this file in the same commit, and say why in LOG.md.

## 1 · Processes

```
Tauri shell (Rust, desktop/)
 ├─ supervisor: starts, restarts, stops the two children; makes one random token per launch
 ├─ senses  (Node, senses/)   127.0.0.1:<TANDEM_SENSES_PORT>   models gateway, sign-ins, keys, voice
 ├─ brain   (Python, brain/)  127.0.0.1:<TANDEM_BRAIN_PORT>    WebSocket for the UI, HTTP for senses, MCP for CLI harnesses
 ├─ workspace window (ui/)    → Bridge (WebSocket) → brain
 └─ overlay (ui/overlay/)     → existing stdin/stdout JSON lines → senses   (unchanged in Phase 1)
```

- The supervisor generalises today's `sidecar.rs` (spawn, piped stdio, crash backoff `[1, 3, 10]` s, process-group kill) to two children.
- The supervisor passes the following environment to both children:

  | Variable | Meaning |
  |---|---|
  | `TANDEM_TOKEN` | 32 random bytes, hex |
  | `TANDEM_HOME` | default `~/Tandem` |
  | `TANDEM_BRAIN_PORT`, `TANDEM_SENSES_PORT` | ports picked free at launch |

- The UI gets the token and port through the Tauri command `bridge_info() -> { port, token }`.
- Everything listens on 127.0.0.1 only. Every request carries `Authorization: Bearer <token>`; the WebSocket carries it as the first message. Anything else gets 401 and the connection is closed.
- Every process logs to `~/Tandem/Data/logs/<process>.log`, rotated at 5 MB. Logs never contain tokens or keys; redact them with the existing `redactValue` in senses and the same rule in the brain.

## 2 · Bridge (UI ↔ brain, WebSocket)

Interface in `ui/brain.js`:

```js
request(cmd, args) -> Promise<result>   // rejects with { code, message }
on(event, fn) -> unsubscribe
```

Adapters: `ui/adapters/ws.js` (real) and `ui/adapters/fake.js`, which is the prototype's in-memory data and behaviour, moved out of `design/app/core.js`.

Wire format: JSON text frames.

```json
→ {"id": 7, "cmd": "cards.snooze", "args": {"id": "c1", "until": "2026-12-12T09:00"}}
← {"id": 7, "ok": true, "result": {...}}
← {"id": 7, "ok": false, "error": {"code": "not_found", "message": "No card c1"}}
← {"event": "changed", "data": {"entity": "card", "id": "c1", "by": "you"}}
```

- **Commands** are namespaced by module: `store.*`, `chat.*`, `cards.*`, `agents.*`, `runs.*`, `memory.*`, `models.*`, `auth.*`, `keys.*`, `harness.*`, `settings.*`, `workspace.*`, `onboarding.*`, `gmail.*`.
  - `gmail.sync {account}` accepts an enabled Gmail connection's `connectedAccountId`. It returns `{changed}` and updates the thread index. Google authorization and sending remain separate.
  - The full list is whatever the UI calls. Every `request()` in `ui/` must exist in both adapters; `ui/test/contract.test.mjs` checks this by scanning `ui/` for `request('`.
  - The brain forwards `models.*`, `auth.*` and `keys.*` to senses (§3).
- **Events:**

  | Event | Data |
  |---|---|
  | `changed` | `{entity, id, by}` |
  | `card` | `{id, status}` |
  | `run` | `{runId, agent, kind: step\|progress\|ask\|result, data}` |
  | `notify` | `{title, body, kind}` |
  | `auth` | `{provider, phase: browser\|status\|done\|error, text?}` |
  | `harness` | `{name, installed, version?, signedIn?}` |
  | `workspace` | `{agents, harnesses}` (sent after any folder change) |
  | `context` | `{activeView, selection}` (UI → brain, fire-and-forget) |

- The UI reconnects with backoff, then re-requests what it shows. Commands are never re-sent automatically.

## 3 · Senses HTTP API (brain → senses)

All endpoints take `Authorization: Bearer <token>`.

| Endpoint | Does | Built from |
|---|---|---|
| `GET /v1/models` | Models usable now: `[{id: "provider:model", name, provider, vision, tools, contextWindow}]` | `providers.mjs`, `runnable()` in `sidekick.mjs` |
| `POST /v1/chat/completions` | OpenAI-compatible, `stream: true` (SSE) and `tools`. For API-key, ChatGPT and local providers. | gg-ai streaming used by `sidekick.mjs` |
| `GET /auth/state` | `{providers: [...], oauth: [...], apikey: [...]}`: the same objects `sidekick.mjs` builds today (`providers` around line 2309, `oauth: signInCards(...)` ~2861, `apikey: keyCards(...)` ~2862; note that `keys` in that object means **hotkeys**, not API keys), plus `account` and `plan` where known | `refreshAuth()` |
| `POST /auth/login {provider}` | Starts the existing `oauthLogin`; progress goes out as `auth` events. Today `tell()` only emits while `onboarding` is set (`sidekick.mjs:1711`), so it must emit always. | `sidekick.mjs:1706` |
| `POST /auth/cancel` · `POST /auth/code {code}` · `POST /auth/logout {provider}` | Existing cancel, Claude-only paste code (ChatGPT refuses a pasted code on purpose: `sidekick.mjs:1723`, pinned by `test/cp13-providers.test.mjs:88`), sign-out | `cancelLogin`, `ask()` |
| `POST /keys/set {id, value}` · `POST /keys/delete {id}` | Provider ids (gg-core `AUTH_PROVIDERS`) go to the existing `apiKeyLogin` path (today gg-core's auth file `~/.gg/auth.json`, see LOG.md FACT CHANGED); every other id (e.g. `composio`) goes to the Keychain through `secrets.mjs`. The response carries only `last4`; `value` is never logged or echoed. Today `apiKeyLogin` silently ignores unknown ids (`sidekick.mjs:1761-1764`), so the routing must be explicit. | `apiKeyLogin`, `secrets.mjs` |
| `POST /composio/link {toolkit, alias}` → `{redirect_url, request_id}` · `GET /composio/link/:id` | Starts a Composio Connect Link (managed OAuth, several accounts per toolkit); the brain opens `redirect_url` through the safety layer's link check | Composio REST v3 via `fetch` (no SDK) |
| `POST /composio/execute {slug, arguments, account, grant?}` | Runs one Composio tool for a connected account. Only slugs on a data allow-list (`senses/composio-slugs.json`) pass. Write and send slugs also need `grant`: a one-time token bound to one approved card, minted by the brain at `cards.decide(send)` and checked once. | Composio REST v3 |
| `GET /composio/accounts` · `DELETE /composio/accounts/:id` | List and disconnect connected accounts | Composio REST v3 |
| `GET /harness/probe?name=` | Built-in harness probes (§8): `{installed, version, path, signedIn, env}`. `env` holds what the brain must set to run that CLI, e.g. `CLAUDE_CONFIG_DIR` from `claudeCodeEnv()`, so the app-managed Claude Code uses the app's sign-in and not `~/.claude`. | `probeCodex`, gg-core Claude Code status, `claudeCodeEnv()` (`sidekick.mjs` ~959) |
| `POST /memory/note` (brain-side) | senses' overlay chat writes memory into the brain | §4 |
| `GET /events` | SSE stream of `auth` events for the brain to relay | new |

- **Claude subscription models (`claude:*`) are not served by `/v1/chat/completions`.** Claude Code runs the agent loop itself and calls our tools over MCP (`claudecode.mjs:1-3`). A Claude subscription is therefore used through the `claude-code` harness (§5, §7), which gets the brain's tools over MCP. Data, not a branch: `/v1/models` marks such models `harnessOnly: "claude-code"`. A request for a `harnessOnly` model on `/v1/chat/completions` returns 400 `use_harness` with that harness name. Today only Claude subscription models carry the flag.
- The brain's model adapter is one factory, `models.chat_model(model_id)`. It returns a LangChain chat model pointed at `/v1/chat/completions`, e.g. `ChatOpenAI(base_url=..., api_key=token, model=model_id)`. There is no custom chat-model class unless the OpenAI client cannot carry a needed feature; log the reason in LOG.md if you write one.

## 4 · Brain HTTP and MCP (senses and CLI harnesses → brain)

| Endpoint | Does |
|---|---|
| `GET /workspace/snapshot` | The Workspace snapshot (§6) for Node code that still needs agent definitions |
| `POST /memory/note` · `GET /memory/recall?q=` | Memory for the overlay chat that still runs in senses |
| `/mcp` (streamable HTTP) | The brain's tools as an MCP server, for the `claude-code`, `codex` and `gemini-cli` harnesses. Auth: a per-run token, scoped to that run's tool list. |

**Tools are defined once** in `brain/src/tandem_brain/tools/`: a JSON schema plus a Python function. Two transports carry the same definitions: in-process for deepagents, and MCP for CLI harnesses. Dialog tools come from the prototype: each `J.dlg(key, {tool: '...'})` with a non-empty `tool` becomes one tool. There are 29 `J.dlg`; `mdl-code` and `mdl-custom` are UI-only and `__keys` has `tool: ''`, which leaves 26. Most call `Store.apply()`. `export_accounting` returns a file; `connect_app` and the add-account tool go to Connectors (M8). Each module registers its own tools (`cards.prepare` in Cards, `memory.note` in Memory).

## 5 · Brain modules (Python, `brain/src/tandem_brain/`)

Interfaces are as on `docs/project-structure.html` §2. Each module has one test file in `brain/tests/` that tests it through its interface with its fake.

| Module | Interface | Fake in tests |
|---|---|---|
| `store/` | `read(query) -> rows` · `apply(change) -> Event` (emits `changed`) · sole writer of `Data/tandem.db` (SQLite, FTS5) · `migrations/NNN_*.sql` | in-memory SQLite |
| `workspace/` | `load(root) -> Snapshot` · `watch(root, on_change)` · `scope(agent) -> Scope` with `read/write/list/search` | temp folder |
| `harness/` | `start(agent, task, inputs=None) -> Run` · `Run.events()` yields `step\|progress\|ask\|result` · `Run.answer(ask_id, yes\|no\|edit)` · `Run.cancel()` | scripted event list |
| `cards/` | `prepare(card) -> id` · `list(filter)` · `decide(id, send\|dismiss, edits=None)` · `snooze(id, until)` · `reopen_due(now)` (called by the Scheduler) | temp folder + fake clock |
| `memory/` | `note(text, source)` · `recall(query, scope=None)` · `dream()` | temp folder |
| `scheduler/` | `at(time, route)` · `every(rule, route)` · `on(event, route)`; the clock is injected | fake clock |
| `connectors/` | `sync(account) -> changes` · `send(approved_card)`; raises unless the card is approved. Google apps (Gmail, Calendar, Drive) use `connectors/composio.py` on an injected client: `SensesComposioClient` (senses §3) in the app. The Composio `user_id` is a random per-install id in Store settings, never the owner's email. | recorded fixtures through `FakeComposioClient` (no network); `connectors/fake` records sends (used until M8) |
| `triage/` · `calc/` | pure functions, no model: inbox scoring; fitness, nutrition and finance numbers, ported from the prototype's JS (`J.fit` etc. in `design/app/`) | plain inputs |
| `models.py` | `chat_model(model_id)` (§3) · `list_models()` | canned replies |
| `server/` | WebSocket (§2), HTTP + MCP (§4), run-token registry (`mint(tools) -> token`, `check(token, tool)`) | — |
| `main.py` | wires all modules; the only file that imports all of them | — |

Harness adapters live in `harness/adapters/`:
- `deepagents.py`: an in-process `create_deep_agent(...)` on `models.chat_model(...)`.
- `claude_code.py`, `codex.py`, `gemini_cli.py`: headless CLIs with JSON output and the brain's MCP tools. Port the flags and parsing from `senses` `claudecode.mjs`, `codex.mjs` and `agentrun.mjs`.
- `cli.py`: any `HARNESS.toml`.

Each run takes a Workspace snapshot when it starts, so folder edits apply to the next run.

## 6 · Workspace `~/Tandem/` (created by onboarding from `templates/workspace/`)

```
~/Tandem/
  AGENTS.md                 who Tandem is for you; hard rules (approval before send/invite/pay/delete; _raw/ read-only; no secrets)
  CONTEXT.md                router: chat/voice → main · new mail → Workflows/inbox-triage · 07:00 → daily-brief · hourly → heartbeat · 02:00 → dreaming
  _config/  owner.md  voice.md  people.md  approvals.md  models.toml
  Agents/
    main/AGENT.md
    _templates/  scout/ builder/ writer/ reviewer/ tidier/ fitness-coach/ coding-agent/ project-assistant/
    <name>/AGENT.md  memory.md  skills/  runs/<run-id>/{inputs,work,files}/  history.md
  Harnesses/  deepagents/ claude-code/ codex/ gemini-cli/  (built-in, read-only)  <yours>/HARNESS.toml
  Skills/<slug>/SKILL.md            (exists today as ~/Jarvis/Skills)
  Workflows/<name>/  numbered stages, each with CONTEXT.md
  Memory/  AGENTS.md  buffer.md  topics/  goals/  style/  dreams/
  Prepared/  <date>-<slug>.md   done/<yyyy-mm>/
  Data/  tandem.db  agent-state.db  settings.json  logs/      (machine state, never edited by hand)
~/Desktop/<Name>/Projekte/<project>/  AGENTS.md  _context/  _research/  _raw/  skills/  code/
```

- A folder under `Agents/` without an `AGENT.md` is not an agent. `_templates/` and `runs/` are never agents.
- The Snapshot lists every agent and harness: parsed fields, the source path, and `error` when invalid. An invalid file becomes a visible broken entry and never stops the brain.
- The watcher debounces 300 ms. After a change it sends the `workspace` event within 2 s.

## 7 · `AGENT.md`

YAML frontmatter followed by Markdown instructions:

```yaml
---
name: Verein-Assistent            # required, shown in the sidebar and @mentions
harness: claude-code              # required: a folder name in Harnesses/
model: claude:sonnet              # optional, provider:model; default from _config/models.toml by role
type: organizer                   # optional tool profile (today's AGENT_TYPES: maker | researcher | organizer | operator)
scope:
  read: [Projekte/Verein]         # relative to the Second Brain or ~/Tandem
  write: [Projekte/Verein/_research]
  repo: ~/code/verein-site        # optional: the harness uses a Git worktree per run
sandbox: { network: false }
tools: [calendar.read, inbox.draft, cards.prepare]   # requested; the app grants at most what Settings allows
wake: ["@Verein", "inbox:route=Verein"]
---
You answer member questions for the Verein. Read _context/satzung.md first. Never send: prepare a card instead.
```

- Unknown keys produce a warning, not an error.
- A missing `name` or `harness`, or an unknown `harness`, produces an error.

## 8 · `HARNESS.toml`

```toml
name = "Hermes"
command = "hermes"
args = ["run", "--json", "--cwd", "{scope}", "{task}"]
protocol = "jsonl"                      # jsonl | text | acp
models = ["hermes:*"]
mcp = true                              # gets the brain's tools over MCP

[detect]                                # used by Settings → Models & sign-ins
version = ["hermes", "--version"]       # exit 0 = installed; first semver in stdout = version
login_status = ["hermes", "whoami"]     # optional; exit 0 = signed in
probe = ""                              # optional: name of a built-in probe instead of the two commands above
install = "npm install -g hermes-cli"   # run only after an approval card, through the safety layer
homepage = "https://example.com/hermes"

[events]                                # JSONPath conditions mapping jsonl lines to Run events
step = "$.type == 'tool'"
progress = "$.progress"
result = "$.type == 'final'"
ask = "$.type == 'permission'"          # becomes an action card
```

Built-in probes, a name → function table:
- `claude-code` → gg-core's app-managed Claude Code and `claudeCodeAuthStatus`. A `claude` on PATH is a different install with a different login.
- `codex` → `resolveCodex` / `probeCodex` (`codex.mjs:61,72`).

The brain calls the probes through senses: `GET /harness/probe?name=`.

## 9 · Card file `Prepared/<date>-<slug>.md`

```yaml
---
id: c_01JF...
kind: reply                 # reply | event | invoice | automation | ...
app: gmail
account: Verein
goal: Verein · member questions
agent: verein-assistent
status: open                # open | snoozed | pending | done | dismissed
snooze_until:               # ISO local time when snoozed, e.g. 2026-12-12T09:00
run: run_01JF...            # the parked run in Data/agent-state.db
tool: send_approved(draft_id)
cites: [Verein/_context/satzung.md]
created: 2026-12-11T08:12
---
## Why
...
## Draft · to Markus Weber
...
```

- **The file is the truth.** The Store indexes it.
- Decide `send` → status `pending` for 5 s (undo window) → the parked run resumes → the connector sends → status `done` → the file moves to `done/<yyyy-mm>/` with an `## Outcome` section.
- Snooze → the Scheduler sets `status: open` at `snooze_until`.

## 10 · `_config/models.toml`

```toml
[roles]
chat = "claude:opus"        # main agent, chat, Classic voice
background = "codex"        # long runs, parallel subagents (a harness name: runs on that harness with its own default model)
cheap = "gemini:flash"      # triage notes, titles, summaries
local = "ollama:qwen3:8b"   # offline or private folders
```

A role value is a model id from `models.list()` or a harness name from `Harnesses/`. Never a key. An agent's `model:` overrides its role.
