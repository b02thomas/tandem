# M13 · Jarvis technisch ablösen

Branch: `feat/m13-retire-jarvis`

## Tickets

- [x] **T13.1 Alte Jarvis-UI-Routen, redundante Settings und tote Helfer entfernen**
  - Do:
    - Entferne nicht mehr genutzte Jarvis-UI-Routen (`dist/jarvis/`-Altpfade, sofern durch M10/M11 ersetzt), doppelte Einstellungs-Seiten und veraltete Agent-Schleifen in `senses/` (`jobs.mjs`-Timer, alte `brain.mjs`-Memory-Schleife, alte Overlay-Chat-Schleife).
    - Behalte alle funktionierenden nativen Fähigkeiten: `tandem-voice` (Parakeet), `tandem-hands` (Screen/Klicks/EventKit), `senses/safety.mjs`, `senses/live.mjs` (Gemini Live) und das Auth/Models-Gateway.
  - Done when: Kein Feature existiert mehr doppelt zwischen `senses` und `brain`; `senses` `npm test` und `brain` `pytest` sind grün.

- [x] **T13.2 `senses/package.json` entschlacken**
  - Do:
    - Prüfe jede Dependency in `senses/package.json` (insbesondere `@kenkaiiii/ggcoder`, `onnxruntime-*`, ungenutzte transitive Pakete). Behalte nur, was für Auth-OAuth, `/v1/chat/completions`, Gemini Live (`@google/genai`) und `web_fetch` wirklich nötig ist.
    - Lockfile sauber aktualisieren und in `docs/phase-1/DEPENDENCIES.md` dokumentieren.
  - Done when: `senses/node_modules` und `senses/dist/` sind messbar geschrumpft (Zahlen in `LOG.md`), alle `senses`-Tests inkl. Auth-Fakes und Live-Tests sind grün.

- [x] **T13.3 Migration & AGPL-3.0-Compliance sichern**
  - Do:
    - Alte `~/Jarvis/`-Datenformate (`settings.json`, `memory.json`, `jobs.json`) bleiben ausschließlich für den einmaligen Migrationspfad beim ersten Start lesbar.
    - `LICENSE` (AGPL-3.0), `THIRD_PARTY_NOTICES.md` und die Credits auf der About-Seite bleiben vollständig erhalten.
  - Done when: Migrationstest auf altem `~/Jarvis/`-Fixture ist grün; Lizenz- und Notice-Dateien sind im Release-Bundle enthalten.

## Gate M13
Alle 4 Suites + `./scripts/build.sh dev` grün. Code-Guardian Diff-Review grün.
