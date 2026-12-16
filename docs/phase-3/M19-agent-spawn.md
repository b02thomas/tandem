# M19 · Agent spawnen mit Harness, Modell & Scope (Design zuerst)

Branch: `feat/m19-agent-spawn` · Contracts: §18, §21 · Entscheidung: A2 · baut auf M17 auf (`research/`, `sources/`).

## Ziel
Wer in einem Projekt auf „Spawn agent“ oder in der Sidebar auf `+` klickt, wählt **Harness** (Claude Code, Codex, Gemini CLI, deepagents oder einen eigenen Harness-Ordner), **Modell** und **Ordner**. Der Agent erscheint unter Tandem wie ein Chat-Bot (Grok-Stil). Er darf weniger als ein selbst gestartetes Claude Code: liest das Projekt, schreibt nur nach `research/`, kein Netz, kein Terminal, alles nach außen per Freigabe-Karte.

Vorbild für Sidebar und Status ist Orca: eine Zeile pro Agent mit Logo des Harness, Statuspunkt und kurzem Hinweis, woran er arbeitet, umgesetzt in Tandems eigenem Design (`ui/tokens.css`).

## Tickets

- [ ] **T19.1 Design-Mockup im Prototyp (Abnahme durch den Owner, vor jedem Code)**
  - Stand 15.12.2026: Entwurf liegt in `Steve/design/phase-3.html` (Screens 1–3, animiert). Offen ist nur die Abnahme durch den Owner.
  - Do: Im Steve-Prototyp (`design/app/`, Seite Chat und Sidebar) drei Zustände bauen:
    1. **Sidebar:** unter `Tandem MAIN` die Agent-Zeilen mit Avatar, Harness-Badge (Logo aus `ui/assets/logos/`: `claude-code.svg`, `codex.svg`, `gemini.svg`), Statuspunkt (§21) und bei Projekt-Agents dem Projekt-Monogramm. Hover zeigt „läuft seit 2 min · Entwurf Antwort Mitglied“.
    2. **Agent-DM im Grok-Layout** (`.msgs[data-chat="grok"]`, `ui/app.css:270ff`):
       - Kopfzeile mit Chips `Claude Code · Sonnet 5.5 · liest: Verein/ · schreibt: Verein/research/ · kein Netz`;
       - gestreamter Fortschritt;
       - einklappbare Schritte („3 Dateien gelesen“, „research/antwort.md geschrieben“);
       - Stop-Button während des Laufs;
       - Ergebnis-Links zu Dateien;
       - Freigabe-Karten inline.
    3. **Dialog „New agent“:**
       - Felder Name, Rolle;
       - Harness als Kacheln mit Logo, Zustand „installiert“ bzw. „fehlt · Installieren“;
       - Modell (Select, gefiltert nach Harness);
       - Ordner (Select aus Projekten, „Kein Ordner“; aus einem Projekt vorbelegt);
       - Zugriff als Lesetext (A2) mit Link „in AGENT.md erweitern“;
       - Farbe.
  - Done when: Der Owner hat das Mockup abgenommen (Datum und Änderungswünsche in `LOG.md`). **Erst danach T19.2–T19.5.**

- [x] **T19.2 Brain: `agents.create` v2 und `harness.models`**
  - Do:
    - `brain/src/tandem_brain/workspace/__init__.py` `create_agent` nach §18:
      - Harness gegen `Harnesses/` und Detection (`harness/detection.py`) prüfen;
      - Modell gegen `harness.models` prüfen;
      - `project` in absolute Pfade auflösen (Second-Brain-Root aus `workspace.profile`);
      - `scope` schreiben.
    - Neuer Befehl `harness.models` in `harness/detection.py` (`detection_commands`, dort liegen die übrigen `harness.*`); `main.py:271-280` setzt die Befehle zusammen und füllt `hello.commands`.
  - Done when: pytest mit diesen Fällen:
    - gültig (deepagents mit Modell, claude-code ohne Modell);
    - `unknown_harness`;
    - `harness_missing` mit `install`;
    - `model_unavailable` (OpenAI-Modell an claude-code);
    - Projekt außerhalb des Second Brain → `bad_args`;
    - Frontmatter exakt wie §18.

- [x] **T19.3 Runner erzwingt den Scope für alle Harnesses**
  - Do:
    - **Vorhanden:** `Scope` (`workspace/__init__.py:159-176`) leitet Grants aus `scope.read`/`scope.write` ab; `runner.py:231` und `deepagents.py:95-118` nutzen ihn. `Scope` wird um `network`/`terminal` erweitert, `scope.repo` (`runner.py:278-291`) bleibt.
    - deepagents: `FilesystemPermission` bleibt; deny `sources`/`_raw` ist ergänzt (M17).
    - **Neu für CLI-Harnesses:** Heute bekommen sie keine Datei-Tools, sie laufen nur in `run_dir/work` (`harness/adapters/cli.py:82,113`), und `mcp_tools.py` kennt nur `mcp_list`/`mcp_call`. Neue Brain-MCP-Tools `fs_read`, `fs_list` und `fs_write` prüfen jeden Pfad gegen den `Scope`. Sie kommen in die `--allowedTools` des CLI-Adapters und von `claude_code.py`.
    - `network: false` → kein Fetch-Tool in der Allowlist.
    - `terminal: false` → kein `run_command`.
  - Done when: pytest je Harness-Adapter (deepagents, claude-code-Adapter mit Fake-CLI):
    - Schreiben nach `research/x.md` erlaubt;
    - nach `context/x.md` abgelehnt;
    - nach `sources/x.pdf` abgelehnt, auch mit `scope.write: [<Projekt>]`;
    - Lesen außerhalb des Projekts abgelehnt.

- [x] **T19.4 UI: Dialog, Sidebar, DM**
  - Do: Umsetzung des abgenommenen Mockups.
    - `ui/pages/chat.js` (Dialog `agent` mit `fields(d)` und `rerender` für den Modell-Filter, `ok` sendet §18).
    - `ui/core.js` `renderSide` (Agent-Zeilen, §21).
    - `ui/pages/chat.js` Kopfzeile mit Chips und Stop-Button. Der Stop nutzt den vorhandenen Befehl `runs.cancel` (`main.py:323`).
    - `ui/pages/projects.js:92`: Kontextspalte zeigt den Projekt-Agent mit Status; „Spawn project agent“ öffnet den Dialog mit vorbelegtem Ordner.
    - Projekt-Agents nutzen standardmäßig den Chat-Stil `grok`, unabhängig vom globalen Stil. Der Agent kann das per Einstellung überschreiben.
  - Done when: Playwright (Fake-Adapter, `ui/adapters/fake.js` erweitert):
    - aus Projekt „Verein“ einen Agent mit Claude Code anlegen;
    - er erscheint unter Tandem mit Badge;
    - die DM zeigt die Chips;
    - Status wechselt beim Senden `idle → running → idle`.

    Dazu Screenshots in `docs/phase-3/shots/`.

- [ ] **T19.5 Live-Prüfung**
  - Do: Echter Lauf mit Claude Code (Claude-Login) und mit deepagents (konfiguriertes Modell) in einem Test-Projekt.
  - Done when: `LOG.md` hält fest:
    - Agent schreibt `research/…`;
    - Versuch nach `context/` wird abgelehnt, mit Meldung im Chat;
    - Mail-Entwurf erscheint als Freigabe-Karte.

    Fehlt ein Login: `BLOCKED: <Grund>`.

**Owner-Entscheidungen 15.12.2026** (Design: `Steve/design/stage-mode.html#dialog`, `#chat`): Ein Agent ist ein Chat (z. B. Claude Code) mit Name in einem Ordner; dazu können Skripte kommen und später weitere Verbindungen. Daraus folgen T19.6–T19.8.

- [x] **T19.6 Agent archivieren und wiederherstellen**
  - Do:
    - `agents.archive {id}` / `agents.restore {id}` (§18). Archivieren setzt `archived: true` in der Frontmatter des Agents; der Ordner wird **nicht** verschoben, Pfade und Run-Historie bleiben.
    - Archivieren pausiert alle Automationen des Agents (`on = 0`, gemerkt in `paused_by_archive`), entfernt ihn aus @-Mentions und lehnt neue Läufe mit `agent_archived` ab. Restore schaltet nur die so pausierten Automationen wieder an.
    - UI: Button „Archive“ in der Chat-Kopfzeile, Hinweiszeile mit „Restore“, gesperrtes Eingabefeld, einklappbare Gruppe „Archived“ in der Sidebar.
  - Done when: pytest (Archivieren pausiert genau die Automationen dieses Agents, Lauf → `agent_archived`, Restore stellt sie wieder her, Dateien unverändert) und Playwright (Agent wandert nach „Archived“, Eingabe gesperrt, nach Neustart unverändert).

- [x] **T19.7 Eine Datei als Agent-Kontext anheften**
  - Do:
    - Frontmatter-Feld `context: ["<relativer Pfad im Projekt>"]` (§18). Der Agent liest diese Datei bei **jedem** Lauf zuerst. Dauerhaft, nur lesend.
    - Nur innerhalb des eigenen Projekts. Eine Datei aus einem anderen Projekt erzeugt eine Karte `scope_grant` (§22) statt sie still zu erlauben.
    - `agents.create` nimmt `context` an; `agents.set_context {id, path|null}` ändert es später.
    - UI: In der Projektansicht „Use as agent context“ im Kopf der Datei; Chip im Eingabefeld mit ×; der Dialog „New agent“ zeigt „Starts with <Pfad> as context“; die Chat-Kopfzeile zeigt den Datei-Chip.
  - Done when: pytest (Kontextdatei landet im Prompt jedes Laufs, Datei außerhalb des Projekts → `scope_grant`-Karte, Schreiben in die Kontextdatei abgelehnt, wenn sie nicht in `research/` liegt) und Playwright (Chip setzen, Agent anlegen, Chip in der DM sichtbar).

- [x] **T19.8 Projektansicht wie in der App**
  - Do: `ui/pages/projects.js` bleibt die Vorlage (Baum mit MD/SKILL/CODE, Zeile anklicken zum Bearbeiten, Code mit Zeilennummern, `sources/` als „Immutable evidence“). Neu sind nur der Button „Use as agent context“ (T19.7) und die M17-Ordnernamen.
  - Done when: Playwright: Zeile bearbeiten, Enter, Esc speichert auf Platte; `sources/`-Datei hat keinen Bearbeiten-Modus.
