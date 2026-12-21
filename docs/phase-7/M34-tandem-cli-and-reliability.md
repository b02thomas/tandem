# M34 · Tandem CLI (Agent-Spawning & Threads) & Betriebssicherheit

**Ziel:** Alle Multi-Agent- und Thread-Funktionen lassen sich auch bequem über eine **Orca-ähnliche `tandem` CLI** im Terminal steuern — inklusive Erzeugung echter Threads direkt am Agenten in Tandem. Gleichzeitig sichern Token-/Loop-Limits, Audit-Log und ein macOS-Permissions-Assistent den zuverlässigen Dauerbetrieb ab.

---

## Tickets

### [x] T34.1 · `tandem` CLI Auto-Connect & Agent-Orchestration (wie `orca cli`)
- **Dateien:** `brain/src/tandem_brain/cli.py`, `brain/pyproject.toml`, `scripts/install-cli.sh` (optional)
- **Aufgabe:**
  - **Kein manuelles Env-Var-Gefummel:** `cli.py` liest automatisch `~/Tandem/Data/bridge.json` (Port + Launch-Token der laufenden Tandem-App), mit Fallback auf `TANDEM_BRAIN_PORT` / `TANDEM_TOKEN`.
  - Vollständige Unterbefehle für Agenten:
    - `tandem agent spawn --name <name> [--role "..."] [--project <slug> | --folder <path>] [--worktree] [--harness claude-code|codex|gemini-cli|deepagents] [--model <id>] [--network] [--terminal] [--task "..."] [--wait]`
    - `tandem agent list [--json]`
    - `tandem agent run <agent> "<task>" [--thread <id>] [--wait]`
    - `tandem agent status <runId>`
    - `tandem agent output <runId>`
    - `tandem agent diff <runId>`
    - `tandem agent merge <runId>` / `tandem agent discard <runId>`
    - `tandem agent cancel <runId>`
  - Alle per CLI gestarteten Agenten & Runs respektieren dieselben Scopes, `sources/`-Sperren und Approval-Cards wie die App.
- **Akzeptanzkriterien:**
  - Im Terminal funktioniert `tandem agent list` und `tandem agent spawn --name "Repo-Check" --folder . --task "Fasse README zusammen"` ohne manuelle Umgebungsvariablen; der Agent und sein Fortschritt erscheinen live in der Tandem-Sidebar.

### [x] T34.2 · `tandem thread` CLI & Agent-Thread-Erzeugung (CLI ↔ UI)
- **Dateien:** `brain/src/tandem_brain/cli.py`, `brain/src/tandem_brain/chat.py`, `ui/pages/chat.js`
- **Aufgabe:**
  - Neue CLI-Unterbefehle passend zu M30 (Multi-Thread pro Agent):
    - `tandem thread new <agent> [--title "..."] [--folder <path>] [--task "..."]` — erzeugt einen neuen persistenten Thread direkt am gewählten Agenten (und startet optional sofort eine Aufgabe darin).
    - `tandem thread list <agent> [--json]`
    - `tandem thread send <threadId> "<nachricht>" [--wait]`
    - `tandem thread read <threadId> [--limit 20]`
  - **Echtzeit-Sync zur App:** Jeder per CLI erzeugte Thread erscheint sofort über das Bridge-Event `thread.changed` im Agenten-Chat der Tandem-App und kann dort nahtlos weitergeführt werden.
  - Vorbereitung Schnittstelle für **Phase 8** (`tandem context` für Projekt-Ordner-Kontext: `--project`, `--folder`, `--budget`, `--attach-thread`).
- **Akzeptanzkriterien:**
  - `tandem thread new main --title "Studium Planung" --task "Liste offene Aufgaben"` legt in der laufenden App live den Thread *„Studium Planung“* unter `Tandem MAIN` an und streamt die Antwort hinein.

### [x] T34.3 · Token-, Kosten- & Loop-Limits pro Agent + Audit-Log
- **Dateien:** `brain/src/tandem_brain/harness/runner.py`, `brain/src/tandem_brain/action_journal.py`, `brain/src/tandem_brain/main.py`, `ui/pages/settings.js`
- **Aufgabe:**
  - Konfigurierbare Sicherheitsgrenzen pro Run (Standard: max. 25 Tool-Schritte, max. 5 Min. Laufzeit, konfigurierbares Tages-Token-Budget) — verhindert Endlosschleifen und unerwartete API-Kosten.
  - Anzeige der genutzten Schritte & Tokens pro Run im Right-Pane.
  - **Audit-Log-Ansicht** (*„Was hat Tandem heute getan?“*): Chronologische, durchsuchbare Liste aller Tool-Aufrufe, Dateiänderungen, Shell-Befehle, Dokumente und Freigaben aus `ActionJournal`.
- **Akzeptanzkriterien:**
  - Ein künstlicher Loop-Test wird sauber beim Step-Limit gestoppt und klar begründet; alle Aktionen erscheinen im Audit-Log.

### [x] T34.4 · macOS-Permissions-Assistent & Backup/Export
- **Dateien:** `desktop/src/main.rs`, `brain/src/tandem_brain/main.py`, `ui/pages/settings.js`, `ui/pages/home.js`
- **Aufgabe:**
  - Einheitlicher Status-Check für alle 4 macOS-Berechtigungen (*Mikrofon*, *Bedienungshilfen / Accessibility*, *Bildschirmaufnahme*, *Ordnerzugriff*) unter **Settings → Safety** (und als Hinweis-Banner auf Mission Control, falls etwas fehlt) mit **1-Klick-Button**, der direkt das passende macOS-Systemeinstellungs-Pane öffnet (wie bei Notchling).
  - 1-Klick-Export/Backup für `Memory/`, `Agents/`, `config/` und `tandem.db` als ZIP-Archiv.
- **Akzeptanzkriterien:**
  - Alle 4 macOS-Berechtigungen zeigen live ihren echten Status (`OK` / `Fehlt` + `Öffnen`-Button).

---

## Verifikation
- `pytest tests/test_cli.py tests/test_phase7_m34.py`
- Live-Terminal-Test: `tandem agent list`, `tandem thread new main --title "CLI Test" --task "..."` und Sichtkontrolle in `Tandem.app` per Computer Use.
