# M38 · Progressive Skill-/Tool-Loading & Context Engineering

**Ziel:** Der Agent sendet nicht mehr bei jedem Chat-Turn alle 95 Tool-Schemas ins Modell, sondern lädt Spezial-Tools bedarfsgerecht über Skills nach — und schützt lange Persistent Threads aktiv vor *Context Rot* (Kontext-Alterung).

---

## Tickets

### [ ] T38.1 · Progressive Disclosure: Kern-Tools + Skill-gebundene Spezial-Tools
- **Dateien:** `brain/src/tandem_brain/harness/adapters/deepagents.py`, `brain/src/tandem_brain/tools/registry.py`, `brain/src/tandem_brain/harness/runner.py`
- **Aufgabe:**
  - Aufteilung der 95 Tools in **Core-Tools** (~15 Kernwerkzeuge: Memory, Projekte/Dateien, Tasks, `skill.activate`) und **Skill-Gruppen** (`mail`, `calendar`, `documents`, `computer-use`, `fitness`, `finance`, `coding`, `web-research`).
  - System-Prompt listet kompakt alle verfügbaren Skills (Name + 1-Zeilen-Beschreibung); bei Bedarf aktiviert der Agent per `skill.activate(name)` die vollständige `SKILL.md` + die zugehörigen Tools für den laufenden Turn/Thread.
  - Messbare Reduktion der Prompt-Tokens pro Turn um > 50 % bei höherer Tool-Auswahl-Genauigkeit.

### [ ] T38.2 · Context-Offloading großer Tool-Ausgaben & Auto-Thread-Kompression
- **Dateien:** `brain/src/tandem_brain/harness/adapters/deepagents.py`, `brain/src/tandem_brain/chat.py`
- **Aufgabe:**
  - **Offloading-Middleware:** Tool-Ausgaben über 4 KB (z. B. lange Mails, Webseiten, `doc.read`) werden automatisch in `runs/<runId>/offload/` gespeichert; im aktiven Gespräch bleibt nur eine 400-Zeichen-Vorschau + Dateipfad zum Nachlesen.
  - **Auto-Summarization:** Überschreitet ein persistenter Thread eine Token-Schwelle (z. B. 60 % des Kontextfensters), fasst eine Middleware die älteren Nachrichten verlustarm zusammen (inkl. Fakten & offenen Punkten) und hält den Thread beliebig lange schnell und präzise.
