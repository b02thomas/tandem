# Tandem · Phase 6 Implementierungsplan: Zuverlässigkeit, Multi-Agent-Workflow & Agent-Tools

Phase 6 schließt alle technischen Lücken, Bugs und Tool-Defizite aus der End-to-End-Prüfung vom 20.12.2026 (Code-Audit, Test-Suites und Live-Computer-Use-Verifikation in `Tandem.app`).

**Ziel:** Aus Tandem wird ein verlässliches, durchgängiges Agenten-System im Alltag — inklusive echtem Multi-Agent-Spawning in Ordnern & Git-Worktrees (ähnlich `orca cli`), funktionsfähigem Stage-Browser, sauberer Inbox-Triage ohne Newsletter-Spam und ehrlicher Fehler-/Status-Anzeige.

> **Bewusst außerhalb von Phase 6:** Punkt 6 (*Automatisierte End-to-End-Abnahme / CI-Release-Gate*) ist auf Wunsch des Owners ausgenommen und wird separat behandelt.

---

## Ausgangslage (Audit & Live-Befunde vom 20.12.2026)

1. **Main-Agent blind für eigene Projekte:** Auf die Frage nach Workspace-Projekten antwortete `main` mit *„Zugriff auf die verfügbaren Pfade wurde verweigert“* (obwohl 9 Projekte vorhanden sind). Zudem schreiben `create_project`, `create_folder` und `create_file` in `registry.py` nur SQLite-Zeilen statt echte Dateien/Ordner.
2. **Agent kann keine echten Subagenten in Ordnern starten:** `spawn_agent` in `registry.py` ist ein alter Phase-1-Dummy (nur SQLite-Insert). Die echte Infrastruktur (`agents.create`, `_prepare_worktree`, `cli.py`) existiert bereits, ist aber für Agenten nicht als Tool verdrahtet und auf Second-Brain-Ordner begrenzt.
3. **Fehlende Arbeits-Tools im Brain:** Suche (`fs_search`/`fs_glob`), Patch-Edits (`fs_edit`), Shell/Tests (`shell.run`), Git (`git.status`/`diff`/`commit`), Web (`web.search`/`web.fetch`) und System/Alltag (`app.open`, Kalender-Edit, Tasks) fehlen im Brain oder existieren nur isoliert in `senses/`.
4. **Stage-Browser & Screen-Agent unzuverlässig:** Der native Child-Webview rendert über `<dialog>` nur eine dunkle leere Fläche; `stage.open` scheiterte zuvor im Agent-Lauf; `FreefallScreenEngine` in `registry.py` hat kein `cards`-Objekt für Approval-Cards.
5. **Inbox & `Prepared for you` überflutet:** 42 offene Karten, darunter Werbe-Newsletter (Score 5, als `Bulk/newsletter` erkannt) mit generischer Antwort-Vorlage und falschem `Invoice`-Label; statische Score-Begründung in der rechten Inbox-Spalte.
6. **Status-Lügen & fehlender CLI-Approval-Kanal:** `ui/core.js:364` zeigt abgestürzte Runs (`failed`) als `Queued`; CLI-Harnesses (Claude Code / Codex / Gemini CLI) bekommen alle Tools aus `config/approvals.md` komplett entzogen.
7. **Automations, Connected Apps & UI-Widersprüche:** Automations zeigen „4 running“ bei 0 Run-Logs; `Connected Apps` zeigt „Add Composio key“ trotz aktivem Gmail/Outlook-Sync; `Settings → Agent tools` listet nicht existierende Agent-Tools; 3 fehlende Fake-Commands brechen `ui/test/contract.test.mjs`, dazu 1 roter Test in `senses/test/hands.test.mjs` und 5 rote Playwright-Specs.

---

## Meilensteine (empfohlene Reihenfolge)

| # | Datei | Fokus | Priorität |
|---|---|---|---|
| **M24** | [M24-workspace-and-agent-tools.md](M24-workspace-and-agent-tools.md) | Main-Agent Projektzugriff, echte Dateisystem-Sync für Projekt-Tools & Single-Source-of-Truth Tool-Registry | P0 |
| **M25** | [M25-multi-agent-orca-workflow.md](M25-multi-agent-orca-workflow.md) | Echtes Multi-Agent-Spawning (`agent.spawn`/`run_task`/`status`/`read_output`/`cancel`), beliebige Ordner & Git-Worktrees wie `orca cli` | P0 |
| **M26** | [M26-brain-coding-web-system-tools.md](M26-brain-coding-web-system-tools.md) | Coding-, Shell-, Git-, Web- und Alltags-Tools im Brain (sicher über `safety.mjs` & Scope gesteuert) | P0 |
| **M27** | [M27-browser-screen-and-approvals.md](M27-browser-screen-and-approvals.md) | Integrierter Stage-Browser (kein schwarzer Kasten), Screen-Agent Approval-Cards & CLI-Approval-Transport | P1 |
| **M28** | [M28-inbox-triage-and-prepared-quality.md](M28-inbox-triage-and-prepared-quality.md) | Newsletter-Filter für `Prepared for you`, korrektes Card-Labeling & echte Score-Begründung | P1 |
| **M29** | [M29-observability-apps-and-ui-stability.md](M29-observability-apps-and-ui-stability.md) | Run-Status (`Failed`/`Retry`/Fallback), Startup-Health-Check, Automations-Logs, Connected Apps & UI-Fixes | P1 |

---

## Ausführungs- & Verifikationsprinzip

Für jeden Meilenstein gilt:
1. **Implementierung** entlang der Ticket-Checklisten (kleine, gezielte Änderungen pro Ticket).
2. **Gezielte Unit-/Integrationstests** (Python `pytest`, Node `senses`, UI-Tests) direkt für die geänderten Komponenten.
3. **Live-Verifikation in `Tandem.app` per Computer Use** nach Abschluss des Meilensteins (echter Prompt, echte UI-Interaktion, sichtbares Ergebnis).
