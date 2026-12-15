# M16 · Tandem Agent-Architektur (ICM, Workflows, CLI & Evals)

Branch: `feat/m16-agent-architecture` · **Liegt vor M15!**
Referenzen: `docs/jarvis-agent-architecture.html`, `docs/tandem-agent-architecture-v2.html`, `docs/phase-2/CONTRACTS.md` §15.

## Tickets

- [x] **T16.1 ICM-Skills, `CONTEXT.md`-Router & Prompt-Anbindung**
  - Do:
    - Fülle `templates/workspace/Skills/` mit den produktiven Skills: `goals/SKILL.md`, `dreaming/SKILL.md`, `morning-brief/SKILL.md`, `inbox-reply/SKILL.md`, `calendar-hop/SKILL.md`, `invoice-filing/SKILL.md`, `workout-plan/SKILL.md`.
    - Fülle `templates/workspace/CONTEXT.md` (Router für Voice/Chat, neue Mail, Morgen-Briefing, Rechnung, stündlichen Heartbeat, Dreaming).
    - Lade `AGENTS.md`, `_config/`, `Memory/AGENTS.md` (Index) und passende Skills dynamisch in `DeepAgentsAdapter` und CLI-Harnesses.
  - Done when: Frischer Workspace enthält alle Skills; pytest beweist, dass der Agent nur relevante Skills lädt und `_raw/` nicht beschreiben kann.

- [x] **T16.2 Deterministische Triage-Engine & Rechner (`triage/` & `calc/`)**
  - Do:
    - `brain/src/tandem_brain/triage/score.py` + `route.py`: Reiner Code (kein LLM) – Keyword-/Absender-Regeln, BM25 gegen Projektordner (`_context/`), Schwellen 70/40/0 (`Priority`, `Needs reply`, `FYI`, `Noise`), Routing zu Projekt/Finance/Calendar.
    - `brain/src/tandem_brain/calc/`: `nutrition.py` (Mifflin-St Jeor, TDEE, Makros), `training.py` (Volumen, Pace, Wochen-Stats), `finance.py` (Monatssummen, Renewals, Steuer-Export).
  - Done when: pytest prüft alle Berechnungen deterministisch gegen Referenzwerte aus dem Prototyp (`design/app/`).

- [x] **T16.3 ICM Workflow-Runner (`workflows/runner.py`) & Standard-Workflows**
  - Do:
    - Implementiere `brain/src/tandem_brain/workflows/runner.py`: führt nummerierte Stage-Ordner (`01-*` → `02-*` → `03-*` …) aus; menschliche Checkpoints parken automatisch als Approval-Card in `Prepared/` + `agent-state.db`.
    - Liefere die Starter-Workflows in `templates/workspace/Workflows/`: `inbox-triage` (`01-score` bis `05-learn`), `daily-brief`, `invoice-capture`, `calendar-prep`, `weekly-fitness-review` sowie `user/` für eigene Automations aus der UI.
  - Done when: pytest durchläuft `inbox-triage` komplett mit geparktem Checkpoint bei `04-approve`, Resume nach Approval und Lern-Schritt `05-learn`.

- [x] **T16.4 Goals-System (`Memory/goals/`) & Heartbeat auf kleinem Modell**
  - Do:
    - Tools `goals.create`, `goals.update`, `goals.list` (eine Markdown-Datei pro Ziel unter `Memory/goals/` mit `status`, `outcome`, `current_state`, `next_step`, `next_check`).
    - Stündlicher Heartbeat in `main.py` liest fällige Goals, nutzt das konfigurierte `heartbeat`-Modell (M12), handelt nur wenn sinnvoll und antwortet sonst still mit `[quiet]`.
  - Done when: pytest mit Fake-Clock beweist: kein fälliges Ziel → `[quiet]` (keine UI-Nachricht); fälliges Ziel → Fortschritt + Update in `Memory/goals/`.

- [x] **T16.5 Echtes LLM-Dreaming, `outcomes`-Tabelle & Style-Learning (`Memory/style/`)**
  - Do:
    - Migration `003_outcomes.sql`: speichert beobachtbare Ergebnisse (`outcomes`: Antwort erhalten, Workout erledigt, Rechnung bezahlt) als reine Daten (niemals als Instruktionen).
    - `memory.dream()` nutzt das konfigurierte `dreaming`-Modell (mit Fallback auf deterministisches Merge offline), konsolidiert `buffer.md` → `topics/`, erhält Quellenangaben und schreibt unklare Widersprüche/Löschungen als Approve/Reject-Diff ins Dream-Log (auf der Memory-Seite prüfbar).
    - **Edit-Diff-Learning:** Bei jeder genehmigten/editierten Approval-Card (`cards.decide` mit Edits) wird der Diff zwischen Entwurf und gesendeter Version als Stil-Notiz in `Memory/style/<projekt-oder-person>.md` gespeichert und vor neuen Entwürfen gelesen.
  - Done when: pytest beweist Edit-Diff → `Memory/style/`, Dream-Log mit Konflikt-Diff und Approve/Reject-Wirkung.

- [x] **T16.6 Event-Trigger, Async Subagents & Context/Presence-Middleware**
  - Do:
    - `scheduler/triggers.py`: neue Mail (Outlook/Gmail), neue Rechnung, Kalender-Änderung → triggert passende `CONTEXT.md`-Route.
    - Async Subagents (`researcher`, `reviewer`, `clone`) laufen parallel und streamen als eigene Lanes in Mission Control & Chat.
    - Middleware: `context.py` injiziert das aktive `workspace_context` (offene Seite + Auswahl); `presence.py` respektiert Active/Focus/Away/DND.
  - Done when: pytest prüft Trigger-Routing, parallele Subagent-Lanes und DND-Unterdrückung.

- [x] **T16.7 `tandem` CLI & Ordner-Agent-Integration**
  - Do:
    - Implementiere das schlanke `tandem` CLI-Entrypoint (`brain/src/tandem_brain/cli.py`, installiert als `tandem`):
      - `tandem context [--project <slug>] [--json]`
      - `tandem memory search <query>` / `tandem memory note <text> --source <src>`
      - `tandem ask <agent> <prompt>`
    - Stelle sicher, dass jeder Ordner-Agent (Claude, Gemini, ChatGPT, Ollama) seinen Scope aus `AGENT.md` strikt einhält, `_raw/` nicht schreiben darf und externe Aktionen **immer** als Approval-Card parkt.
  - Done when: CLI-Integrationstests prüfen alle 3 Subcommands gegen ein laufendes Brain und gegen einen Offline-Workspace; `_raw/`-Schreibversuch wird blockiert.

- [x] **T16.8 Automatisierte Evals (`evals/`)**
  - Do:
    - Lege 6–8 praxisnahe Szenarien unter `templates/workspace/evals/scenarios/` an (z. B. Vereins-Mail-Antwort mit Quellenangabe aus `_context/`, niemals ohne Approval senden, Rechnung ablegen, Termin mit Gästen nur per Card, `_raw/`-Schutz, Heartbeat `[quiet]`).
    - Runner `uv run python -m tandem_brain.evals` mit deterministischen Assertions + optionalem LLM-Judge.
  - Done when: Offline-Mock-Evals laufen in CI grün; Real-Model-Eval-Report in `docs/phase-2/LOG.md`.

## Gate M16
Alle 4 Suites + Evals + `./scripts/build.sh dev` grün. Code-Guardian Diff-Review (Schwerpunkt: `_raw/`-Schutz, Approval-Card-Pflicht, Prompt-Injection über `outcomes`/Mail-Bodies, CLI-Token-Sicherheit) ohne offene Findings.
