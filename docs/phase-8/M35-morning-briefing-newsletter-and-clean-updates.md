# M35 · Detailliertes Morning Briefing (Catch-up), Newsletter-Jobs & aufgeräumte Updates

**Ziel:** Automations laufen wirklich verlässlich (auch wenn der Mac später startet), das **Morning Briefing** ist frei konfigurierbar und landet detailliert mit echtem Kontext im **Tandem Chat**, du kannst dir eigene **Newsletter-Jobs mit Quellen** bauen, und **Updates** bleibt dank klarem Routing, Aufräumen-Button und 2–3-Tage-Auto-Ablauf jederzeit übersichtlich.

> **Interaktiver Prototyp:** [m35-briefing-newsletter-updates-preview.html](m35-briefing-newsletter-updates-preview.html)

---

## Tickets

### [ ] T35.1 · Catch-up-Scheduler bei späterem Mac-Start & echtes Run-Log
- **Dateien:** `brain/src/tandem_brain/automations.py`, `brain/src/tandem_brain/scheduler/__init__.py`, `brain/src/tandem_brain/main.py`
- **Ursache (Live-Befund vom 21.12.2026):** `next_due()` in `automations.py:83` prüft nur `due > now`. Ist der Mac um `07:30` aus und startet erst um `11:00`, wird der Lauf für heute komplett übersprungen und erst auf morgen `07:30` gelegt.
- **Aufgabe:**
  - Persistentes `lastRunDate` (`YYYY-MM-DD`) + `catchUp` (`bool`, Default `true`) + `catchUpUntil` (Default `15:00` bzw. Tagesende) pro zeitgesteuerter Automation speichern.
  - Beim App-Start und nach macOS-Wake-from-Sleep prüft `Automations.arm_all()`: Liegt die geplante Uhrzeit heute in der Vergangenheit, wurde heute noch nicht gelaufen und `catchUp` ist aktiv → sofort ausführen (markiert als *„Nachgeholt · geplant 07:30“*).
  - Jede Starter-Automation (`Morning Brief`, `Inbox Triage`, `Nightly Dreaming`, `Weekly Fitness Review`) wird beim Start real in den Scheduler eingehängt und schreibt saubere Einträge ins `automation_run`-Log (Dauer, Status, Link zum Ergebnis).
- **Akzeptanzkriterien:**
  - Test mit simulierter Uhr (`now = 11:30`, `schedule = Daily 07:30`, `lastRunDate = gestern`) löst sofort genau 1 Nachhol-Lauf aus und verhindert einen zweiten Lauf am selben Tag.

### [ ] T35.2 · Konfigurierbares, detailliertes Morning Briefing mit Kontext (Ausgabe im Tandem Chat)
- **Dateien:** `brain/src/tandem_brain/automations.py`, `brain/src/tandem_brain/briefing.py` (neu), `ui/pages/automations.js`, `ui/pages/chat.js`
- **Aufgabe:**
  - **Konfigurator in Automations (Klick auf Zahnrad / „Konfigurieren“ bei Morning Brief):**
    - Uhrzeit (z. B. `07:30`), Wochentage (`Täglich` / `Mo–Fr` / individuell), **Nachholen bei späterem Mac-Start** (`an/aus`),
    - Detailtiefe (`Kompakt` vs. `Detailliert mit Kontext`),
    - Kontext-Bausteine per Checkbox: Kalender heute + Vorbereitungs-Hinweise, Prioritäts-Mails mit Entwurfs-Status, Offene Prepared-Karten, Aktive Projekte & letzte Änderungen, Offene Schleifen (`open_loops`), Fitness/Schlaf/Recovery,
    - Optional: **Automatisch vorlesen** (Gemini TTS Stimme) & **Ausgabeort** (Standard: **Tandem Chat** + dezenter Hinweis in Updates).
  - **Ausgabe im Tandem Chat (`Tandem MAIN`):**
    - Reichhaltige, gut strukturierte Morning-Briefing-Karte mit echten verknüpften Kontext-Blöcken (Termine mit Teilnehmer/Projekt-Kontext, Mails mit 1-Klick-Sprung in Inbox/Prepared, Projekt-Status, Fokus-Empfehlung für den Tag, `Briefing anhören` in Gemini-Stimme, `Im Chat vertiefen`).
- **Akzeptanzkriterien:**
  - Uhrzeit & Bausteine lassen sich in `Automations` bearbeiten und persistent speichern; `▷ Run` oder Catch-up postet ein echtes, kontextreiches Morning Briefing direkt in `Tandem MAIN`.

### [ ] T35.3 · Automations-Vorschläge (Use-Case-Templates) & Newsletter-Builder mit Quellen
- **Dateien:** `brain/src/tandem_brain/automations.py`, `brain/src/tandem_brain/newsletter.py` (neu), `ui/pages/automations.js`, `ui/pages/updates.js`
- **Aufgabe:**
  - **Neue Vorschläge unter „Suggested by Tandem“ in Automations** (1-Klick zum Anpassen & Aktivieren):
    1. **Eigener Newsletter mit Quellen** (frei konfigurierbare Quellen: URLs, RSS-Feeds, Blogs, GitHub-Releases, Suchbegriffe + Zeitplan),
    2. **Pre-Meeting-Dossier** (15 Min. vor Terminen Kontext aus Mails + Projekten zusammenfassen),
    3. **Beleg- & PDF-Autopilot (`~/Downloads`)** (neue PDFs erkennen, umbenennen, Ablage-Card vorbereiten),
    4. **Weekly Review & Wochenplan** (sonntags offene Schleifen, Projekte & kommende Woche auswerten),
    5. **Async Deep-Research-Digest** (wöchentliche Markt-/Themenrecherche in `<Projekt>/research/`).
  - **Newsletter-Job-Engine (`newsletter.py`):**
    - Liest konfigurierte Quellen (RSS/Atom, Web-URLs via SSRF-sicherem Fetch, optionale Suchanfragen), filtert Dubletten, fasst die wichtigsten Punkte strukturiert mit **anklickbaren Quellen-Links** zusammen und speichert die Ausgabe optional auch im gewählten Projektordner.
    - Ergebnis erscheint als eigene, sauber lesbare **Newsletter-Ausgabe in `Updates`** (Kategorie `Newsletter` / `Automations`, aufklappbar oder im Reader lesbar, mit `Im Chat vertiefen` & `In Projekt speichern`).
- **Akzeptanzkriterien:**
  - Ein angelegter Newsletter-Job mit mind. 2 Quellen läuft per Zeitplan oder `▷ Run`, sammelt echte Inhalte mit Quellenlinks und legt eine saubere Ausgabe in `Updates` ab.

### [ ] T35.4 · Aufgeräumte `Updates`: Automations-Routing, Spam-Filter, Aufräumen & 2–3-Tage-Auto-Ablauf
- **Dateien:** `brain/src/tandem_brain/updates.py`, `brain/src/tandem_brain/scheduler/__init__.py`, `ui/pages/updates.js`, `ui/updates-contract.js`
- **Aufgabe:**
  - **Klares Signal-vs-Noise-Routing:**
    - **Rein in `Updates`:** Automatisch gelaufene **Hintergrund-Automationen & Jobs** (Newsletter-Ausgaben, Beleg-Autopilot, Pre-Meeting-Dossier, Inbox-Triage-Report, Weekly Review, kritische System-Warnungen, explizit abgeschlossene Hintergrund-Subagenten).
    - **NICHT in `Updates`:** Normale direkte Chat-Antworten, Zwischenschritte oder kleine Einzel-Tool-Handlungen des Agenten!
  - **Aufräumen & Auto-Bereinigung (TTL 2–3 Tage):**
    - Neue Einstellung **`Updates automatisch entfernen nach`** (`2 Tage` / `3 Tage` [Standard] / `7 Tage` — gepinnte/ungelesene Kritische optional ausnehmbar).
    - Automatischer Prune-Lauf beim Start und täglich im Scheduler löscht/archiviert abgelaufene Updates sauber.
    - **UI-Controls in `Updates`:**
      - Button **`Aufräumen`** (entfernt gelesene oder ältere Updates sofort mit 1 Klick),
      - Einzelnes `×` / **Entfernen** pro Update-Karte,
      - Kompakter TTL-Selector (`2 Tage | 3 Tage`) direkt im Header von `Updates`.
- **Akzeptanzkriterien:**
  - Normale Chat-Nachrichten erzeugen **0** neue Einträge in `Updates`.
  - Ein gelaufener Newsletter- oder Automations-Job erscheint sofort in `Updates`.
  - Updates älter als die eingestellte Frist (z. B. > 3 Tage) verschwinden automatisch; `Aufräumen` leert gelesene Einträge sofort.

---

## Verifikation
- Interaktive Abnahme über [m35-briefing-newsletter-updates-preview.html](m35-briefing-newsletter-updates-preview.html) vor Code-Start.
- `pytest tests/test_phase8_m35.py` (Catch-up-Uhrzeit, Morning-Briefing-Kontext, Newsletter-Quellen-Job, Updates-TTL & Spam-Filter).
- Live Computer-Use-Check in `Tandem.app`: Morning Brief konfigurieren + testen, Newsletter-Job anlegen + Ausgabe in `Updates` prüfen, `Aufräumen` & TTL verifizieren.
