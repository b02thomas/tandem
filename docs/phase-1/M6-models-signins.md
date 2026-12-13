# M6 · Settings → Models & sign-ins, for real

Branch `feat/m6-models`. Design: the `models` tab in `design/app/pages-5.js` (open `design/jarvis-app.html` → Settings → Models & sign-ins). Contracts: CONTRACTS §3, §8, §10.

The design shows five groups: Subscriptions (Claude, ChatGPT · Codex), Command-line tools, API keys (Gemini first, "chat and Live voice"), Local models, and Default model per role. Every value comes from the brain; none is hardcoded in the page.

- [ ] **T6.1 Sign-ins through the existing code**
  - Do:
    - Subscription rows come from `auth.state`. The buttons call `auth.login`, `auth.cancel`, `auth.code` (Claude only) and `auth.logout`, and progress comes from `auth` events.
    - Show "Signed in · account · plan" only where `account`/`plan` are known. Sources:
      - Claude: gg-core `claudeCodeAuthStatus` (the app's store only keeps a marker).
      - ChatGPT: the stored credentials.
    - Add those two fields where the objects are built, otherwise they never reach the UI: the `providers` map in `senses/sidekick.mjs` (around line 2309) and `signInCards` in `senses/providers.mjs:42-43` (sidekick only calls it at ~2861).
  - Done when:
    - Senses test (extend `test/cp13-providers.test.mjs`): `account` and `plan` are present when the fake status has them, and absent otherwise.
    - The UI test against the fake: the ChatGPT row has no "Paste code".
    - Live check (logged): sign in to ChatGPT from Settings → the real browser opens → back in the app the row shows "Signed in"; Cancel while waiting returns to "Not signed in".

- [x] **T6.2 Harness detection**
  - Do:
    - The CLI rows list every `Harnesses/*/HARNESS.toml` that has a `[detect]` table.
    - `harness.detect(name)` uses `probe` when set (built-in table: `claude-code` → app-managed Claude Code status, `codex` → `probeCodex`; both reached through senses `GET /harness/probe?name=`). Otherwise it runs `version` and `login_status` with a 5 s timeout.
    - Results are cached and refreshed on "Check again" and on window focus.
  - Done when: pytest with a fake exec covers installed, missing and signed-out; adding `Harnesses/hermes/HARNESS.toml` with a fake `version` command makes a "Hermes" row appear without code changes.

- [ ] **T6.3 Download = install command after approval**
  - Do:
    - "Download" shows an approval card with the exact `install` command.
    - After Approve, the command runs through the safety layer (`senses/safety.mjs`); its output streams to the row as "Installing…". Then detection re-runs.
    - The safety layer gets a rule for "install command from a built-in or user HARNESS.toml". Add a test case with the rule (AGENTS.md rule).
  - Done when:
    - The safety test is green.
    - A pytest with a fake install command flips the row to installed.
    - Without approval, nothing runs (a test asserts that exec was not called).

- [ ] **T6.4 API keys**
  - Do: "Add key" → a password field → `keys.set`. The row then shows "Key in Keychain · •••• last4". The last 4 characters come from senses, never from the UI's own copy. Remove = `keys.delete`. Gemini is the first row and is labelled "chat and Live voice".
  - Done when: the senses test asserts the value is not echoed or logged and only last4 is returned; the UI test passes.

- [x] **T6.5 Local models and roles**
  - Do:
    - The local rows use today's `local.mjs` detection (Ollama, LM Studio, custom servers up to 8).
    - "Default model per role" writes `_config/models.toml` through the brain. The options are `models.list()` from senses plus the harness names from the snapshot (CONTRACTS §10); Claude subscription models are allowed because they run through the claude-code harness.
  - Done when: pytest checks that writing a role produces valid TOML, and that a role pointing at a model no longer available falls back to the first runnable model with a notification.

## Gate M6
The `mdl` UI flow runs against the live brain. All suites are green. T6.1's live check is logged.
