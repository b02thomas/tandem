# M37 · Frontend-Performance, Prepared Queue, Inbox & SQLite-Indizes

**Priorität:** P1 · Schritt 3 in Phase 8  
**Bezug:** Entscheidungsfrage #6 & Frontend-Audit der realen Dateien (`ready.js`, `inbox.js`, `fitness.js`, `store.py`)

## Befund aus dem realen Code
- `ui/pages/ready.js` besitzt **bereits** Quell-Filter (`R.filter` / Bubbles), `Clean X newsletters` (`cards.dismiss_low_priority`) und `Auto-Karten aufräumen` (`cards.dismiss_mail_cards`) sowie eine Einzelkarten-Deck-Ansicht (`R.i`).
- **Echte Engpässe:**
  1. `J.cards` wird pro Render ~10× komplett neu gemappt und gefiltert (`read('card').map(...).filter(...)`).
  2. Es fehlt ein **`kind`-Filter** (z. B. *Alle · Mail · Workout · Projekt · Agent*) und eine **Deck-Position / Jump-Liste** bei 50+ offenen Karten.
  3. `inbox.js` und `ready.js` rendern bei Updates über `innerHTML` den gesamten Stage-Bereich neu.
  4. `store.py` liest bei `workout` und `card` oft die gesamte Tabelle (`store.read({"entity": ...})`) ohne Indizes auf `date`, `status` oder `kind`.

## Aufgaben
- [ ] **T37.1 `ui/pages/ready.js` optimieren**
  - Pro Render genau 1 Snapshot der offenen/gesnoozten Karten bilden statt 10× `J.cards.filter(...)`.
  - Sekundären Filter nach `kind` (`all`, `email`, `workout_plan`, `project_onboard`, `file`) ergänzen.
  - Kompakte Deck-Pagination (`1–50`, Sprung vor/zurück, Liste optional aufklappbar) einbauen.
- [ ] **T37.2 `ui/pages/inbox.js` optimieren**
  - Pagination (20 Threads pro Seite) + klare Filter-Chips (`Unread`, `Gmail`, `Outlook`, `Ohne Projekt`).
- [ ] **T37.3 `ui/pages/fitness.js` Feinschliff**
  - Sidebar-Badge klarer (`0/4 done`), Rest-Days außerhalb der Workout-Zählung halten.
  - Doppelte/alte Karten per neuem Cleanup-Button in *Templates & goals* ansteuerbar machen.
- [ ] **T37.4 SQLite-Indizes & gefilterte Store-Queries**
  - Migration `009_indexes.sql`: Indizes auf `workout(date)`, `workout(sport, date)`, `card(status, kind)`, `thread(unread, src)`.
  - `store.read(...)` bei Filter-Kriterien gezielt via `WHERE` abfragen statt alles in Python zu filtern.

## Akzeptanzkriterien
- *Prepared for you* mit 100 offenen Karten und *Inbox* mit 200 Threads rendern ohne wahrnehmbare Verzögerung.
- Filter-Wechsel in `ready.js` verliert keine Entwurfs-Änderungen (`edits`).
- Migration `009_indexes.sql` läuft sauber auf frischen und bestehenden Datenbanken.
