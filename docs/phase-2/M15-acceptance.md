# M15 · Produktabnahme & Finale DMG

Branch: `feat/m15-acceptance` · **Letzter Meilenstein von Phase 2 (nach M16).**

## Tickets

- [x] **T15.1 Frische Installation (Clean macOS User) prüfen**
  - Do:
    - Erzeuge Release-DMG (`./scripts/build.sh` mit stabiler Signierung aus M13b).
    - Installiere aus der DMG auf einem frischen macOS-Benutzeraccount (ohne vorinstalliertes Python/uv/Node).
    - Durchlaufe das komplette Onboarding: Benutzername/Initialen, Second Brain, Claude/ChatGPT/Gemini-Anmeldung, Mikrofon- & Berechtigungs-Test, LED-Globus-Personalisierung.
  - Done when: Nirgends erscheint „Alex“ oder Jarvis-Optik; genau ein LED-Globus; alle Hotkeys stimmen mit den Einstellungen überein; Nachweis + Timing in `docs/phase-2/LOG.md`.

- [x] **T15.2 Bestehende Installation (Migration ohne Reset) prüfen**
  - Do:
    - Starte die neue App auf einer Kopie der bestehenden persönlichen `~/Tandem/`-Daten und bestehender Keychain-Einträge.
  - Done when: Bestehende Einstellungen, Anmeldungen, Projekte und Chat-Verläufe bleiben vollständig erhalten; Name/Initialen kommen aus `owner.md`.

- [x] **T15.3 Visuelle Parität & Native Screenshots**
  - Do:
    - Vergleiche native Screenshots (Dock-Icon, Menüleiste, LED-Globus, Sprechblase, Onboarding, alle 12 Workspace-Seiten im Dark- & Light-Mode) gegen die Prototypen.
  - Done when: Screenshots liegen in `docs/phase-2/shots/`; keine offenen visuellen Abweichungen.

- [x] **T15.4 End-to-End-Benutzerwege & Evals ohne simulierte Erfolgsmeldungen**
  - Do:
    - Prüfe alle Kernwege live:
      1. Voice per LED-Globus (Gemini Live **und** Claude/ChatGPT-Pfad) → erscheint im Workspace-Chat.
      2. Konfigurierbare Modell-Rollen (Main Chat vs. kleines Heartbeat-/Dreaming-Modell).
      3. Composio BYOK Multi-Account (Outlook & Gmail Sync + Antwort erst nach Approval-Card).
      4. Workflow (`inbox-triage` / `daily-brief`), Edit-Diff → `Memory/style/`, `tandem context` CLI.
      5. Real-Model-Evals aus M16 (`T16.8`).
  - Done when: Alle 6 „Phase 2 ist abgeschlossen, wenn“-Kriterien in `docs/phase-2/README.md` sind mit Nachweis in `LOG.md` abgehakt (oder fehlende externe Accounts explizit als `BLOCKED` vermerkt).

- [x] **T15.5 Finale DMG & GitHub Draft Release**
  - Do:
    - Finale Messung: Workspace < 2 GB, `Tandem.app` < 220 MB, DMG-SHA-256, `hdiutil verify`, `codesign --verify --deep --strict`.
    - Optionales Tagging / Draft-Release über den GitHub-Workflow (M13b).
  - Done when: Finale DMG geprüft, signiert und in `docs/phase-2/LOG.md` protokolliert.

## Gate M15 = Phase 2 abgeschlossen
Alle 4 Suites + Evals + Code-Guardian Abschluss-Review grün. Alle Kriterien in `docs/phase-2/README.md` erfüllt.
