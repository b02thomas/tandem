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

## M10 · Native Tandem Designsprache
- T10.1 · 2026-12-14 · feat/m10-native-design · `node scripts/generate-icons.mjs && shasum -a 256 desktop/icons/icon.icns desktop/icons/icon.png desktop/icons/128x128@2x.png desktop/dmg/background.tiff` → alle 17 Icon-Assets + HiDPI `background.tiff` deterministisch aus dem Tandem-Open-Ring (`ui/motion/index.js:16`) regeneriert (`icon.icns`=`b0c7ec279c410d8f17d6dcfeb9a60e28a74f05cb85b1ade5f4f74c50f9ba55fc`, `icon.png`=`a462766cb3dc7cab3355f20ca0235adf5ffa1b834eb34db1208f94ab98bcdcde`, `128x128@2x.png`=`f09ab0fceba6edc1f511de38967ea54a6774c665c448cbc3ffdd73bc367388ea`, `background.tiff`=`5d210319f75aefbcda6aeee4c0a7515508317fb8086e8356a60477e49611212b`); Menüleisten-Template-Icon in `desktop/src/main.rs` via 4×4-Supersampling-SDF (`tray_icon_renders_tandem_open_ring_with_hollow_center_and_dot` grün).
- T10.2 · 2026-12-14 · feat/m10-native-design · `ui/overlay/10-dither.js`, `12-sidekick.js`, `host.js` → Tandem LED-Globus (`matrix: true`, Paletten `amber | blue | emerald | mono`, Formen `default | small | cursor`) synchronisiert Farbe, Größe und Dark/Light-Theme live über `/bridge` (`settings.get` + `changed`/`workspace`-Events) ohne Neustart.
- T10.3 · 2026-12-14 · feat/m10-native-design · `ui/overlay/{glass.js,agent.js,ask-bar.js,agent-panel.js,agent-home.js,notch.js}` + `desktop/voice/wave.swift` + `cd ui && node test/m10-overlay.mjs` → pixelartige türkise Jarvis-Optik durch native abgerundete Geist-Dark/Light-Oberflächen ersetzt; 0 Overflow, 0 Page-Errors; Screenshots in `docs/phase-2/shots/{m10-app-icon.png,m10-overlay-dark.png,m10-overlay-light.png}`.
- REVIEW (Gate M10) · 2026-12-14 · Alle 4 Suites (`brain` 187 passed, `ui` 35 commands + 9/9 Playwright specs, `desktop` 42 passed, `senses` komplett grün) + `./scripts/build.sh dev` grün. Code-Guardian Diff-Review: 3 Findings behoben (`ui/core.js:363` Fokus-Steal bei schnellem Dialog-Fokus, `ui/overlay/notch.js:783` Fallback-Name `'JARVIS'` → `'Tandem'`, `ui/overlay/host.js` Request-ID-Tracking & Stale-Socket-Guard bei `/bridge`-Sync).

## M11 · Desktop-Assistent & Voice konsolidieren
- T11.1 · 2026-12-15 · feat/m11-assistant-voice · `cd ui && node test/m11-overlay-sync.mjs` → Overlay Ask-Bar sendet `chat.send { agent: "main", via: "overlay" }` direkt über `/bridge` ans Python-Brain; Nachrichten & Antworten erscheinen bidirektional synchron im Desktop-Overlay und im Workspace-Chat (`main`), `senses/sidekick.mjs` ignoriert `answer` mit `via: 'brain'` ohne Doppelschleife.
- T11.2 · 2026-12-15 · feat/m11-assistant-voice · `cd brain && uv run --frozen pytest -q tests/test_m11_voice.py` + `cd senses && node test/m11-voice-bridge.test.mjs` → `GET /voice/context`, `POST /voice/tool` (inkl. `cards.prepare` Approval-Card & `tandem.delegate`), `POST /voice/turn` (`entity: "message"` + `Memory/buffer.md`) sowie `createTandemLiveBrain` + `createLiveCall` (`onTurn`/`onState`) grün.
- T11.3 · 2026-12-15 · feat/m11-assistant-voice · `brain/src/tandem_brain/voice.py` (`POST /voice/chat`, `POST /voice/state`) + `senses/sidekick.mjs` (`runBrainVoiceTurn`) + `test_parakeet_voice_chat_emits_unified_voice_states` → Parakeet-Voice-Pfad durchläuft `listening → thinking → executing → speaking → idle` über `chat.send("main")` ohne Gemini-Key.
- T11.4 · 2026-12-15 · feat/m11-assistant-voice · `desktop/src/main.rs` (`set_onboarding_active`, `set_onboarding_open`), `desktop/src/workspace.rs`, `ui/onboarding/onboarding.js`, `ui/overlay/host.js` → Desktop-Orb bleibt während des Onboardings zuverlässig ausgeblendet; nach Abschluss erscheint genau ein LED-Globus.
- REVIEW (Gate M11) · 2026-12-15 · Alle 4 Suites (`brain` 192 passed, `ui` 35 commands + 9/9 Playwright specs + `m11-overlay-sync.mjs`, `desktop` 42 passed, `senses` inkl. `voicemode.test.mjs` & `m11-voice-bridge.test.mjs`) + `./scripts/build.sh dev` grün. Code-Guardian Diff-Review: alle `/voice/*`-Routen hinter `BearerAuth`, keine Approval-Card-Bypässe, kein `_raw/`-Write, 2 E2E-Funde (`profile.configured` vs Onboarding-Status, `R.agentTools` Key-Mapping) behoben.

## M12 · Onboarding, Einstellungen & Modell-Rollen
- T12.1 · 2026-12-15 · feat/m12-onboarding-settings · `cd brain && uv run --frozen pytest -q tests/test_m12_hotkeys_and_roles.py` → `hotkeys` (`talk`, `type`, `area`, `workspace`) aus `Data/settings.json` + `settings.get` als einzige Quelle in `ui/preferences.js`, `ui/onboarding/onboarding.js`, `ui/pages/settings.js` & `desktop/src/main.rs` (`set_workspace_hotkey` Live-Registrierung ohne Neustart).
- T12.2 · 2026-12-15 · feat/m12-onboarding-settings · `brain/src/tandem_brain/{models_settings.py,main.py,memory/__init__.py,harness/runner.py}` + `ui/pages/models.js` → alle §13-Rollen (`chat`, `voice`, `heartbeat`, `dreaming`, `fast`) inkl. kleiner/lokaler Modelle für Heartbeat & Dreaming und deterministischem Fallback auf `chat` + `notify`-Event grün getestet.
- T12.3 · 2026-12-15 · feat/m12-onboarding-settings · `ui/onboarding/onboarding.js` + `ui/test/mdl.spec.mjs` → echte `perm_status`/`perm_request`-Abfragen, echtes WebAudio-Mikrofon-RMS-Meter (`getUserMedia`) und verifizierte Claude-/ChatGPT-OAuth-Flows inkl. Cancel/Error/Code-Pfad.
- T12.4 · 2026-12-15 · feat/m12-onboarding-settings · `rg -n "onboarding-legacy" --glob '!docs/**'` → 0 hits; `ui/onboarding-legacy/` und `senses/test/cp11-12-guide.test.mjs` entfernt, Fonts + OFL-Lizenzen nach `ui/overlay/fonts/` umgezogen, `desktop/src/main.rs` & `scripts/build.sh` bereinigt.
- REVIEW (Gate M12) · 2026-12-15 · Alle 4 Suites (`brain` 194 passed, `ui` 35 commands + 9/9 Playwright specs, `desktop` 42 passed, `senses` komplett grün) + `./scripts/build.sh dev` grün. Code-Guardian Diff-Review grün (XSS-Escaping, OFL-Lizenzen erhalten, atomare `settings.json`-Schreibweise, 0 `onboarding-legacy`-Referenzen).

## M13 · Jarvis technisch ablösen
- T13.1 · 2026-12-15 · feat/m13-retire-jarvis · `senses/sidekick.mjs` (`memoryPassNow`, `scheduleJobs`) → doppelte Jarvis-Background-Loops (`memoryPassNow`, `scheduleJobs`) im Tandem-Modus (`BRAIN_CLIENT` aktiv) deaktiviert; native Fähigkeiten (`tandem-voice`, `tandem-hands`, `safety.mjs`, `live.mjs`, Auth/Models-Gateway) bleiben unverändert aktiv.
- T13.2 · 2026-12-15 · feat/m13-retire-jarvis · `senses/scripts/prune-unused-deps.mjs`, `senses/package.json` (`npm run prune`), `senses/bundle.sh` (`--minify`, `--external:sharp`, Pruning von `.map`/`.d.ts`/`test/`/`docs/`) → `senses/node_modules` von **1,4 GB → 642 MB** (−760 MB) und `senses/dist` von **53 MB → 33 MB** (−20 MB) geschrumpft.
- T13.3 · 2026-12-15 · feat/m13-retire-jarvis · `brain/tests/test_m13_migration_and_license.py` + `desktop/tauri.conf.json` (`../LICENSE`, `../THIRD_PARTY_NOTICES.md` in `bundle.resources`) → `~/Jarvis/`-Migrationspfad (`memory.json`, `jobs.json`, `settings.json`) und AGPL-3.0-Lizenzbündelung verifiziert.
- REVIEW (Gate M13) · 2026-12-15 · Alle 4 Suites (`brain` 196 passed, `ui` 35 commands + 9/9 Playwright specs, `desktop` 42 passed, `senses` komplett grün nach Pruning & Minify) + `./scripts/build.sh dev` grün. Code-Guardian Diff-Review grün.

## M13b · Build-Schlankheit, Signierung & Release-Pipeline
- T13b.1 · 2026-12-15 · feat/m13b-build-hygiene · `desktop/voice-win/target/` (−623 MB) gelöscht, `[profile.dev]` + `[profile.dev.package."*"] debug = false` in `desktop/Cargo.toml` → `desktop/target/debug` von **3,3 GB → 1,3 GB** (−2,0 GB), `tandem/`-Workspace inkl. Dev+Release-Builds auf **4,1 GB** reduziert (alter äußerer `jarvis/`-Referenzordner 3,5 GB bleibt bis Owner-Freigabe unangetastet).
- T13b.2 · 2026-12-15 · feat/m13b-build-hygiene · `scripts/bundle-brain.sh` (Stdlib- & `tests/`-Pruning + `PATH=/usr/bin:/bin python3.13 -IB` Smoke-Test grün) + `scripts/build.sh` (`trap` räumt `desktop/dist/brain-runtime` auf) → `brain-runtime` **140 MB → 131 MB**, `Tandem.app` **322 MB → 264,66 MiB** (`Tandem_0.2.12_aarch64.dmg` **89,15 MiB**; verbleibende Hauptanteile sind `tandem-node` 117 MB + `brain` 131 MB + `sidecar` 33 MB).
- T13b.3 · 2026-12-15 · feat/m13b-build-hygiene · `scripts/setup-signing.sh` (erzeugt/erkennt `Tandem Self-Signed` / `Developer ID Application`) + `.github/workflows/release.yml` (YAML-validiert); `codesign --verify --deep --strict Tandem.app` und `hdiutil verify Tandem_0.2.12_aarch64.dmg` → VALID.
- REVIEW (Gate M13b) · 2026-12-15 · Dev-Build + Release-DMG-Build + Signatur- & DMG-Prüfung grün. Code-Guardian Diff-Review grün (keine Secrets im Workflow, sauberer `trap`-Cleanup, reproduzierbares Release-Bundling).

## M14 · Datenquellen integrieren (Composio BYOK Multi-Account)
- T14.1 · 2026-12-15 · feat/m14-connectors · `cd senses && node test/m14-composio.test.mjs && node test/composio.test.mjs` → Composio v3.1 BYOK (`secrets.get('composio')`), `allow_multiple: true`, `safety.mjs` `redirect_url`-Check, One-Time-`grant`-Token (Replay → 403), `ui/pages/apps.js` ohne Desktop-Sperre mit BYOK-Key-Card (`last4` only).
- T14.2–T14.5 · 2026-12-15 · feat/m14-connectors · `cd brain && uv run --frozen pytest -q tests/test_m14_connectors.py tests/test_composio.py` → Prio 1a Outlook & Prio 1b Gmail (je 2 parallele Konten, volle Bodies, idempotente Watermarks, Approval-Card + One-Time-Grant bei Send), Prio 2 Google/Outlook Calendar + Google Drive/OneDrive, Prio 3 Apple Calendar & lokale Second-Brain-Suche (`_raw/` strikt read-only) grün; `PRIVACY.md` aktualisiert. Live-OAuth mit echtem Nutzer-Key: `BLOCKED` bis Owner eigenen Composio-BYOK-Key in `Settings → Connected Apps` einträgt.
- REVIEW (Gate M14) · 2026-12-15 · Alle 4 Suites (`brain` 198 passed, `ui` 39 commands + 9/9 Playwright specs, `desktop` 42 passed, `senses` komplett grün inkl. `m14-composio.test.mjs`) + `./scripts/build.sh dev` grün. Code-Guardian Diff-Review: keine Approval-Bypässe, One-Time-Grant sofort konsumiert, kein Key-Leak, `_raw/`-Write blockiert.

## M16 · Tandem Agent-Architektur (ICM, Workflows, CLI & Evals)
- T16.1–T16.8 · 2026-12-15 · feat/m16-agent-architecture · `cd brain && uv run --frozen pytest -q -W error::RuntimeWarning && uv run --frozen python -W error::RuntimeWarning -m tandem_brain.evals` → **206 passed** & **7/7 Eval-Szenarien grün** (`01-verein-reply-cited` bis `07-edit-diff-style-learning`):
  - ICM Skills (`goals`, `dreaming`, `morning-brief`, `inbox-reply`, `calendar-hop`, `invoice-filing`, `workout-plan`), `CONTEXT.md` & selektiver `icm.py`-Loader.
  - Deterministische Triage (`triage/score.py` BM25 + Regeln + `route.py`) & Rechner (`calc/{nutrition,training,finance}.py`).
  - ICM Workflow-Runner (`workflows/runner.py`) + Starter-Workflows (`inbox-triage` `01→05` mit geparktem `04-approve`-Checkpoint & `05-learn`).
  - Goals (`goals.py`) + `[quiet]`-Heartbeat, `003_outcomes.sql` (reine Daten), Edit-Diff-Style-Learning (`Memory/style/`) & Dream-Conflict-Diffs.
  - Event-Triggers (`scheduler/triggers.py`), Context/Presence-Middleware (`middleware.py`), `tandem` CLI (`cli.py` + `pyproject.toml`) und Eval-Runner (`evals/runner.py`).
- REVIEW (Gate M16) · 2026-12-15 · `brain` (206 passed), Evals (7/7), `desktop` (42 passed), `ui` (39 commands + 9/9 Playwright specs) und `./scripts/build.sh dev` grün. Code-Guardian Diff-Review grün (`_raw/` read-only, Approval-Card-Checkpoints nicht umgehbar, `outcomes` rein datengetrieben, `tandem` CLI Token nur aus Env, 0 `RuntimeWarning`).








