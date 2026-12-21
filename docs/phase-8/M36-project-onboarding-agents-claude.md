# M36 · Project Onboarding (`AGENTS.md` + `CLAUDE.md` mit `@AGENTS.md`)

**Priorität:** P0 · Schritt 2 in Phase 8  
**Bezug:** Entscheidungsfragen #1 & #2 (kein Offline-RAG — Ordnerstruktur in `projects/` ist das Gedächtnis)

## Architektur: CLI vs. MCP
**Es ist kein zwingender MCP nötig.** Lokale CLI-Agenten (Claude Code, Codex, Gemini CLI) können direkt die Tandem-CLI aufrufen oder Dateien anlegen.
Die sauberste Lösung ist **ein gemeinsamer Python-Core** (`brain/src/tandem_brain/workspace/project_onboarding.py`), den zwei Wege nutzen:
1. **`tandem project onboard <name>`** (CLI — direkt nutzbar vom Terminal und jedem Harness-Chat)
2. **Tandem Chat / Brain-Tool `project.onboard`** → legt **immer erst eine Approval-Card** (`kind: "project_onboard"`) an und schreibt erst nach Klick auf *Accept* die Dateien + trägt das Projekt in die DB ein.
3. *Optional:* Dünne MCP-Registrierung desselben Tools **nur**, falls ein externes Harness die Approval-Card in Tandem auslösen soll statt direkt ins Dateisystem zu schreiben.

## Aufgaben
- [ ] **T36.1 Gemeinsamer Onboarding-Core**
  - Erzeugt unter `projects/<slug>/`:
    - `AGENTS.md` (Quelle der Wahrheit: Ziel, Ordnerstruktur, Agent-Regeln, `sources/` read-only)
    - `CLAUDE.md` mit `@AGENTS.md` Import (+ optionale Claude-spezifische Hinweise)
    - `CONTEXT.md` (Kurzüberblick für schnelles Projekt-Loading)
    - Standard-Unterordner: `sources/` (read-only), `research/`, `notes/` (optional `decisions/`, `assets/`)
  - Schützt gegen Überschreiben bestehender Dateien (nur explizites `--force` oder Diff-Ansicht).
- [ ] **T36.2 Approval-Card-Pflicht (`kind: "project_onboard"`)**
  - Vor jedem Schreiben aus Tandem Chat oder UI-Button wird eine Karte in *Prepared for you* angelegt, die alle geplanten Pfade + eine Vorschau der `AGENTS.md` zeigt.
  - Erst `cards.decide(..., "send")` führt das Schreiben aus und aktualisiert `project` / `project_file` im Store.
- [ ] **T36.3 UI-Einstieg in `ui/pages/projects.js`**
  - Button **`+ Onboard`** im Header der *Projekte*-Seite.
  - Öffnet kompakten Dialog (Name, Typ, Ziel, Ordner-Chips) → bereitet die Approval-Card vor.
- [ ] **T36.4 CLI-Befehl `tandem project onboard`**
  - `tandem project onboard <name> --type code --goal "..." [--dry-run] [--no-claude-import]`

## Akzeptanzkriterien
- `AGENTS.md` ist die einzige gepflegte Regeldatei; `CLAUDE.md` verweist per `@AGENTS.md` darauf (kein Drift).
- Aus Tandem Chat & UI wird **nie** ohne vorherige Approval-Card auf die Platte geschrieben.
- Neu angelegte Projekte erscheinen sofort in der Sidebar unter *Projekte*.
