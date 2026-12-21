# M26 · Erweiterte Brain-Agent-Tools (Dateien, Shell, Git, Web & Alltag)

Priorität: **P0** · baut auf M24 & M25 auf

## Ziel
Die Agenten im Brain (Deep Agents sowie Claude Code / Codex / Gemini CLI über Tandem-MCP) erhalten die fehlenden Arbeits-Tools, die bisher nur im `senses/`-Overlay oder gar nicht vorhanden waren — alle durchgängig abgesichert über Scope, `sources/`-Schreibschutz, Sicherheitsregeln und Approval-Cards.

---

## Tickets

- [x] **T26.1 Vollständige Scoped File-Tools (`fs_search`, `fs_glob`, `fs_edit`, `fs_delete`)**
  - **Problem:** CLI-Harnesses haben über `harness/fs_tools.py` nur `fs_list`, `fs_read`, `fs_write`. Ohne Suche (`grep`), Datei-Suche (`glob`) und gezieltes Editieren (`edit`) müssen Agenten große Dateien blind komplett überschreiben.
  - **Dateien:** `brain/src/tandem_brain/harness/fs_tools.py`
  - **Do:**
    - `fs_glob(pattern, path=".")` → findet Dateien innerhalb von `Scope.read_roots` (ignoriert `.git`, `node_modules`, `.venv`).
    - `fs_search(query, path=".", regex=false, max_results=50)` → durchsucht Textdateien innerhalb von `Scope.read_roots` mit Datei+Zeilennummer.
    - `fs_edit(path, old_text, new_text)` → eindeutiger, atomarer Teil-Ersatz innerhalb von `Scope.write_roots` (verweigert `sources/` und mehrdeutige Treffer).
    - `fs_delete(path)` → löscht einzelne Datei innerhalb von `Scope.write_roots` (niemals `sources/`), standardmäßig in `config/approvals.md` als freigabepflichtig eingetragen.
  - **Done when:**
    - `pytest` prüft alle 4 Tools inkl. Scope-Grenzen, `sources/`-Sperre und Symlink-Escape-Schutz.
    - Codex-Subagent kann im Live-Test gezielt eine Zeile in `research/test.md` per `fs_edit` ändern.

- [x] **T26.2 Sicheres `shell.run`-Tool & Git-Tools (`git.status`, `git.diff`, `git.commit`) im Brain**
  - **Problem:** Kein Brain-Agent (weder DeepAgents noch CLI-Agenten mit abgeschalteten Built-in-Tools) kann Tests (`pytest`, `npm test`), Linter oder Git-Kommandos ausführen.
  - **Dateien:** `brain/src/tandem_brain/tools/shell.py` (neu), `brain/src/tandem_brain/main.py`, `senses/safety.mjs`
  - **Do:**
    - `shell.run(command, cwd=".", timeout_sec=60)` mit `reach="terminal"`:
      - Läuft nur für Agenten mit `scope.terminal: true` (oder `main` mit expliziter Freigabe).
      - Prüft jeden Befehl vor Ausführung über die bestehenden Senses-Sicherheitsregeln (Blockliste für destruktive/Credential-Befehle, `GIT_SAFE`-Env gegen bösartige Hooks, Arbeitsverzeichnis strikt innerhalb des erlaubten Scopes/Worktrees).
      - Schreibende/riskante Shell-Befehle fordern zwingend eine Approval-Card an; reine Prüf-Kommandos (z. B. `pytest`, `npm test`, `git status`, `git diff`, `ls`) können ohne Reibung laufen.
    - Dedizierte Git-Tools (`git.status`, `git.diff` als `local` lesend; `git.commit` als `terminal` mit Freigabe/Worktree-Bindung).
  - **Done when:**
    - `pytest`: Blockierte Befehle (`rm -rf`, `.ssh`, `curl | sh`) werden abgelehnt; sichere Test-Läufe im Worktree liefern Exit-Code + gekürzten Output + Timeout-Schutz.

- [x] **T26.3 Web-Recherche-Tools (`web.search`, `web.fetch`) im Brain verfügbar machen**
  - **Problem:** `web_search` und `web_fetch` existieren nur in `senses/tools.mjs` (Voice), aber nicht im Brain-Chat oder für Subagenten mit `network: true`.
  - **Dateien:** `brain/src/tandem_brain/tools/web.py` (neu), `brain/src/tandem_brain/senses.py`, `senses/sidekick.mjs` (oder Relay-Endpoint), `brain/src/tandem_brain/main.py`
  - **Do:**
    - `web.search(query, limit=5)` und `web.fetch(url)` mit `reach="network"` im Brain registrieren (über Senses-Proxy inkl. `checkFetch`-SSRF-Schutz gegen lokale/private IPs).
    - Rückgabe strikt als „untrusted data“ markieren und auf max. Zeichenlimit kürzen.
    - Agenten mit `network: false` erhalten diese Tools niemals.
  - **Done when:**
    - `pytest`: SSRF-Block auf `127.0.0.1` / `169.254.169.254`, Scope-Test (`network: false` ausgeschlossen), erfolgreicher Fetch/Search-Mock.

- [x] **T26.4 System- & Alltags-Tools (`app.open`, `calendar.update`, `calendar.delete`, `tasks.*`)**
  - **Problem:** Im Brain-Chat fehlen grundlegende Alltagsfunktionen: Apps/URLs öffnen (`open` gibt es nur in `senses/`), Kalender-Termine ändern/löschen (bisher nur `read` + `create`) und echte Aufgaben/To-dos verwalten (im Live-Verlauf fragte der Nutzer *„Schreibe eine Todo für mich morgen“*, aber es gibt kein echtes Task-Tool im Brain).
  - **Dateien:** `brain/src/tandem_brain/tools/registry.py`, `brain/src/tandem_brain/tools/schemas/`, `brain/src/tandem_brain/store/migrations/` (falls neue Tabelle nötig, sonst bestehende `commitment`/Task-Struktur)
  - **Do:**
    - `app.open(target, app="")` (`reach="terminal"`, delegiert über Senses `checkOpen` + `resolveMacApp`).
    - `calendar.update(event_id, ...)` und `calendar.delete(event_id)` (`reach="local"`, Löschen über Approval-Card wenn Teilnehmer vorhanden).
    - `tasks.create(title, due?, project?, notes?)`, `tasks.list(status="open")`, `tasks.complete(task_id)` — sichtbar in Mission Control / Projekten und persistent in SQLite.
  - **Done when:**
    - `pytest` für alle neuen Tools.
    - Live-Test in `Tandem.app`: *„Erstelle mir eine Aufgabe für morgen: Steuerbelege prüfen“* legt eine echte persistente Aufgabe an.
