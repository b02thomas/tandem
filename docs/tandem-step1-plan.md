# Tandem · Step 1 build plan (the app, all functions)

> **Superseded on 11 Dec 2026 by [`docs/phase-1/`](phase-1/README.md)**, which applies the owner's five decisions. Kept for the review history.

Status: DRAFT v2 for approval · 11 Dec 2026 · code-guardian PLAN MODE · revised after the cold review (10 CONFIRMED findings worked in)
Repo: `jarvis/` (clone of EricTechPro/jarvis, branch `main`, clean) · Prototype: `design/` · Structure: `docs/project-structure.html`

## Decided (not re-opened here)

- Name **Tandem**, bundle id `app.tandem.desktop`, workspace `~/Tandem/`, Second Brain `~/Desktop/<Name>/Projekte/`.
- Step 1 = the app with all functions; step 2 = the Jarvis update (voice keeps **Gemini Live** and **Classic**).
- All subscriptions stay: Claude, ChatGPT/Codex, API keys (Grok, OpenRouter, DeepSeek, Kimi, GLM, MiniMax, MiMo, OpenCode, HF, Gemini), local (Ollama, LM Studio, custom).
- "It is just a folder structure": agents are `~/Tandem/Agents/<name>/AGENT.md`, harnesses `~/Tandem/Harnesses/<name>/HARNESS.toml`; the database only indexes what the folders say.
- License stays AGPL-3.0 (fork); LICENSE, THIRD_PARTY_NOTICES.md and the About credits are kept.

## Facts measured on 11 Dec 2026 (the plan rests on these)

| Fact | Evidence |
|---|---|
| Sidecar is 59 `.mjs` files, 14,279 lines; tests `npm test` (`node test/run.mjs`) | `ls sidecar/*.mjs \| wc -l`, `cat … \| wc -l`, `package.json` |
| Real browser sign-in already exists for **Claude** (via Claude Code, ~140 MB download) and **ChatGPT** (localhost callback only; a pasted code is refused on purpose, `sidekick.mjs:1722`, pinned by `cp13-providers.test.mjs:88`). Paste-code exists for Claude only | `sidekick.mjs:112` `const OAUTH`, `oauthLogin()` at `sidekick.mjs:1706` |
| **Gemini, Grok, Kimi … are API-key only today** | comment above `sidekick.mjs:112`; `KEY_LINKS` in `providers.mjs:28` |
| Codex CLI is detected with `codex login status` | `codex.mjs:72` `probeCodex` |
| Wake word is configurable (`config.wakeName`); the default "jarvis" lives in **three** places | `wakename.mjs:4`, `voice/main.swift:482`, `voice-win/src/wake.rs:7`; `cleanWakeName` stores the default as `''` (`wakename.mjs:13`) |
| Data folder move has a precedent, but for **one** old name: `OLD_ROOT_NAME = 'Roamies'`, target `'Jarvis'` hardcoded | `datadir.mjs:23,31` |
| `~/Jarvis/Agents/` already holds **background-agent run folders** (files/, work/, history.md, .agent.json) | `agents.mjs:258` |
| `com.erictech.jarvis` is in 6 files: bundle id, macOS Keychain service (Swift), Linux secret-tool service, the helpers' own-window check, the installer's quit | `git grep -l com.erictech.jarvis`: `tauri.conf.json`, `hands/main.swift` (:37 `isJarvis()`, :1514), `shared/shot.swift:16` `isOurs()`, `secrets.mjs:102`, `get.sh:65`, `test/secrets.test.mjs` |
| Keychain has only `secret-get/-set/-delete`, no list | `hands/main.swift:2233-2258` |
| Rename size: counted at Phase 0 with `git -C jarvis grep -c -i jarvis` and `git -C jarvis grep -ohE 'JARVIS_[A-Z_]+' \| sort -u \| wc -l` (the first draft's numbers had no command and are withdrawn). `JARVIS_*` is read in Node, Swift (`hands/main.swift:1006`, `voice/main.swift:71,984`), Rust (`hands-win/src/act.rs:936`), the installers and CI | `git grep -n JARVIS_` |
| Hardcoded: `SUBAGENTS` (`subagents.mjs:7`, real agents) and `AGENT_TYPES` (`agents.mjs:15`, tool profiles tied to `TYPE_TOOLS`, `DEFAULT_RETURNS`, prompts) | grep |
| A folder loader already exists for skills: `~/Jarvis/Skills/<slug>/SKILL.md` with frontmatter | `skills.mjs` (`parseSkillFile`, `listSkills`, `checkSkill`) |
| Two paths leave the move with path work: 41 tracked files reference the moved folders (27 in the sidecar, mostly tests), `src-tauri/src/sidecar.rs:29`; `showcase/panel` and `showcase/desktop.html` are copied by `build.sh:8-9` | reviewer count, re-checked at Phase 2 |
| On Windows the app uses Ctrl+Shift, because Ctrl+Alt is AltGr | `sidekick.mjs:123-127` |

## Open decisions (go to you one by one before building)

1. **Repo home.** Keep the clone as a fork (own remote, `upstream` = EricTechPro) *(recommended: upstream fixes stay mergeable; `git mv` keeps rename detection)* vs a fresh repo without history.
2. **Gemini sign-in.** The prototype shows "Sign in with Google". Today Gemini is key-only, and **Gemini Live voice runs on an API key** (`@google/genai`). Options: (a) keep a Gemini API key for chat + Live and use the `gemini` CLI's own Google login only as a *harness* *(recommended)*, (b) build Google OAuth for chat. PRAEMISSE: whether a Google AI Pro subscription may be used by a third-party app through OAuth — **ungeprüft**; must be checked against Google's terms before (b).
3. **Where background-agent runs live** (they sit in `~/Jarvis/Agents/` today, the folder the new loader reads). (a) runs move to `~/Tandem/_runs/<agent>/<run>/`, `Agents/` holds only definitions *(recommended: one meaning per folder)*, (b) runs nest under `Agents/<name>/runs/`.
4. **CLI "Download" button.** (a) runs the install command from `HARNESS.toml` after an approval card *(recommended; goes through `safety.mjs`)*, (b) only opens the tool's homepage.
5. **Where the folder loader runs in step 1.** All of today's consumers are Node (`agents.mjs`, `jobs.mjs`, `skills.mjs`); the brain is Python. (a) The loader lives in the Python brain (its long-term owner) and the sidecar gets the snapshot over the Bridge *(recommended: one source of truth, no second loader to retire)*, (b) a Node loader first, ported to Python with the Harness later.

## Plan

### Phase 0 · Baseline
- [ ] 0.1 New branch `chore/rename-tandem` in `jarvis/`; `git config core.hooksPath .githooks` (their commit-msg hook).
- [ ] 0.2 Record the baseline: `npm test` in `sidecar/` and `./build.sh dev` → log in `docs/baseline-2026-12-11.md`. Failing tests at baseline are listed, not fixed.

- [ ] 0.3 **Baseline is red (measured 11 Dec, Node v26.13.1, 3 of 3 runs):** `test/cp13-providers.test.mjs:72` expects a cancelled Claude sign-in to reject with `/cancelled/i` and gets `AbortError: The operation was aborted`. gg-core rejects with that raw error when the abort lands during `auth status`, and with "Sign-in cancelled." during the login process; the test aborts at 100 ms. `test/run.mjs` stops at the first failure, so 49 test files after it did **not run**. No user sees this: `cancelLogin` (`sidekick.mjs:1703`) clears the run before the rejection arrives, and the catch returns on `!live()`. Fix, as its own commit: pin both outcomes in cp13 (`/aborted|cancelled/i`, with that reason as a comment); then run the full suite as the real baseline and list whatever else is red.
- [ ] 0.4 Count the rename size with the two commands from the facts table and log both numbers.

### Phase 1 · Rename (mechanical, one commit, behaviour unchanged)
- [ ] 1.1 Product strings, `productName`, window titles, tray, menu → `Tandem`; bundle id → `app.tandem.desktop`; `Jarvis.entitlements` → `Tandem.entitlements`.
- [ ] 1.2 Env vars `JARVIS_*` → `TANDEM_*` in **every language**: one small read helper each in Node, Swift and Rust that tries `TANDEM_X`, then `JARVIS_X`; `get.sh`/`get.ps1` accept the old names as fallbacks (public installer interface); CI renamed. Gate: `git grep -n JARVIS_` hits only those helpers' fallback lines and the installers' fallbacks.
- [ ] 1.3 Data folder → `~/Tandem`: rework `moveOldRoot` (`datadir.mjs:23-40`) from one old name to an ordered list `['Jarvis', 'Roamies']` with target `'Tandem'`; cases: only one old folder, both present (newest wins, the other is left and logged), `agent` mode never moves. `test/datadir.test.mjs:159-166` is updated and gets these cases. Run folders follow decision 3.
- [ ] 1.4 Bundle id and Keychain, all 6 files: `isJarvis()` (`hands/main.swift:37`) and `isOurs()` (`shared/shot.swift:16`) recognise the new id, otherwise pointing and screenshots treat our own overlay as a foreign app. Keychain migration: the Swift helper gets `secret-get --service <old>`; Node walks the **known name list** (the names `secrets.mjs` callers use; there is no list command), copies each to `app.tandem.desktop`, reads it back, then deletes the old item. Linux: same for the `secret-tool` service (`secrets.mjs:102`). Tests: the fake `exec` covers the Node side; the Swift side is checked by hand on this Mac (listed as a manual check).
- [ ] 1.5 Default wake word `tandem` in all three places (`wakename.mjs:4`, `voice/main.swift:482`, `voice-win/src/wake.rs:7`). A saved custom name is kept; a stored `''` (meaning "default") becomes Tandem, which is wanted since the default was never a choice. Gate: say "Tandem" with the Classic mode on this Mac.
- [ ] 1.6 Release names in `get.sh`, `get.ps1`, `release.yml` renamed together (AGENTS.md: keep them in step).
- [ ] 1.7 Note for onboarding: a new bundle id means macOS asks again for mic, accessibility and screen recording (TCC is per bundle id).
- [ ] 1.8 Gate: full `npm test` green (after 0.3); `./build.sh dev` builds; the 0.4 count re-run and the rest listed (credits, license, `rebrand.mjs` step-2 items).

### Phase 2 · Restructure into the Tandem layout (git mv only, one commit)
- [ ] 2.1 Move to the layout of `project-structure.html` §3: `desktop/` (src-tauri), `senses/` (sidecar), `overlay/` (showcase/jarvis + `showcase/panel` + `showcase/desktop.html`), `ui/` (new), `brain/` (new). Commit A: only `git mv`. Commit B: path fixes in every file `git grep` finds for the old paths (about 41, incl. 27 sidecar tests and `src-tauri/src/sidecar.rs:29`), `build.sh`, `bundle.sh`, `tauri.conf.json`, CI. Gate for B: `git grep -n 'showcase/'` = 0.
- [ ] 2.2 Gate: `git diff -M --stat` shows renames, not rewrites; tests and `./build.sh dev` as in 1.8.

### Phase 3 · Workspace window + UI
- [ ] 3.1 Tauri window `workspace` (⌃⌥J on macOS; Ctrl+Shift+J on Windows/Linux, same rule as `sidekick.mjs:123-127`), loads `ui/index.html`.
- [ ] 3.2 Port `design/app/*.js` to ES modules under `ui/` (pages, motion, onboarding); `J.*` globals become imports.
- [ ] 3.3 **Bridge** module with two adapters: WebSocket to the brain, and the prototype data as the in-memory fake.
- [ ] 3.4 The Playwright checks now live in `design/tests/` (check, ready, ac2, mot, mdl, ob3; copied out of a temp folder on 11 Dec). Port them to `ui/test/` against the fake adapter: all green.

### Phase 4 · Models & sign-ins for real (this request)
- [ ] 4.1 Settings → Models & sign-ins calls the **existing** `oauthLogin`, `cancelLogin`, `keyCards`, `signInCards`, `probeCodex` through the Bridge; no second OAuth implementation.
- [ ] 4.2 Sign-in state comes from `refreshAuth()` (`oauthOn`, `storedKeys`); the UI shows "Signed in · account · plan" only from that state.
- [ ] 4.2b The state reaches the UI through an **explicit key list**: the `providers` objects built in `sidekick.mjs` (~line 2309: `id, label, on, method, key, signedIn, keySaved, kinds, models`) and `oauth: signInCards(...)` (`sidekick.mjs:2861`). Add `account` and `plan` there. Source per provider: Claude from Claude Code's own status (gg-core `claudeCodeAuthStatus`; the app's store only holds a marker), ChatGPT from the stored credentials; verify both in a test before the UI relies on them. Missing values show plain "Signed in", and a new top-level `harnesses` list from 4.3. Without this the new fields are dropped silently. Test: extend `test/cp13-providers.test.mjs`.
- [ ] 4.3 **CLI detection is generic**: each `Harnesses/<name>/HARNESS.toml` declares `detect = ["<bin>", "--version"]`, `login_status = [...]`, `install = "..."`, `homepage = "..."`. One function `detectHarness(spec, exec)` returns `{ installed, version, path, signedIn }`; Claude Code, Codex and Gemini CLI ship as three default folders. For those three, `detect` names an existing probe instead of a PATH lookup (`probe = "codex"` → `probeCodex`/`resolveCodex`; `probe = "claude-code"` → gg-core's app-managed Claude Code in its own folder, which a `claude` on PATH is not), so there is one detection per tool, not two. User-added harnesses use the plain `detect` command. No CLI name appears in control flow; the probe table maps names to functions as data.
- [ ] 4.4 Download = decision 4; the run goes through `safety.mjs` with an approval card; a test case is added per AGENTS.md rule.
- [ ] 4.5 API keys only into the Keychain (`secrets.mjs`), never into `_config/`; `models.toml` stores role → model ids only.
- [ ] 4.6 Tests: `detectHarness` with a fake `exec` (installed / missing / signed out); oauth cancel (both outcomes from 0.3) and the paste-code path for **Claude only** with the fake agent already in `test/`; ChatGPT keeps refusing a pasted code (`cp13:88`).

### Phase 5 · Brain (Python, deepagents) and folders
- [ ] 5.1 `brain/` modules: Store (`agent-state.db`), **Workspace** (folder loader + watcher), Harness, Cards, Memory, Scheduler.
- [ ] 5.1b Follow the folder loader that already works: `skills.mjs` (`parseSkillFile`/`listSkills`/`checkSkill`: frontmatter, validation, errors as data). Decision 5 says where the loader runs.
- [ ] 5.2 Workspace interface: `load(root) -> Snapshot` and `watch(root, on_change)`. Snapshot = parsed `AGENT.md` + `HARNESS.toml` files, each validated; an invalid file shows up as a broken card with its error, never crashes the brain.
- [ ] 5.3 `SUBAGENTS` (real agents) become default folders under `Agents/`. `AGENT_TYPES` stay what they are, tool profiles (`TYPE_TOOLS`, `DEFAULT_RETURNS`, prompts, also used by `jobs.mjs`); an `AGENT.md` picks one with `type:`. Behaviour unchanged: the existing agent and jobs tests stay green.
- [ ] 5.4 A run takes the snapshot at its start; edits apply to the next run.
- [ ] 5.5 Permissions: `AGENT.md` *requests* tools and folders; the app caps them (safety rules + approval). A folder can never grant more than Settings allows.

### Phase 6 · Onboarding
- [ ] 6.1 Port `design/onboarding.html` (10 steps) to replace `showcase/onboarding`; it uses the same Bridge calls as Phase 4.
- [ ] 6.2 Custom wake word writes `config.wakeName` through `cleanWakeName` (`wakename.mjs:11`).
- [ ] 6.3 Orb size (Default / Small / Cursor) writes the existing orb prefs.

### Phase 7 · Pages on real data
- [ ] 7.1 The 12 pages in build-plan order; connectors Gmail + Calendar first.

## Your framework question: folder structure inside the agent harness

**Yes, it makes sense technically, with one condition: the harness must not read folders itself.** Put one deep module between the folders and the harness:

- `workspace.load(root) -> Snapshot` (parse, validate, resolve defaults) and `workspace.watch(root, cb)`.
- The harness takes an `AgentSpec` (instructions, model, tools, subagents, allowed paths) and maps it to `create_deep_agent(...)`. deepagents already works with files (a filesystem backend, AGENTS.md-style memory, skills folders), so the adapter is thin.
- Why the seam: tests give the harness a hand-built `AgentSpec` (no disk), and the GTM agent and Tandem share the loader while each keeps its own harness. Two adapters (Tandem, GTM) make it a real seam, not a hypothetical one.
- Three rules: (1) snapshot per run, never hot-swap mid-run; (2) the folder *requests* permissions, the host *grants* them; (3) schema-validate every file and show errors as data.

## Acceptance (frozen before code)

1. After Phase 1+2: sidecar `npm test` result equals the baseline; `./build.sh dev` succeeds; app starts as "Tandem" with secrets and `~/Tandem` migrated (fresh-profile test + migration test).
2. Phase 4: signing in to Claude and ChatGPT from Settings opens the real browser and returns to "Signed in"; cancel works for both; paste-code works for Claude; a missing Codex CLI shows "Download" and, after approval, installs and flips to its version.
3. Old run folders are not in `Agents/` (decision 3). Adding `~/Tandem/Agents/test/AGENT.md` shows the agent in the sidebar and @mentions within 2 s; deleting the folder removes it; a malformed file shows an error card.
4. The `ui/test/` Playwright suite is green against the fake adapter.

## Risks

- AGPL: shipping to others means publishing the source.
- New bundle id → macOS permissions must be granted again (handled in onboarding).
- Upstream merges get harder after Phase 2; mitigated by separate rename/move commits.
- Decision 2 premise is unverified.

## Plan Audit (Code Guardian PLAN MODE)
P1 Cross-Layer Trace: PASS after fix — the explicit key list in `sidekick.mjs` ~2309/2861 (step 4.2b) and the Claude account source (gg-core status, not the store). Verified-by: `sed -n 2306,2320p sidekick.mjs`.
P2 Scale Verification: PASS — entfaellt (no DB row iteration; the Workspace reads a few dozen files).
P3 Secrets Hygiene: PASS — no `?key=`/`?token=`; keys only in the Keychain (4.5); the Keychain migration reads back before deleting (1.4). OAuth `code`/`state` in the localhost callback is the OAuth standard.
P4 Cached-Config Safety: PASS — env reads through one helper per language (1.2), gate `git grep -n JARVIS_`.
P5 Pattern Source Quality: PASS — follows `moveOldRoot` (reworked, not just extended: 1.3), `oauthLogin`/`cancelLogin`, `createSecrets({exec})`, `skills.mjs` loader, `probeCodex`. Inherited trap named: the test runner stops at the first red file (0.3).
P6 WIP Staging Discipline: PASS — the clone is clean; no `git add .`/`-A`; the move is split into a pure `git mv` commit and a path-fix commit.
P7 Generalization: PASS — CLI names only in default HARNESS.toml folders and a probe table (data).
PLAN-REVIEW (cold): 1 arm, TEILERGEBNIS (2 items NOT CHECKED: running cp13, `./build.sh dev`) — 10 CONFIRMED / 5 SUSPECTED. All 10 CONFIRMED worked into v2; re-checked by me: `datadir.mjs:23,31`, `agents.mjs:258`, `voice/main.swift:482`, `wake.rs:7`, `sidekick.mjs:1722`, `cp13:88`, `git grep -l com.erictech.jarvis` (6 files), cp13 red 3/3 runs (closes the first NOT CHECKED item). SUSPECTED handled as steps to verify (4.2b Claude account source, 4.3 Claude Code location, 5.3 types vs agents, 3.1 Windows shortcut). Still NOT CHECKED: `./build.sh dev` → Phase 0.2. Fragment: `.code-guardian-evidence/2026-12-11--tandem-step1-plan/`.
