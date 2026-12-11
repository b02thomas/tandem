# Tandem · Phase 1 implementation plan: the app

You are implementing Phase 1 of **Tandem**, a personal agent workspace for macOS. Tandem is built from the open-source Jarvis app (AGPL-3.0). This folder is your complete brief. Read this file fully, then [CONTRACTS.md](CONTRACTS.md), then work through the milestones in order.

Phase 1 = the app with all its functions. Phase 2 (later, not yours) = the voice/overlay update.

## Sources of truth

| What | Where | Use it for |
|---|---|---|
| The design (every page, every interaction) | `design/jarvis-app.html` + `design/app/*.js` + `design/app/app.css` | Copy behaviour and look from here. Open it in a browser. |
| First-run onboarding design | `design/onboarding.html` | M7 |
| Page requirements (PRDs) | `design/jarvis-prds.md` and the `prd:` block in each `J.page(...)` in `design/app/*.js` | M8 |
| Prototype tests (Playwright) | `design/tests/*.mjs` | Port to `ui/test/` in M4 |
| Architecture: modules, repo tree, workspace tree | `docs/project-structure.html` (open in a browser) | Layout and module interfaces. Where it disagrees with this folder, **this folder wins** (it records later decisions). |
| Source code to start from | `jarvis/` (a clone of github.com/EricTechPro/jarvis at commit `af7465f`) | M0 imports it |
| Interfaces and file formats | [CONTRACTS.md](CONTRACTS.md) | Every milestone |

## Decisions (final, do not re-open)

1. **Fresh repo.** A new Git repo at `/Users/benediktthomas/orca/projects/Steve/tandem/`, with no Jarvis history and no `upstream` remote. The code remains AGPL-3.0: keep `LICENSE`, `THIRD_PARTY_NOTICES.md` and the credits on the About page.
2. **Name.** Tandem, bundle id `app.tandem.desktop`, workspace folder `~/Tandem/`, Second Brain folder `~/Desktop/<first name typed in onboarding>/Projekte/`.
3. **Subscriptions.** Keep all of them:
   - Sign-ins for Claude (through Claude Code) and ChatGPT (browser + localhost callback).
   - API keys for Gemini, Grok, OpenRouter, DeepSeek, Kimi/Moonshot, GLM, MiniMax, Xiaomi MiMo, OpenCode and Hugging Face.
   - Local servers: Ollama, LM Studio and custom OpenAI-compatible URLs.
4. **Gemini uses an API key** for chat and for Gemini Live voice. The Gemini CLI is only a harness, with its own Google login. Tandem never does a Google sign-in for models.
5. **Agents and harnesses are folders.** `~/Tandem/Agents/<name>/AGENT.md` and `~/Tandem/Harnesses/<name>/HARNESS.toml`. The database only indexes what the folders say.
6. **Runs live in their agent's folder:** `~/Tandem/Agents/<name>/runs/<run-id>/`. This was the owner's answer "no move them", read as "keep runs under Agents/"; if the owner corrects it, only T5.4 and T1.3 change.
7. **"Download" for a missing CLI** runs the `install` command from its `HARNESS.toml`, after an approval card.
8. **The folder loader lives in the Python brain from day one.** Node code gets the snapshot over HTTP from the brain.
9. **Brain** = Python 3.13 + uv + `deepagents`.
   - **Senses** = the existing Node sidecar, which keeps models, sign-ins, keys and voice.
   - **Shell** = the existing Tauri 2 / Rust app.
   - **UI** = plain HTML/CSS/JS ES modules ported from the prototype.
10. **Gmail, Google Calendar and Google Drive connect through Composio** (managed OAuth; owner decision 2026-12-11, replaces the own Google Cloud OAuth client).
    - Composio sits behind the brain's `connectors/` module. Agents only see Tandem tools (`inbox.draft`, `calendar.read`, `drive.search`, ...), never Composio tools. Anything sent still goes only through an approved card (§9 of CONTRACTS).
    - The Composio API key stays in senses (Keychain through `secrets.mjs`); senses proxies Composio calls (CONTRACTS §3). Composio is a swappable transport: the connector interface does not change.
    - Drive scope in Phase 1: read and search; anything that writes or shares prepares a card.

## Which copy of this plan you tick

T0.1 copies this folder into the new repo. From then on, **`tandem/docs/phase-1/` is the live copy**: tick boxes and write LOG.md there and commit them with the work. The copy in `Steve/docs/phase-1/` stays as it was.

## Existing Jarvis features the brain takes over

Senses (the old sidecar) already has several features that Phase 1 rebuilds in the brain:

| Senses file | What it does today | Brain owner |
|---|---|---|
| `jobs.mjs` | scheduled jobs, `Data/jobs.json` | Scheduler (T5.7) |
| `brain.mjs`, `store.mjs` | memory pass, commitments memory, sessions | Memory (T5.8) |
| `secondbrain.mjs` | Second Brain locations | Workspace (T5.2) |
| `mcp.mjs` | the user's MCP servers, `Data/mcp.json` | main agent (T5.9) |
| `sync.mjs` | memory sync between computers | stays in senses in Phase 1 (logged as DEVIATION) |

The rule for every row: the brain imports the existing data once, then the old code path either calls the brain or is switched off. Two live copies of the same feature are never allowed. The overlay chat (voice, Phase 2) still runs through senses in Phase 1; its memory writes go to the brain (`POST /memory/note`).

## How to work

Each milestone file is a list of tickets. For every ticket:

1. Read the ticket and every file it names before editing.
2. Implement the smallest change that meets **Done when**.
3. Run the ticket's checks plus the milestone's standing checks. They must be **green**: exit code 0, output pasted into the ticket log.
4. Tick the box in the milestone file and add one line to `docs/phase-1/LOG.md`: `T<id> · <date> · <commit> · <check command> → <result>`.
5. Commit. Then move on to the next ticket.

A ticket is done only when its **Done when** is observably true. If a check cannot run (missing hardware, missing account), write `BLOCKED: <reason>` in LOG.md and stop that ticket. Never mark it done.

When the code disagrees with a fact in this plan, the code wins. Write the disagreement into LOG.md (`FACT CHANGED: <plan says> / <code says> / <file:line>`) and adapt.

## Rules

- **Git:**
  - One branch per milestone, named `<type>/m<N>-<slug>` (e.g. `feat/m3-processes`). Squash-merge into `main` once the milestone gate is green.
  - Commit subjects use `type(scope): description`, lowercase and imperative. Types: feat, fix, chore, docs, refactor, test, perf, ci.
  - Stage files by name; never `git add -A` or `git add .`.
  - Never use `--no-verify`, and never force-push.
  - End each commit message with the co-author line your tool requires.
- **Secrets:** API keys and tokens go only into the macOS Keychain (through `secrets.mjs`), never into files, logs or test fixtures. Tests use fake values like `sk-test-1234`.
- **New dependencies** (npm, uv): before adding one, record name, version, weekly downloads, repo and licence in `docs/phase-1/DEPENDENCIES.md`, and justify any install script. Commit the lockfile in the same commit.
- **Safety:** every tool that touches files, commands, URLs or other apps goes through the existing safety layer (`senses/safety.mjs`, today `showcase/tauri/sidecar/safety.mjs`). Add a test case with every rule change.
- **Tests go through interfaces.** Test a module through its interface with the fake named in CONTRACTS.md, never through its internals.
- **Examples are data.** Provider names, CLI names, agent names and page names live in config, folder files or test data, never in `if`/`switch` chains. A table that maps a name to a function is data.
- **Copy the prototype faithfully.** Visual and interaction details come from `design/`. When a design detail is impossible, log it in LOG.md and pick the closest option.

## Milestones

| # | File | Result |
|---|---|---|
| M0 | [M0-bootstrap.md](M0-bootstrap.md) | Fresh repo, green baseline |
| M1 | [M1-rename.md](M1-rename.md) | Jarvis is Tandem, user data migrated |
| M2 | [M2-layout.md](M2-layout.md) | Repo in the target layout |
| M3 | [M3-processes.md](M3-processes.md) | Shell starts senses + brain; models gateway; Bridge; tools over MCP |
| M4 | [M4-ui.md](M4-ui.md) | Workspace window with the full prototype UI on the fake Bridge |
| M5 | [M5-brain.md](M5-brain.md) | Brain modules: Store, Workspace, Harness, Cards, Memory, Scheduler; main agent chat |
| M6 | [M6-models-signins.md](M6-models-signins.md) | Settings → Models & sign-ins and harness detection, for real |
| M7 | [M7-onboarding.md](M7-onboarding.md) | New first-run onboarding |
| M8 | [M8-pages.md](M8-pages.md) | All 12 pages on real data, connectors, packaging, release check |

Each milestone ends with a **gate**, a list of checks that must all be green before you merge. After every gate, the full test suites of all layers run together:

```sh
(cd senses && npm test)                # Node (existing suite)
(cd brain && uv run pytest)            # Python (from M3 on)
(cd ui && npm test)                    # Playwright against the fake Bridge (from M4 on)
./scripts/build.sh dev                 # debug build of the whole app (from M2 on)
```

## Phase 1 is done when

1. The app starts as **Tandem** on a fresh macOS user and on this Mac. On this Mac, existing Jarvis data, keys and settings are migrated.
2. Onboarding runs end to end: it creates `~/Tandem/` and `~/Desktop/<Name>/Projekte/`, signs in to Claude and ChatGPT in the real browser, and saves a Gemini key.
3. Chat with the main agent works on a Claude subscription, on ChatGPT, on a Gemini key and on a local Ollama model.
4. Creating `~/Tandem/Agents/x/AGENT.md` shows agent x in the sidebar and in @mentions within 2 s. Deleting the folder removes it.
5. An agent prepares a card. You can snooze it to a chosen hour, it comes back on time, and Send works only after approval.
6. All 12 pages show real data. Gmail, Google Calendar and Google Drive are connected (via Composio).
7. All four suites above are green, and the release build installs and starts.
