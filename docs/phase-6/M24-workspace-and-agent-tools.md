# M24 · Main-Agent Workspace-Zugriff, echte Datei-Tools & Tool-Wahrheit

Priorität: **P0** · Voraussetzung für: M25, M26

## Ziel
Der Haupt-Agent (`Tandem / main`) soll seinen eigenen Workspace zuverlässig kennen und bearbeiten können: alle Projekte im Second Brain lesen, offene Freigaben/Updates/Runs einsehen, echte Ordner und Dateien auf der Festplatte anlegen und in den Settings exakt die Tools anzeigen, die der Agent wirklich aufrufen kann.

---

## Tickets

- [x] **T24.1 Main-Agent erhält Lese-Scope auf den Second Brain & konsistente Pfadauflösung**
  - **Problem:** `~/Tandem/Agents/main/AGENT.md` hat `scope.read: [.]`, was nur `~/Tandem` mountet. Projekte unter `secondBrain.projects` (z. B. `~/Desktop/Benedikt/Projekte`) werden von `DeepAgentsAdapter` mit *„Zugriff verweigert“* blockiert.
  - **Dateien:** `brain/src/tandem_brain/workspace/__init__.py`, `brain/src/tandem_brain/harness/adapters/deepagents.py`, `brain/src/tandem_brain/harness/runner.py`
  - **Do:**
    - Für `main` automatisch `second_brain["root"]` (und falls separat `second_brain["projects"]`) in `Scope.read_roots` aufnehmen; `sources/` bzw. `_raw/` bleibt strikt schreibgeschützt (`ReadOnly`).
    - In `_prompt()` (`deepagents.py`) die gemounteten Pfade (`/scope/0/`, `/scope/1/` + Klartext-Beschreibung „Second Brain / Projekte“) eindeutig erklären, damit das Modell nicht auf `/` oder unmounted Host-Pfade zugreift.
  - **Done when:**
    - `pytest` prüft, dass `main` Dateien in `secondBrain/Projekte` lesen kann, `sources/` aber weiterhin beim Schreiben blockiert wird.
    - Live-Test in `Tandem.app`: Frage *„Welche Projekte gibt es aktuell in meinem Workspace?“* listet alle 9 Projekte fehlerfrei auf.

- [x] **T24.2 Workspace-Selbstwissen-Tools (`workspace.list_*`) im Brain registrieren**
  - **Problem:** Kein Agent hat strukturierte Lese-Tools für den eigenen Store (Projekte, offene Prepared-Karten, Updates, laufende/beendete Runs, vorhandene Agenten).
  - **Dateien:** `brain/src/tandem_brain/tools/registry.py`, `brain/src/tandem_brain/tools/schemas/workspace.*.json`
  - **Do:**
    - Neue `local`-Tools mit JSON-Schema hinzufügen:
      - `workspace.list_projects()` → Projekt-ID, Name, Ordnerpfad, zugeordneter Agent, Anzahl Dateien.
      - `workspace.list_cards(status="open", limit=25)` → offene/erledigte Approval-Cards.
      - `workspace.list_updates(limit=20)` → aktuelle Updates aus `notification`.
      - `workspace.list_runs(agent="", limit=20)` → aktive, wartende, fehlgeschlagene und letzte Runs inkl. Fehlertext.
    - Alle neuen Tools in `REACH` (`local`) eintragen, damit `test_phase3_m19_scope` grün bleibt.
  - **Done when:**
    - `pytest` deckt alle 4 Tools inkl. Scope-Regeln ab.
    - `main` nutzt `workspace.list_projects` im Live-Chat statt blind im Dateisystem zu raten.

- [x] **T24.3 `create_project`, `create_folder`, `create_file` schreiben echt auf die Festplatte**
  - **Problem:** In `brain/src/tandem_brain/tools/registry.py:242-251` legen diese drei Tools nur Zeilen in SQLite (`project` / `project_file`) an — auf der Festplatte entsteht weder ein Ordner noch eine Datei.
  - **Dateien:** `brain/src/tandem_brain/tools/registry.py`, `brain/src/tandem_brain/workspace/onboarding.py`
  - **Do:**
    - `create_project`: erstellt den echten Projektordner im Second-Brain-Projektverzeichnis inkl. Standardstruktur (`AGENTS.md`, `context/`, `research/`, `sources/`), validiert Pfadgrenzen (`below(target, projects_root)`) und synchronisiert mit dem Store.
    - `create_folder`: legt den echten Unterordner im Projekt an (verweigert Schreibzugriff in `sources/`).
    - `create_file`: schreibt die echte Datei auf Platte (verweigert `sources/` und Path-Traversal `..`), gibt realen Pfad und Status zurück.
  - **Done when:**
    - `pytest` prüft echte Datei-/Ordner-Erstellung, Schreibschutz auf `sources/` und Path-Traversal-Abwehr.
    - Ein per Tool angelegtes Projekt erscheint sofort sowohl im Finder als auch in der Tandem-Sidebar unter `Projekte`.

- [x] **T24.4 Single Source of Truth für `Settings → Agent tools`**
  - **Problem:** `Settings → Agent tools` listet statisch 32 Dialog-Signaturen (z. B. `agents.create`, `rename_project`, `add_local_server`), die teils gar nicht in der `ToolRegistry` existieren; umgekehrt fehlen echte Agent-Tools (Mail, Memory, Screen, Stage, Multi-Agent).
  - **Dateien:** `brain/src/tandem_brain/main.py`, `brain/src/tandem_brain/server/app.py`, `ui/pages/settings.js`, `ui/adapters/fake.js`
  - **Do:**
    - Neuen Bridge-Befehl `tools.list` bereitstellen, der live alle registrierten Brain-Tools inkl. Name, Beschreibung, Kategorie, Reach (`local`/`network`/`terminal`) und Approval-Pflicht liefert.
    - `Settings → Agent tools` rendert direkt aus `tools.list` (mit Filter nach Kategorie/Reach und Hinweis, welche Tools eine Approval-Card auslösen).
    - Stub-Tools (`connect_app`, `add_account`, `draft_message`) entweder sauber an die echten Flows anbinden oder klar als UI-Dialog statt Fake-Tool markieren.
  - **Done when:**
    - Jedes in `Settings → Agent tools` gezeigte Tool existiert 1:1 in der aktiven `ToolRegistry`.
    - `contract.test.mjs` bleibt grün.
