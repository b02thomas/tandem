# M29 · Observability, Connected Apps, Automations & UI/Test-Stabilität

Priorität: **P1** · schließt Phase 6 ab

## Ziel
Die App zeigt jederzeit den **ehrlichen Zustand** (kein `Queued` bei abgestürzten Runs, klare Fehlerursache + Retry/Modell-Wechsel, Start-Health-Check für Permissions/Keys/Dienste), Automations protokollieren echte Läufe, `Connected Apps` zeigt korrekten Key-Status und nutzbare Provider-Tools, und alle heute roten Unit-/UI-Tests sind wieder grün.

---

## Tickets

- [x] **T29.1 Ehrliche Run-Status-Anzeige, Retry & Modell-Fallback bei Fehlern**
  - **Problem:** `ui/core.js:364` bildet jeden Status außer `running` und `done` auf `Queued` ab — abgestürzte Runs (z. B. `Codex exited with status 1 (usage_limit)`) wirken wie „in Warteschlange“. Außerdem fehlt ein direkter „Erneut versuchen“- oder „Mit anderem Modell starten“-Button bei `usage_limit`/Timeout.
  - **Dateien:** `ui/core.js`, `ui/pages/chat.js`, `ui/app.css`, `brain/src/tandem_brain/harness/runner.py`, `brain/src/tandem_brain/chat.py`
  - **Do:**
    - Status-Mapping in `ui/core.js` vollständig machen: `running` (amber), `done` (grün), `waiting` („Wartet auf Freigabe“), `failed` (rot „Fehlgeschlagen“), `blocked` (rot „Blockiert“), `cancelled` (grau „Abgebrochen“), `queued` („Warteschlange“).
    - Bei fehlgeschlagenen Runs im Panel + Chat eine verständliche deutsche Fehlermeldung (z. B. *„Codex-Nutzungslimit erreicht“*) plus Button **„Erneut versuchen“** und **„Mit Ersatz-Modell wiederholen“** anbieten.
    - Sinnvollen Default-Timeout pro Run (z. B. 10 Min konfigurierbar) ergänzen, damit hängende Prozesse sauber als `failed (timeout)` enden statt ewig auf `running` zu stehen.
  - **Done when:**
    - Playwright-Test + Live-Check in `Tandem.app`: Ein `failed`-Run zeigt rot `Failed` statt `Queued`, inkl. funktionierendem Retry.

- [x] **T29.2 Startup-Health-Check (Permissions, Brain, Senses, Keys)**
  - **Problem:** Fehlen macOS-Bedienungshilfen (`Accessibility`), Bildschirmaufnahme (`Screen Recording`) oder ein API-Key, merkt man es erst mitten im Chat durch kryptische Fehlermeldungen.
  - **Dateien:** `brain/src/tandem_brain/main.py`, `desktop/src/main.rs`, `ui/pages/home.js`
  - **Do:**
    - Bridge-Befehl `system.health` liefert kompakt: Brain OK, Senses OK, aktives Chat-Modell erreichbar, Composio-Key gesetzt, macOS Accessibility & Screen-Recording Status.
    - Mission Control zeigt nur dann eine dezente, wegklickbare Hinweis-Leiste mit 1-Klick-Lösung (z. B. „Bedienungshilfen öffnen“, „Modell prüfen“), wenn tatsächlich etwas fehlt.
  - **Done when:**
    - `pytest` + Live-Test: Fehlende Permission erscheint klar in Mission Control; wenn alles OK ist, bleibt die Oberfläche ruhig.

- [x] **T29.3 Automations-Scheduler & Run-Log verifizieren + reparieren**
  - **Problem:** Im Live-Test zeigte die Seite `Automations` „RUNNING NOW · 4 OF 4“ (u. a. `Inbox Triage` alle 30 Min), aber im Run-Log stand „No runs yet“.
  - **Dateien:** `brain/src/tandem_brain/automations.py`, `brain/src/tandem_brain/scheduler/__init__.py`, `ui/pages/automations.js`
  - **Do:**
    - Prüfen, warum System-Automationen (`Weekly Fitness Review`, `Nightly Dreaming`, `Inbox Triage`, `Morning Brief`) ohne explizites Modell oder `Workflows/...`-Pfad beim Tick nicht im `automation_run`-Log landen (vgl. Kommentar in `registry.py:255`: *„rows have no model and so are never scheduled“*!).
    - System-Automationen sauber an das Default-Modell bzw. deterministische Handler binden und jeden Lauf (manuell per „Run“ und geplant) mit Dauer, Ergebnis und Status ins Run-Log schreiben.
    - Überschrift „RUNNING NOW“ sprachlich schärfen zu „AKTIV (GEPLANT)“, damit aktive Zeitpläne nicht mit gerade laufenden Jobs verwechselt werden.
  - **Done when:**
    - `pytest` + Live-Test: Klick auf „Run“ bei `Morning Brief` oder `Inbox Triage` erzeugt innerhalb von Sekunden einen echten Eintrag im Run-Log.

- [x] **T29.4 `Connected Apps`: Composio-Key-Status & echte Provider-Skills (Drive, Kalender, Slack, WhatsApp)**
  - **Problem:** Auf der Seite `Connected Apps` erscheint noch *„Add Composio key“* und *„add your Composio key first“*, obwohl Gmail & Outlook bereits live über Composio synchronisieren. Zudem stehen Google Drive, Google Calendar, Slack und WhatsApp auf `Skills 0/0`.
  - **Dateien:** `ui/pages/apps.js`, `brain/src/tandem_brain/connectors/composio.py`, `brain/src/tandem_brain/workspace/provider_skills.py`
  - **Do:**
    - Key-Erkennung im UI fixen: Wenn ein Composio-Key im Keychain/Senses gespeichert ist, klar `Key saved · •••• XXXX` + „Change / Remove“ anzeigen statt „Add Composio key“.
    - Mindestens für **Google Drive** (Lesen/Suchen von Dateien) und **Google/Outlook Calendar** (echte Termine lesen + erstellen mit Approval) die Provider-Skills & Tools im Registry-Katalog aktivieren, damit `Skills` echte nutzbare Tools anzeigt.
  - **Done when:**
    - Live-Check auf `Connected Apps`: Gespeicherter Composio-Key wird korrekt erkannt; Google Drive & Calendar zeigen aktive Skills/Tools > 0.

- [x] **T29.5 UI-Layout-Polish & bestehende rote Tests reparieren**
  - **Problem:**
    1. In der linken Sidebar wird der Eintrag `Settings` unter `WORKSPACE` leicht vom Profil-Footer (`BE Benedikt`) überlappt; auf `Mission Control` überlappt die schwebende Ask-Leiste die unteren Karten.
    2. Aktuell rote Tests in der Codebase:
       - `ui/test/contract.test.mjs` (3 fehlende Fake-Commands: `connectors.trash_mail`, `connectors.load_older`, `mail.draft_with_context` in `ui/adapters/fake.js`).
       - `senses/test/hands.test.mjs:260` (`clicks are watched while a drawing is on a window`).
       - 5 Playwright-Specs (`check.spec.mjs`, `home-empty.spec.mjs`, `m19-agents.spec.mjs`, `mdl.spec.mjs`, `mot.spec.mjs`).
  - **Dateien:** `ui/app.css`, `ui/adapters/fake.js`, `senses/tools.mjs` (bzw. `senses/test/hands.test.mjs`), `ui/test/*.spec.mjs`
  - **Do:**
    - Sidebar-Scroll-Padding und Bottom-Padding im Main-Content vergrößern, sodass `Settings` und die unteren Mission-Control-Karten nie verdeckt werden.
    - Die 3 fehlenden Fake-Commands in `ui/adapters/fake.js` nachrüsten.
    - Regression in `senses/test/hands.test.mjs:260` und die 5 Playwright-Fehler analysieren und sauber beheben.
  - **Done when:**
    - `pytest`, `senses` (`npm test`) und `ui` (`npm test`) laufen wieder komplett fehlerfrei durch; im Live-Screenshot sind keine abgeschnittenen Elemente mehr sichtbar.
