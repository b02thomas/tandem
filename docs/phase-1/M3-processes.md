# M3 · Processes: shell starts senses + brain, models gateway, Bridge, tools over MCP

Branch `feat/m3-processes`. Contracts: [CONTRACTS.md](CONTRACTS.md) §1–§4.

The two riskiest parts of Phase 1 come first, as **tracer bullets**: the thinnest end-to-end path that proves a connection works. T3.4 is brain → senses → a real model. T3.6 is a Claude subscription driving brain tools over MCP. If either cannot be made to work, stop and write `BLOCKED` with the evidence; the owner decides the fallback.

- [x] **T3.1 Brain skeleton**
  - Do:
    - Create `brain/` as a uv project, Python 3.13, package `tandem_brain`.
    - Server: a WebSocket that answers `hello` with `{version, commands: [...]}`, plus HTTP `GET /health`.
    - Read `TANDEM_TOKEN`, `TANDEM_HOME` and `TANDEM_BRAIN_PORT` in one config module.
    - Log to `Data/logs/brain.log`.
    - Candidate dependencies (go through DEPENDENCIES.md first): `deepagents`, `langgraph-checkpoint-sqlite`, `langchain-openai`, `websockets` or `starlette`+`uvicorn`, `watchdog`, `pyyaml`, `mcp`. Pin exact versions in `uv.lock`.
  - Done when: `uv run pytest` passes these tests:
    - A wrong token gets 401 / the socket is closed.
    - `hello` lists the commands.
    - `/health` returns 200.

- [x] **T3.2 Supervisor for two children**
  - Do:
    - Generalise `desktop/src/sidecar.rs` into `supervisor.rs`, which starts senses (as today) and the brain (`uv run` in debug; the bundled Python in release, see M8).
    - Per launch, generate the token and two free ports and pass the env from CONTRACTS §1.
    - Apply today's crash backoff and process-group kill to both children.
    - Add the Tauri command `bridge_info()`.
  - Done when:
    - `./scripts/build.sh dev` → the app starts both processes, and `curl -H "Authorization: Bearer <token>" 127.0.0.1:<port>/health` answers for both. Read the token from a debug-only log line, which is removed before the gate.
    - Killing the brain (`kill <pid>`) makes the supervisor restart it within 3 s.
    - Quitting the app leaves no child process (`pgrep -f tandem_brain` is empty).

- [x] **T3.3 Senses HTTP server**
  - Do:
    - Add `senses/server.mjs`, started from `sidekick.mjs`, listening on `TANDEM_SENSES_PORT` with bearer auth.
    - `GET /health`.
    - `GET /v1/models` built from today's `runnable()` / provider list. Claude subscription models are listed with `harnessOnly: "claude-code"`, set in the provider table as data.
  - Done when: a new `senses/test/server.test.mjs` passes: 401 without a token; the model list comes from a fake auth state; `npm test` is green.

- [x] **T3.4 Tracer bullet: chat completions through the gateway**
  - Do:
    - Implement `POST /v1/chat/completions`: OpenAI request → the provider call `sidekick.mjs` uses today (gg-ai) → OpenAI SSE chunks, including `tool_calls` deltas.
    - Return 400 `use_harness` for any model listed with `harnessOnly` (CONTRACTS §3).
    - In the brain, add `models.chat_model(id)` per CONTRACTS §3.
  - Done when:
    - The senses test drives a fake provider through tool-call and text streams.
    - The brain test runs `chat_model` against a stub server.
    - **Live check** (logged): the brain gets a streamed answer from one real API-key or ChatGPT model and from local Ollama, if Ollama is installed.

- [x] **T3.5 Brain MCP server**
  - Do:
    - Serve `/mcp` (streamable HTTP) from the brain with one tool, `echo(text)`.
    - Use per-run tokens from the run-token registry in `server/` (`mint(tools) -> token`, `check(token, tool)`). The Harness (T5.4) calls `mint` later; here the test calls it directly.
  - Done when: a pytest calls `echo` through an MCP client; an unknown token is refused; a valid token cannot call a tool outside its list.

- [x] **T3.6 Tracer bullet: Claude subscription drives brain tools**
  - Do: a minimal `brain/src/tandem_brain/harness/adapters/claude_code.py` starts the app-managed Claude Code headless.
    - Get its binary path and environment from senses `GET /harness/probe?name=claude-code` (`path`, `env`). The env must include `CLAUDE_CONFIG_DIR` from `claudeCodeEnv()`, otherwise it uses `~/.claude` or no sign-in. Today `claudecode.mjs` drives Claude Code through the Agent SDK, not CLI flags; take the binary and env from there and use the CLI's headless JSON mode (`claude --help`).
    - Give it the brain's `/mcp` with a run token.
    - Task: "Call echo with 'hi' and tell me what it returned".
  - Done when (live check, needs this Mac's Claude sign-in): the run's events contain a tool call to `echo` and a final result containing `hi`. Log the transcript excerpt. If Claude Code cannot reach an HTTP MCP server, try stdio via a small `tandem-mcp` bridge script; if both fail, write `BLOCKED`.

- [x] **T3.7 Auth and keys endpoints**
  - Do:
    - `/auth/state`, `/auth/login`, `/auth/cancel`, `/auth/code` (Claude only), `/auth/logout`, `/keys/set`, `/keys/delete` and `/events` (SSE) in senses, wrapping today's functions (CONTRACTS §3).
    - `tell()` in `oauthLogin` emits only while onboarding is running (`sidekick.mjs:1711`); make it always emit an `auth` event, keeping the `say()` bubbles for the overlay.
    - The brain relays these as Bridge commands `auth.*`/`keys.*` and events `auth`.
    - `/keys/set` routes explicitly (CONTRACTS §3): provider ids to `apiKeyLogin`, every other id (e.g. `composio`) to `secrets.mjs`.
  - Done when:
    - A senses test sets `composio` to a fake value and reads it back through `secrets.get` (with a stubbed Keychain), and an unknown id is never silently dropped.
    - Senses tests: the state shape equals today's objects; Claude login emits `browser` then `done` with the existing login fake `test/cp13-fakeclaude.mjs`; ChatGPT has no login fake yet, so inject a stub for gg-core's `loginChatGPT` and test it the same way; the key value never appears in logs (grep the test log).
    - A brain test checks the relay with a stub senses.

- [x] **T3.8 Workspace snapshot endpoint (stub)**
  - Do: `GET /workspace/snapshot` in the brain returns `{agents: [], harnesses: []}` for now. Senses gets a client for it, unused until M5.
  - Done when: a test covers auth and shape.

## Gate M3
All suites green. Live checks T3.4 and T3.6 logged. The app starts and stops cleanly 5 times in a row (script `scripts/smoke-start.sh`, which counts processes before and after).
