# Handoff: implement Tandem Phase 1

Paste everything below the line into a new Claude Code session started in `/Users/benediktthomas/orca/projects/Steve`.

---

You are implementing **Phase 1 of Tandem**, a personal agent workspace app for macOS (Tauri/Rust shell, Node "senses", Python "brain", plain-JS UI). The complete plan is in `docs/phase-1/`. You run it from start to finish, ticket by ticket, until Phase 1 is done or you hit a real blocker.

## Start here
1. Read, in this order: `docs/phase-1/README.md`, `docs/phase-1/CONTRACTS.md`, then `docs/phase-1/M0-bootstrap.md`. Read each later milestone file only when you reach it.
2. Open the design in a browser to see what you are building: `design/jarvis-app.html` (the app), `design/onboarding.html` (first run), `docs/project-structure.html` (architecture). Where `project-structure.html` and `docs/phase-1/` disagree, `docs/phase-1/` wins.
3. Start with T0.1.

## Where you are after a restart or context compaction
The plan is your memory. Before doing anything else:
- Open `tandem/docs/phase-1/LOG.md`, the live copy inside the new repo once T0.1 has run.
- Then the current milestone file there. The first unticked box is your next ticket.
- Run `git -C tandem log --oneline -5` and `git -C tandem status` to confirm.

Do not rely on what you remember from earlier in the session; re-read the ticket.

## How to work
- **One ticket at a time:**
  1. Read the ticket and every file it names.
  2. Implement.
  3. Run its **Done when** checks and the standing suites, and get them green.
  4. Tick the box.
  5. Add one LOG.md line with the command and its result.
  6. Commit.
- **Done means observed:** a check you ran and saw pass. Reading code and judging it right is not a check. If a Done-when cannot be run (needs hardware, an account or a person), write `BLOCKED:` in LOG.md, move it to the "Blocked (for the owner)" list, and continue with the next ticket that does not depend on it.
- **When the code contradicts the plan, the code wins.** Write `FACT CHANGED:` in LOG.md and adapt. When you deliberately do something differently, write `DEVIATION: <what> / <why>`.
- **Tracer bullets first:** T3.4 (brain → senses → real model) and T3.6 (Claude subscription calling brain tools over MCP) are the riskiest parts. If either fails after a real attempt, including the stdio fallback for T3.6, stop and report with the evidence. The fallback decides the architecture, so it is the owner's call.
- **Milestone end:**
  1. Run the gate.
  2. Squash-merge the milestone branch into `main` in the local repo.
  3. Write a short milestone summary at the end of LOG.md: done, blocked, deviations.
  4. Continue with the next milestone.

## Ground rules
- **Repo:** `/Users/benediktthomas/orca/projects/Steve/tandem/`, a fresh repo created in T0.1. It has **no remote**; do not create one or push anywhere unless the owner asks. Leave `jarvis/`, `design/` and `docs/` in `Steve/` as they are, except for what T0.1 copies.
- **Git:**
  - One branch per milestone, named `<type>/m<N>-<slug>`.
  - Commit subjects use `type(scope): description`, lowercase and imperative.
  - Stage files by name, never `git add -A` or `git add .`.
  - Never use `--no-verify`, never force, and never amend a commit that is already merged.
  - End every commit message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Secrets:** API keys and tokens live only in the macOS Keychain. Never write a real key into a file, test, log or LOG.md. Use fake values like `sk-test-1234` in tests. The owner's email and personal details stay out of code and fixtures.
- **Dependencies:** before every new npm or uv package, add a row to `DEPENDENCIES.md` (version, downloads, repo, licence, install scripts, why). Commit the lockfile with it. Prefer the standard library and what senses already has.
- **License:** the code is AGPL-3.0, derived from EricTechPro/jarvis. Keep `LICENSE`, `THIRD_PARTY_NOTICES.md` and the About credits.
- **Safety layer:** every tool that touches files, commands, URLs or other apps goes through `senses/safety.mjs`, with a test case per rule change.
- **This machine's hooks and skills:** this machine loads code-guardian / senior-dev hooks. Follow them for code changes. They add a pre-flight before edits and an audit after them; they do not replace the plan's checks.
- **Long commands:** anything that runs over ~2 minutes (`npm test` in senses, release builds, soak tests) runs in the background, with its output written to a log file you then read.

## Environment facts (checked 11 Dec 2026)
| Tool | Fact |
|---|---|
| Node | The system Node is v26.13.1; the app ships Node v24.22.2 (`fetch-node.sh`). Run senses tests on the bundled Node (T0.3). |
| Python, Rust | `uv` and `cargo` are installed; Python 3.13 comes via `uv python install 3.13`. |
| Playwright | Chromium is at `~/Library/Caches/ms-playwright/chromium-1243/`. In the repo, add `@playwright/test` to `ui/` (T4.4). The prototype tests in `design/tests/` show the flows; they load Playwright from an npx cache path that you should not copy. |
| Baseline | The Jarvis test suite is red at `cp13-providers.test.mjs` (T0.4 fixes it). The runner stops at the first red file. |
| Live checks | This Mac is signed in to Claude; ChatGPT, Gemini key and Ollama may need the owner. If one is missing, log the live check as BLOCKED and keep going. |

## Open item to confirm with the owner (do not wait for it)
Decision 6 in README: runs live in `Agents/<name>/runs/`. This is an interpretation of the owner's answer "no move them". Build it as written; if the owner corrects it, only T1.3 and T5.4 change.

## When to stop and report
- **Phase 1 is done:** T8.19 shows all 7 README criteria true.
- **A tracer bullet fails** (T3.4 or T3.6).
- **A Done-when needs a decision the plan does not make**, e.g. a dependency with no reputable option, or a design detail that cannot be built. Ask one specific question, with your recommendation first.
- **Five or more tickets are BLOCKED in a row.**

Your report covers:
- what is done, milestone by milestone;
- the Blocked list, with what the owner must do for each item;
- deviations;
- how to run the app and the four test suites.
