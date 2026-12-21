# M25 · Echtes Multi-Agent-Spawning, Ordner & Git-Worktrees (wie `orca cli`)

Priorität: **P0** · baut auf M24 auf

## Ziel
Tandem (und du im UI) kann andere Agenten (Claude Code, Codex CLI, Gemini CLI oder Deep Agents) auf **beliebige freigegebene Ordner** oder **Git-Repositories (mit isoliertem Worktree pro Aufgabe)** ansetzen, ihnen direkt eine Aufgabe geben, ihren Fortschritt verfolgen, Ergebnisse einsammeln und sie bei Bedarf abbrechen — genau wie bei `orca cli`, aber nativ in Tandem mit Sidebar-Status und Safety-Grenzen.

---

## Tickets

- [x] **T25.1 Beliebige Ordner & Git-Worktrees in `agents.create` und `Scope` unterstützen**
  - **Problem:** `workspace/agents.py` und `_metadata_v2` erlauben derzeit nur Projekte innerhalb des Second Brain (`Choose a project inside the Second Brain`). `runner.py:_prepare_worktree` existiert bereits für `scope.repo`, wird aber beim Erstellen eines Agenten nirgends gesetzt oder in den Scope gemountet.
  - **Dateien:** `brain/src/tandem_brain/workspace/__init__.py`, `brain/src/tandem_brain/workspace/agents.py`, `brain/src/tandem_brain/harness/runner.py`
  - **Do:**
    - `agents.create` erweitern um:
      - `folder` (optionaler absoluter Ordnerpfad — mit Sicherheitsprüfung gegen sensible Pfade wie `~/.ssh`, `~/Library/Keychains`, `/System`).
      - `repo` + `worktree: bool` (wenn `true` und Ordner ist ein Git-Repo, erstellt jeder Run über `_prepare_worktree()` einen isolierten Worktree mit benanntem Branch `tandem/<agent>/<run_id>` statt nur `--detach`, und mountet diesen Worktree als Lese-/Schreib-Root des Runs).
      - `write_mode`: `"research_only"` (Standard für Second-Brain-Projekte) oder `"folder"` (Schreibrecht im Arbeitsordner bzw. Worktree — `sources/` bleibt trotzdem immer schreibgeschützt).
      - `network: bool` (Default `false`) und `terminal: bool` (Default `false`) explizit in `AGENT.md`-Frontmatter speichern.
  - **Done when:**
    - `pytest`: Agent auf beliebigem Ordner anlegen; Agent auf Git-Repo mit `worktree=true` starten → erstellt isolierten Worktree, Änderungen berühren den Haupt-Branch nicht, `sources/` bleibt read-only.

- [x] **T25.2 Echte Multi-Agent-Tools für den Agenten (`agent.spawn`, `agent.run_task`, `agent.status`, `agent.read_output`, `agent.cancel`, `agent.list`)**
  - **Problem:** Das bisherige Tool `spawn_agent` in `registry.py:211` schreibt nur eine tote Zeile in die `agent`-Tabelle der SQLite-DB, erstellt keinen `Agents/<id>/AGENT.md`-Ordner und startet keinen Run.
  - **Dateien:** `brain/src/tandem_brain/tools/registry.py`, `brain/src/tandem_brain/main.py`, `brain/src/tandem_brain/tools/schemas/agent.*.json`
  - **Do:**
    - Alt-Stub `spawn_agent` ersetzen bzw. auf den echten Service umleiten (`agents.create` + `chat.send`/`harness.start`).
    - Neue orchestrierbare Agent-Tools im Brain verdrahten (nur für `main` bzw. autorisierte Orchestrator-Agenten, gegen Endlos-Rekursion mit Tiefenlimit `max_depth=2` geschützt):
      - `agent.list()` → alle aktiven/archivierten Ordner-Agenten inkl. Harness, Ordner, Status (`idle`/`running`/`waiting_approval`/`error`).
      - `agent.spawn(name, role, harness, folder?, project?, repo?, worktree?, model?, network?, terminal?, task?)` → legt echten Ordner-Agenten an und startet optional sofort `task` im Hintergrund; gibt `agent_id` und `run_id` zurück.
      - `agent.run_task(agent_id, task, wait=false)` → startet eine Aufgabe auf einem bestehenden Agenten (optional mit kurzem Warten bis Abschluss/Timeout).
      - `agent.status(run_id)` → liefert Zustand (`running`/`waiting`/`done`/`failed`/`blocked`/`cancelled`), letzten Schritt, Laufzeit und ggf. offene Approval-Card-ID.
      - `agent.read_output(run_id)` → liefert finalen Antworttext, geänderte Dateien im Worktree/Ordner (`git diff --stat`) und Artefakte aus `runs/<run_id>/files/`.
      - `agent.cancel(run_id)` → bricht einen laufenden Subagenten sauber ab.
    - Sicherheitsregel: Wenn ein Agent einen Subagenten mit `terminal=true`, `network=true` oder einem Ordner außerhalb des Second Brain spawnen will, greift eine **Approval-Card** (oder explizite Freigabe).
  - **Done when:**
    - `pytest`: End-to-End-Orchestrierung (Main spawnt Subagent in Temp-Git-Repo → Subagent erstellt Datei im Worktree → Main liest Ergebnis über `agent.read_output`).
    - Live-Test in `Tandem.app`: Per Chat an `Tandem` einen Ordner-Agenten mit Aufgabe erstellen lassen → Agent erscheint sofort in der Sidebar, führt Aufgabe aus, Ergebnis erscheint im Chat & im Run-Panel.

- [x] **T25.3 Worktree-Abschluss & Diff-Übernahme (`runs.diff` & `runs.cleanup_worktree`)**
  - **Problem:** Isolierte Worktrees bleiben nach einem Run liegen und der Nutzer hat keine Möglichkeit, den Diff anzusehen oder Änderungen zu übernehmen bzw. zu verwerfen.
  - **Dateien:** `brain/src/tandem_brain/harness/runner.py`, `brain/src/tandem_brain/main.py`, `ui/pages/chat.js`, `ui/core.js`
  - **Do:**
    - Bridge-Commands `runs.diff(runId)` (gibt `git status` + `git diff` des Worktrees zurück) und `runs.discard_worktree(runId)` (`git worktree remove`) implementieren.
    - Im Chat/Run-Panel bei Worktree-Runs einen kompakten Diff-Link + Pfad zum Worktree anzeigen.
  - **Done when:**
    - `pytest` prüft Diff-Ausgabe und sauberes Aufräumen des Worktrees ohne Datenverlust im Haupt-Repo.

- [x] **T25.4 UI: „New agent“-Dialog um Ordner-Picker, Worktree-Option & Zugriffs-Schalter erweitern**
  - **Problem:** Im aktuellen Dialog (`ui/pages/chat.js`) kann man unter „Folder“ nur Second-Brain-Projekte wählen; es gibt keinen Schalter für eigenen Ordner, Git-Worktree, Netzwerk oder Terminal.
  - **Dateien:** `ui/pages/chat.js`, `ui/adapters/fake.js`
  - **Do:**
    - Im Feld „Folder“ zusätzlich **„Ordner auf dem Mac wählen…“** (nutzt das vorhandene Tauri-Command `pick_folder`) anbieten.
    - Wenn der gewählte Ordner ein Git-Repo ist: Checkbox **„Isolierter Git-Worktree pro Aufgabe (empfohlen)“** anzeigen.
    - Klare, verständliche Toggle-Schalter (Standard: AUS) für **„Internet / Web-Zugriff“ (`network`)** und **„Terminal / Tests ausführen“ (`terminal`)** inkl. verständlicher Kurzbeschreibung.
  - **Done when:**
    - Playwright-Test + Live-Computer-Use-Test im „New agent“-Dialog: beliebigen Ordner wählen, Toggles setzen, Agent erstellen → `AGENT.md` enthält exakt die gewählten Flags.
