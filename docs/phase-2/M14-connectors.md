# M14 · Datenquellen integrieren (Composio BYOK Multi-Account)

Branch: `feat/m14-connectors` · Contracts: §14 · Architektur: `docs/tandem-agent-architecture-v2.html` §5.

## Grundprinzipien
- **BYOK (Bring Your Own Key):** Jeder Nutzer hinterlegt seinen eigenen Composio-API-Key im macOS Keychain (`Settings → Connected Apps`). Keine fest einprogrammierten Entwickler-Keys.
- **Multi-Account:** Pro App beliebig viele Konten (`allow_multiple: true`), getrennte `connected_account_id` (`ca_...`), getrennte Watermarks, Label im Unified Inbox.
- **Approval-Card-Pflicht:** Keine Schreib-, Sende-, Einlade- oder Teil-Aktion ohne freigegebene Approval-Card + One-Time-Grant-Token.

## Tickets

- [ ] **T14.1 Composio BYOK-Setup & Multi-Account-OAuth-Flow (`senses` + `brain` + `ui`)**
  - Do:
    - `senses/composio.mjs`: Implementiere `POST /composio/link` (`allow_multiple: true`), `GET /composio/link/:id`, `GET /composio/accounts`, `DELETE /composio/accounts/:id` sowie die One-Time-`grant`-Prüfung für Write/Send-Slugs.
    - `ui/pages/apps.js`: Entferne die Desktop-Sperre (`unavailable`), zeige ein klares BYOK-Setup-Feld für den Composio-API-Key (zeigt nur `last4`), echten OAuth-Connect-Flow („Connect app“ & „Add account“), Account-Toggles und Disconnect.
    - `redirect_url` läuft zwingend durch `senses/safety.mjs` vor dem Öffnen im Browser.
  - Done when: `senses`-Tests prüfen Allowlist, `grant`-Einmalverwendung und URL-Check; Playwright-Test verifiziert BYOK-Key-Eingabe + Multi-Account-Anzeige; kein Secret in Logs/Responses.

- [ ] **T14.2 Prio 1a · Outlook (Multi-Account: Lesen, Sync & Senden nach Approval)**
  - Do:
    - Pinne die Outlook-Slugs in `senses/composio-slugs.json` (Listen/Sync, volle Nachricht, Entwurf/Senden).
    - Implementiere `Outlook`-Connector in `brain/src/tandem_brain/connectors/` mit inkrementellem Sync pro `connectedAccountId` (inkl. Body/Thread-Kontext, nicht nur Snippet).
    - `send(card)` prüft `card.approved === True` und fordert ein einmaliges `grant`-Token an.
    - Scheduler-Polling-Trigger (konfigurierbares Intervall, mind. 5 Min.) für automatischen Inbox-Sync.
  - Done when: pytest auf `FakeComposioClient` prüft 2 parallele Outlook-Accounts, idempotenten Sync, Ablehnung ohne Approval-Card und erfolgreiche Zustellung mit Approval-Card. Live-Connect + Sync in `LOG.md` (oder `BLOCKED` falls Key fehlt).

- [ ] **T14.3 Prio 1b · Gmail (Multi-Account: Voller Sync & Senden nach Approval)**
  - Do:
    - Erweitere `composio.py` + `composio-slugs.json` über `GMAIL_FETCH_EMAILS` hinaus um vollständige Thread-/Body-Abrufe und `send(card)` nach Approval-Card + One-Time-Grant.
    - Mehrere Gmail-Konten parallel synchronisieren, sauber im Unified Inbox nach Account-Label gruppierbar.
  - Done when: pytest prüft 2 Gmail-Konten, Thread-Body, idempotenten Sync und Send-Guard; Live-Check in `LOG.md`.

- [ ] **T14.4 Prio 2 · Google Calendar, Outlook Calendar, Google Drive & OneDrive**
  - Do:
    - Kalender-Connectoren (Lesen + Hop-Links; Erstellen/Ändern mit Gästen erzeugt Approval-Card).
    - Drive/OneDrive-Connectoren (`drive.search`, `drive.read` als Agent-Kontext; Schreiben/Teilen erzeugt Approval-Card).
    - Aktualisiere `PRIVACY.md` und die Safety-Hinweise auf der Apps-Seite transparent.
  - Done when: pytest auf Fixtures für Calendar & Drive (Lesen stabil, Schreiben ohne Approval wirft `not_approved`); Live-Check in `LOG.md`.

- [ ] **T14.5 Prio 3 · Apple Calendar (EventKit) & lokale Dateien**
  - Do:
    - Binde den vorhandenen Swift-Helper (`tandem-hands` / EventKit) für lokalen Apple-Kalender an und stelle lokalen Datei-Index/Suche im Second-Brain-Scope für den Agenten bereit (`_raw/` strikt read-only).
  - Done when: Kalender-Seite zeigt lokale EventKit-Termine; Agent findet Dateien aus dem freigegebenen Projektordner ohne Cloud-Zugriff.

## Gate M14
Alle 4 Suites + `./scripts/build.sh dev` grün. Code-Guardian Diff-Review (Schwerpunkt: Approval-Bypass, Secrets Hygiene, Allowlist-Slugs) ohne offene Findings.
