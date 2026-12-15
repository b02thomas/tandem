# Tandem · Phase 2 Implementierungsplan: Eigenständige App, Connectoren & Agent-Architektur

Phase 2 macht **Tandem** zu einer konsistenten, schlanken, eigenständigen macOS-App mit einem einzigen Tandem Main Agent (Voice + Workspace vereint), echten Multi-Account-Datenquellen (BYOK über Composio), vollständiger ICM-Agent-Architektur und schlankem Build.

## Quellen der Wahrheit

| Was | Wo | Wofür |
|---|---|---|
| Agent-Architektur v2 (Voice, Auth, CLI, Tailscale) | `docs/tandem-agent-architecture-v2.html` | M11, M12, M14, M16 |
| Agent-Architektur v1 (ICM-Ordner & Workflows) | `docs/jarvis-agent-architecture.html` | M16 |
| Phase-1-Contracts (Basis) | `docs/phase-1/CONTRACTS.md` | Alle Meilensteine |
| Phase-2-Contracts (Erweiterungen) | `docs/phase-2/CONTRACTS.md` | Alle Meilensteine |
| Prototyp-Design & Logos | `design/` & `ui/motion/index.js` | M9, M10, M12, M15 |

## Verbindliche Entscheidungen (Phase 2)

1. **Zwei bewusste visuelle Identitäten:**
   - **Tandem-Ring mit blauem Punkt** (`ui/motion/index.js:16`) als unveränderliches Produktlogo für App-Icon, Dock, Finder, Menüleiste und DMG-Installer.
   - **LED-Globus** als personalisierbarer, lebendiger Desktop-Assistent (Farbe & Größe aus Onboarding/Settings).
2. **Ein einziger Tandem Main Agent (Voice + Workspace):**
   - Desktop-Assistent und Workspace teilen sich Identität, Chat-Verlauf, Memory und Tools im Python-Brain (`deepagents` / Harness).
   - **Voice-Modi:** (A) **Gemini Live** (Echtzeit Speech-to-Speech in `senses/live.mjs`, Tool-Calls & komplexe Aufgaben an `brain` delegiert) **und** (B) **Claude Login / ChatGPT Login / Ollama** über `tandem-voice` (Parakeet STT) → `brain` → Sprachausgabe.
3. **Konfigurierbare Modell-Rollen (inkl. kleiner Modelle):**
   - Nutzer wählen in den Einstellungen pro Rolle das Modell aus ihren verbundenen Providern (Main Chat, Voice, Heartbeat, Dreaming, Triage/Kurzaufgaben).
4. **Datenquellen (M14) über Composio v3.1 mit BYOK & Multi-Account:**
   - Gebaut für beliebige Nutzer: Jeder hinterlegt seinen eigenen Composio-API-Key im macOS Keychain.
   - Mehrere Accounts pro App (`allow_multiple: true`, getrennte `connected_account_id` + Watermarks).
   - **Priorität:** 1) **Outlook (Multi-Account) & Gmail (Multi-Account)** → 2) Google & Outlook Calendar, Google Drive & OneDrive → 3) Apple Calendar (EventKit) & lokale Dateien.
5. **Freigaben & Ordner-Agents:**
   - Externe Aktionen (Senden, Einladen, Bezahlen, Löschen, Schreiben außerhalb des Scopes) laufen **immer** über eine Approval-Card (`Prepared/` + SQLite-Checkpointer).
   - Ein Agent ist ein Chat-Prozess mit Ordner-Scope (Claude, Gemini, ChatGPT oder lokales Modell). `_raw/` ist immer schreibgeschützt.
   - Eine schlanke **`tandem` CLI** (`tandem context`, `tandem memory`, `tandem ask`) macht den ICM-Kontext für interne und externe Prozesse nutzbar.
6. **Build-Schlankheit als eigener Meilenstein (M13b):**
   - Workspace-Größe von ~11 GB auf **< 2 GB**, `Tandem.app` von ~322 MB auf **< 220 MB**.
   - Lokal signierte DMG (`Tandem Self-Signed` oder Developer ID) + GitHub-Release-Pipeline für Updates.
7. **Phase-3-Vorbereitung (Tailscale / Web / Handy):**
   - **Verschoben (15.12.2026):** Remote-Web/PWA/iPhone ist jetzt **Phase 4**; Phase 3 ist Einstieg, Wearables, Ordner und Agents (`docs/phase-3/README.md`, A3).
   - Remote-Web/PWA/iPhone kommt in Phase 3, aber Phase 2 hält alle UI-Seiten strikt auf `ui/brain.js` (WebSocket), sodass `tailscale serve` in Phase 3 ohne Umbau funktioniert.
8. **Reihenfolge:** **M16 (Agent-Architektur) liegt vor M15 (Produktabnahme & finale DMG).**

## Arbeitsweise & Code-Guardian-Disziplin

Jeder Meilenstein hat einen eigenen Branch (`feat/m<N>-<slug>`), atomare Commits (Dateien einzeln stagen, nie `git add .` oder `-A`), keine `--no-verify`, keine Secrets in Dateien/Logs.

**Pflicht-Gate vor jedem Merge in `main`:**
1. Alle 4 Test-Suites grün:
   ```sh
   (cd senses && npm test)
   (cd brain && uv run --frozen pytest -q -W error::RuntimeWarning)
   (cd ui && npm test)
   (cd desktop && cargo test)
   ./scripts/build.sh dev
   ```
2. **Code-Guardian Diff-Review** auf `main..HEAD` (kalt, mit echten Probes für bestätigte Findings) → Befunde beheben, erneut prüfen, in `docs/phase-2/LOG.md` dokumentieren.
3. Jedes Ticket wird erst abgehakt, wenn sein **Done when** beobachtbar erfüllt ist. Fehlt eine externe Voraussetzung (z. B. Live-Key), wird `BLOCKED: <Grund>` in `LOG.md` eingetragen und nicht als erledigt markiert.

## Meilensteine (in Ausführungsreihenfolge)

| # | Datei | Ergebnis |
|---|---|---|
| M9 | [M9-identity.md](M9-identity.md) | „Alex“ & statische Beispieldaten entfernt; echte zentrale Benutzeridentität |
| M10 | [M10-native-design.md](M10-native-design.md) | Tandem-Ring App-Icon (Dock/Finder/Tray/DMG), LED-Globus & Tandem-Sprechblasen |
| M11 | [M11-assistant-voice.md](M11-assistant-voice.md) | Ein Tandem Main Agent für Desktop-Orb & Workspace; Gemini Live + Claude/GPT Voice |
| M12 | [M12-onboarding-settings.md](M12-onboarding-settings.md) | Einheitliche Hotkeys, echte Login-/Mikrofon-Checks, konfigurierbare Modell-Rollen, altes Setup weg |
| M13 | [M13-retire-jarvis.md](M13-retire-jarvis.md) | Alte Jarvis-UI/Routen/Altlasten entfernt, `senses` entschlackt, Lizenz & Migration erhalten |
| M13b | [M13b-build-hygiene.md](M13b-build-hygiene.md) | Build & Workspace von ~11 GB auf < 2 GB, `.app` geprunt, stabile Signierung & GitHub Release |
| M14 | [M14-connectors.md](M14-connectors.md) | Composio BYOK Multi-Account (Prio 1: Outlook & Gmail; danach Calendar, Drive, EventKit, lokal) |
| M16 | [M16-agent-architecture.md](M16-agent-architecture.md) | Vollständige ICM-Agent-Architektur: Skills, Workflows `01→05`, Triage, Goals, Dreaming, Style-Diffs, Tandem CLI & Evals |
| M15 | [M15-acceptance.md](M15-acceptance.md) | Produktabnahme (frisch + bestehend), visuelle Parität, Evals & finale signierte DMG |

## Phase 2 ist abgeschlossen, wenn

1. Beim ersten Öffnen (frisch & migriert) erscheint nirgends mehr „Alex“ oder Jarvis-Optik; Dock, Menüleiste und Installer tragen den Tandem-Ring, der Desktop-Assistent ist der LED-Globus.
2. Desktop-Orb und Workspace sprechen mit demselben Tandem Main Agent (gemeinsamer Verlauf, Memory, Approval-Cards) – sowohl per Gemini Live Voice als auch über Claude Login / ChatGPT Login / Ollama.
3. Einstellungen zeigen die exakt konfigurierten Hotkeys und erlauben getrennte Modell-Rollen (inkl. kleiner Modelle für Heartbeat & Dreaming).
4. Outlook und Gmail laufen mit mehreren Accounts über den eigenen Composio-API-Key (BYOK), gefolgt von Calendar/Drive/lokalen Dateien; jede Schreibaktion wartet auf Approval-Card.
5. Workflows (`inbox-triage`, `daily-brief`, `invoice-capture`), Goals-Heartbeat, LLM-Dreaming, Style-Learning und `tandem` CLI funktionieren und bestehen die Evals.
6. Der Workspace liegt nach einem frischen Build unter **2 GB**, `Tandem.app` unter **220 MB**, alle 4 Suites + Code-Guardian-Gates sind grün und die final signierte DMG startet sauber auf einem frischen macOS-Account.
