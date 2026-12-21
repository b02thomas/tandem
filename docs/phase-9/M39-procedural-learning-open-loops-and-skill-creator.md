# M39 · Procedural Skill Learning, Open-Loops-Tracker & Skill-Creator

**Ziel:** Tandem merkt sich nicht nur Fakten, sondern lernt aus deinen Korrekturen echte Arbeitsregeln (*Procedural Memory*), behält offene Vorgänge über Tage/Wochen im Blick und kann neue Skills direkt im Chat erstellen.

---

## Tickets

### [ ] T39.1 · Procedural Learning: Aus Korrekturen dauerhafte Skill-Regeln lernen
- **Dateien:** `brain/src/tandem_brain/memory/__init__.py`, `brain/src/tandem_brain/cards/__init__.py`
- **Aufgabe:**
  - Wenn du eine vorbereitete Karte (E-Mail-Entwurf, Dokument, Ablage) vor dem Freigeben bearbeitest oder zweimal ähnlich korrigierst, extrahiert Tandem die zugrundeliegende Stil- oder Ablauf-Regel.
  - Schlägt per **Approval-Card** einen klaren Diff für die passende `Skills/<name>/SKILL.md` oder `AGENTS.md` vor — erst nach deinem OK wird die Regel dauerhaft aktiv.

### [ ] T39.2 · Offene-Schleifen-Tracker (`Memory/open_loops.md`)
- **Dateien:** `brain/src/tandem_brain/memory/__init__.py`, `brain/src/tandem_brain/tools/registry.py`, `brain/src/tandem_brain/briefing.py`
- **Aufgabe:**
  - Strukturierte Ablage für laufende Vorgänge über mehrere Tage/Wochen (`id`, `title`, `waitingOn`, `dueDate`, `project`, `threadRef`, `lastChecked`, `status`).
  - Tools `loops.add`, `loops.list`, `loops.resolve` + automatische Einbindung ins **Morning Briefing** (M35) und den täglichen Heartbeat (*„Seit 4 Tagen keine Antwort von X — Follow-up vorbereiten?“*).

### [ ] T39.3 · Skill-Creator im Chat (`skills.create`, `skills.list`, `skills.test`)
- **Dateien:** `brain/src/tandem_brain/tools/skills_tools.py` (neu), `brain/src/tandem_brain/tools/registry.py`
- **Aufgabe:**
  - Per Chat-Befehl (*„Mach aus diesem Ablauf einen Skill für unsere monatliche Abrechnung“*) erstellt Tandem einen sauberen `SKILL.md`-Ordner (mit Frontmatter, Schritten, optionalen Skripten & Trigger-Hinweis) in `~/Tandem/Skills/` oder `<Projekt>/skills/`.
