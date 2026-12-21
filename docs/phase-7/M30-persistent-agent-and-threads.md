# M30 · Persistent Agent & Multi-Thread pro Agent

**Ziel:** Aus `Tandem MAIN` (und jedem Projekt-Agenten) wird ein echter **Persistent Agent** nach dem LangChain-/Deep-Agents-Prinzip: dauerhaftes Gesprächsgedächtnis über Neustarts hinweg, mehrere benannte Threads pro Agent, automatische Memory-Injektion, echtes Lernen per LLM-Dreaming und proaktive Hintergrund-Wachheit.

**Auslöser (Live-Befund vom 21.12.2026):**
Die Prüfung von `~/Tandem/Data/agent-state.db` zeigte, dass jede Chat-Nachricht eine neue `thread_id = run_id` startet (`deepagents.py:70`) und nur 1 `HumanMessage` enthält. Außerdem injiziert `Harness._instructions()` weder `Memory/buffer.md`, noch `Memory/topics/*.md`, noch `Memory/style/*.md`, noch `config/owner.md`.

---

## Tickets

### [x] T30.1 · Dauerhafte `thread_id` & Multi-Thread-Verwaltung pro Agent
- **Dateien:** `brain/src/tandem_brain/store.py` (oder Schema), `brain/src/tandem_brain/chat.py`, `brain/src/tandem_brain/harness/runner.py`, `brain/src/tandem_brain/harness/adapters/deepagents.py`, `ui/pages/chat.js`
- **Aufgabe:**
  - Neues Entity/Konzept `thread` pro Agent (`id`, `agent`, `title`, `createdAt`, `updatedAt`, `archived`, `folder?`, `worktreeBranch?`).
  - `DeepAgentsAdapter` nutzt `configurable.thread_id = chat_thread_id` (statt `run_id`), sodass LangGraphs `AsyncSqliteSaver` (`agent-state.db`) den echten Gesprächsverlauf inkl. Tool-Calls über beliebig viele Nachrichten und App-Neustarts hinweg erhält.
  - Erst ein Klick auf **+ Neuer Thread** (`/new`) bzw. das Wechseln des Threads erzeugt eine neue `thread_id` (mit optionalem Kontext-Übernahme-Brief wie bisher).
  - Bridge-Befehle: `chat.threads_list`, `chat.thread_create`, `chat.thread_switch`, `chat.thread_rename`, `chat.thread_archive`.
  - **UI:** Im Agent-Chat-Header (und unter dem Agenten in der Sidebar) lassen sich Threads wechseln und mit **+ Neuer Thread** direkt erzeugen (auch von `tandem` CLI erzeugte Threads erscheinen sofort live).
- **Akzeptanzkriterien:**
  - Frage 1: *„Merke dir das Codewort SONNENBLUME42“* → App neu starten → Frage 2: *„Wie war mein Codewort?“* → Agent antwortet korrekt ohne Tool-Suche.
  - Zweiter Thread am selben Agenten startet sauber getrennt, während Thread 1 seinen kompletten Verlauf behält.

### [x] T30.2 · `MemoryMiddleware`: Automatische Gedächtnis- & Profil-Injektion
- **Dateien:** `brain/src/tandem_brain/harness/runner.py`, `brain/src/tandem_brain/memory/__init__.py`
- **Aufgabe:**
  - Beim Zusammenbauen der Instruktionen in `Harness._instructions()` automatisch und token-budgetiert (z. B. max. 6 KiB Memory-Block) injizieren:
    1. `config/owner.md` & `config/voice.md` (Owner-Profil, Präferenzen, Sprache)
    2. `Memory/style/*.md` (gelernte Stil-Korrekturen aus bearbeiteten Karten)
    3. `Memory/active_goals.md` (laufende Ziele / offene Zusagen)
    4. Die relevantesten Treffer aus `Memory/buffer.md` + `Memory/topics/*.md` passend zur aktuellen Nachricht (per FTS5-Suche).
  - Transparente Markierung im Prompt, welche Quellen geladen wurden, damit der Agent nie halluziniert.
- **Akzeptanzkriterien:**
  - Gespeicherte Präferenzen (`memory.note` oder `config/owner.md`) wirken automatisch in Chat-Antworten, ohne dass der Nutzer erst sagen muss *„schau in dein Gedächtnis“*.

### [x] T30.3 · Intelligentes Lernen & LLM-Dreaming (Episodic / Semantic / Procedural)
- **Dateien:** `brain/src/tandem_brain/memory/__init__.py`, `brain/src/tandem_brain/chat.py`, `brain/src/tandem_brain/main.py`
- **Aufgabe:**
  - Nach längeren Chat-Sitzungen (oder beim Thread-Archivieren / `/dream`) optional ein leichtes Modell (`roles.dream` / Fast-Model) nutzen, um:
    - dauerhafte Fakten/Vorlieben (`semantic`),
    - offene Zusagen/Fristen (`episodic`),
    - wiederverwendbare Arbeitsregeln (`procedural`)
    strukturiert zu extrahieren (mit Quellenangabe und strenger Secret-Redaction).
  - Bei Widersprüchen zu bestehenden Einträgen automatisch `propose_conflict_diff()` erzeugen, sodass der Nutzer auf der Memory-Seite per Approve/Reject entscheiden kann.
  - Fallback auf deterministische Deduplizierung, wenn kein Modell verfügbar/offline ist.
- **Akzeptanzkriterien:**
  - `/dream` fasst doppelte/ähnliche Notizen semantisch sauber zusammen und legt bei Konflikten einen prüfbaren Diff an.

### [x] T30.4 · Proaktiver Heartbeat & Event-Wakeup
- **Dateien:** `brain/src/tandem_brain/scheduler/__init__.py`, `brain/src/tandem_brain/main.py`, `brain/src/tandem_brain/updates.py`
- **Aufgabe:**
  - Konfigurierbarer, sparsamer Heartbeat-Check (z. B. alle 30 Min. während Arbeitszeiten, abschaltbar in Settings) sowie Event-Trigger bei:
    - neuer High-Priority-Mail (Score ≥ 65),
    - abgeschlossenem oder fehlgeschlagenem Hintergrund-Subagenten,
    - anstehendem Kalendertermin (< 15 Min.).
  - Schreibt prägnante Ergebnisse in `Updates` (und nur bei wirklich wichtigen Dingen ein Banner), pflegt `Memory/active_goals.md` und überschreitet niemals das konfigurierte Tages-Budget.
- **Akzeptanzkriterien:**
  - Ein fertiger Subagent weckt den Main-Agenten automatisch und postet eine kompakte Zusammenfassung im zuständigen Thread.

---

## Verifikation
- `pytest tests/test_memory.py tests/test_harness.py tests/test_phase7_m30.py`
- Live Computer-Use-Check in `Tandem.app`: Codewort-Test über App-Neustart hinweg + Thread-Wechsel in der UI.
