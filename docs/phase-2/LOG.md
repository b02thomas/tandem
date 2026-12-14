# Phase 2 · Live-Log

Format pro Ticket: `T<id> · <YYYY-MM-DD> · <commit> · <check command> → <result>`
Blocker: `BLOCKED: <Grund>`
Abweichungen: `DEVIATION (<id>): <Was & Warum>`
Fakten-Korrekturen: `FACT CHANGED: <Plan> / <Code> / <Datei:Zeile>`

## Offene externe Voraussetzungen (Owner)
- **M14 Live-Test:** Eigener Composio-API-Key (BYOK) + Test-Accounts für Outlook und Gmail.
- **M12 Live-Test:** Aktive Logins/Keys für Claude, ChatGPT, Gemini (optional Ollama lokal).
- **M13b / M15 Signierung:** `Tandem Self-Signed` Zertifikat im Keychain (oder Apple Developer ID Application).

## M9 · Identität und echte Benutzerdaten
- T9.1 · 2026-12-14 · feat/m9-identity · `cd brain && uv run --frozen pytest -q -W error::RuntimeWarning` → 187 passed (`workspace.profile`, `hello.profile`, `_config/owner.md` Watcher, `os.walk` Directory-Pruning, Sonderzeichen/Unicode/Overrides).
- T9.2 · 2026-12-14 · feat/m9-identity · `rg -i "\bAlex\b|\bAB\b" ui/ --glob '!adapters/fake*.js' --glob '!test/**'` → 0 hits; `cd ui && node test/live.mjs --fresh && npm test` → contract (35 commands), mux, agents, 9/9 Playwright specs & live onboarding (`Ada OS`, `Ada Proof`, `AP`, `3 projects · 1 agent`) passed.
- T9.3 · 2026-12-14 · feat/m9-identity · Read-only scratch copy of `~/Tandem/` (`_config/owner.md` + `Data/settings.json` + `Data/tandem.db`) → `{'name': 'Benedikt', 'initials': 'BE', 'workspaceInitial': 'B', 'workspaceTitle': 'Benedikt OS', 'secondBrainRoot': '~/Desktop/Benedikt/Projekte', 'configured': True}` without modifying user files.
- REVIEW (Gate M9) · 2026-12-14 · cold Code-Guardian diff review (`98715961-e53e-4006-a8ce-0e4151056aae`): 6 CONFIRMED findings (DOM XSS in `chat.js`/`projects.js`, `_OWNER_NAME_RE` newline/bold edge cases, symbols-only name & `ß` initial cap, `ui/brain.js` watcher notifications + seq guard, `fake.js` 1:1 parity + §10 settings overrides, `existing` vault `projects` subdir sync + `os.walk` pruning) — all 6 fixed and covered by regression tests. Also guarded `resolveSystemClaude` in `senses/sidekick.mjs` during isolated `TANDEM_DATA_DIR`/`TANDEM_FAKE_LOGINS` test runs.

