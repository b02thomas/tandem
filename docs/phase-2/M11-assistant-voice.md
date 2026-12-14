# M11 · Desktop-Assistent & Voice konsolidieren

Branch: `feat/m11-assistant-voice` · Architektur: `docs/tandem-agent-architecture-v2.html` §1–§2 · Contracts: §12.

## Tickets

- [ ] **T11.1 Gemeinsame Agentenidentität & Gesprächsverlauf (Overlay ↔ Brain)**
  - Do:
    - Overlay-Ask-Bar (Text) sendet Nachrichten direkt über die Bridge an `chat.send { agent: "main", via: "overlay" }` im Python-Brain statt an die alte Jarvis-Schleife in `senses/sidekick.mjs`.
    - Antworten, Tool-Steps und Approval-Cards erscheinen synchron im Overlay **und** im Workspace-Chat (`main`).
  - Done when: Eine Frage im Desktop-Overlay erscheint sofort im Workspace-Chat-Verlauf und umgekehrt (getestet via pytest + Playwright).

- [ ] **T11.2 Gemini Live Voice an den Tandem Main Agent koppeln**
  - Do:
    - Brain stellt `GET /voice/context`, `POST /voice/tool` und `POST /voice/turn` bereit (§12).
    - `senses/live.mjs` lädt beim Start der Live-Session den Tandem-Kontext (`AGENTS.md`, `_config/voice.md`, `Memory/AGENTS.md`) statt des alten Jarvis-Prompts.
    - Tool-Calls aus Gemini Live (inkl. `tandem.delegate` für komplexe Aufgaben auf Claude/ChatGPT/Ollama) werden ans Brain weitergeleitet; abgeschlossene Turns landen im gemeinsamen Chat-Verlauf und Memory-Buffer.
  - Done when: Fake-Live-Socket-Test in `senses` + pytest im `brain` beweisen: System-Prompt kommt vom Brain, Tool-Call erzeugt Store-Änderung bzw. Approval-Card, Turn landet in `entity: "message"`.

- [ ] **T11.3 Claude/ChatGPT/Ollama Voice-Pfad (ohne Gemini-Key)**
  - Do:
    - Wenn der Nutzer als Voice-Modus `parakeet+chat` wählt (oder kein Gemini-Key hinterlegt ist), geht das lokale Parakeet-Transkript (`tandem-voice`) direkt an `chat.send("main")` (läuft auf Claude Login, ChatGPT Login oder Ollama) und gibt die Antwort im Overlay + optional per Sprachausgabe zurück.
  - Done when: End-to-End-Test mit simuliertem Transkript durchläuft `tandem-voice` → `brain` → Overlay-Status (`listening` → `thinking` → `executing` → `speaking` → `idle`).

- [ ] **T11.4 Keine doppelten Orbs während des Onboardings**
  - Do:
    - Während das Onboarding geöffnet ist, blendet die Rust-Shell den Desktop-Orb zuverlässig aus und zeigt ausschließlich den Onboarding-Assistenten; nach Abschluss erscheint genau ein LED-Globus.
  - Done when: Onboarding-Test bestätigt: zu keinem Zeitpunkt sind zwei Assistenten gleichzeitig sichtbar.

## Gate M11
Alle 4 Suites + `./scripts/build.sh dev` grün. Code-Guardian Diff-Review auf `main..feat/m11-assistant-voice` grün.
