# M37 · `tandem context` Projektordner-Kontext-Engine & Standard-Skills-Sync

**Ziel:** Sowohl die `tandem` CLI als auch Tandem-Agenten erhalten deutlich besseren, strukturierten und token-budgetierten Kontext aus Projektordnern (wie für Phase 8 vorgemerkt) — und alle bereits vorhandenen Standard-Skills & Workflows werden automatisch in `~/Tandem/Skills/` bzw. `~/Tandem/Workflows/` aktiviert.

---

## Tickets

### [ ] T37.1 · Automatischer Sync der Standard-Skills & Workflows in bestehende Workspaces
- **Dateien:** `brain/src/tandem_brain/workspace/onboarding.py`, `brain/src/tandem_brain/main.py`
- **Ursache (Live-Befund vom 21.12.2026):** `~/Tandem/Skills/` und `~/Tandem/Workflows/` sind bei bestehenden Nutzern leer, obwohl `templates/workspace/Skills/` 7 Skills (`calendar-hop`, `dreaming`, `goals`, `inbox-reply`, `invoice-filing`, `morning-brief`, `workout-plan`) und `templates/workspace/Workflows/` 5 Workflows enthält.
- **Aufgabe:**
  - Beim Brain-Start fehlende Template-Skills und -Workflows non-destruktiv nachkopieren (vorhandene eigene Anpassungen werden **niemals** überschrieben).
  - Sichtbarkeit aller aktiven Skills in **Settings → Skills / Agent tools**.
- **Akzeptanzkriterien:**
  - Nach App-Start enthält `~/Tandem/Skills/` alle 7 Standard-Skills und `~/Tandem/Workflows/` alle 5 Workflows, ohne bestehende Dateien zu überschreiben.

### [ ] T37.2 · `tandem context` v2: Projektordner-Kontext-Engine, Token-Budget & Benchmark
- **Dateien:** `brain/src/tandem_brain/icm.py`, `brain/src/tandem_brain/cli.py`, `brain/src/tandem_brain/harness/runner.py`
- **Aufgabe:**
  - Erweiterte CLI-Optionen:
    - `tandem context --project <slug> | --folder <path> [--task "..."] [--budget 8000] [--include-deliverables] [--attach-thread <threadId>] [--json]`
  - **4-Schichten-Kontextaufbau für Projektordner:**
    1. **Regeln & Identität:** `AGENTS.md` + Projekt-Metadaten + Ordnerbaum (kompakt, ignoriert `.git`/`node_modules`/`.venv`).
    2. **Kernwissen:** `context/*.md` priorisiert nach Aktualität und Task-Relevanz (BM25 / Keyword-Match).
    3. **Ergebnisse & Quellen-Index:** Kurze Inhalts-Übersicht der Dateien in `deliverables/`, `research/` und `sources/` (inkl. extrahierter Überschriften aus PDF/DOCX/PPTX/XLSX — ohne den Kontext zu fluten).
    4. **Aktive Skills:** Passende Projekt- und Workspace-Skills per Metadaten.
  - **Benchmark-Testsuite:** Messbarer Vorher/Nachher-Vergleich (Token-Verbrauch, gefundene Projektfakten, Antwort-Qualität) auf einem echten Multi-Datei-Projekt.
- **Akzeptanzkriterien:**
  - `tandem context --project bmv-weichs --task "Jahresbericht" --budget 6000` bleibt strikt innerhalb des Budgets, listet `AGENTS.md`, relevante `context/`-Dateien und `deliverables/`-Übersichten und lässt sich mit `--attach-thread` direkt in einen Agent-Thread einspeisen.

---

## Verifikation
- `pytest tests/test_phase8_m37.py` (Skill-Sync-Idempotenz, Token-Budget-Einhaltung, Ordner-Ranking, Benchmark-Assertions).
- Live-CLI-Test: `tandem context --project <echtes-projekt> --json` gegen deine echten Projektordner.
