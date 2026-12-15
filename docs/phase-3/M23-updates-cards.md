# M23 · Updates-Kategorie & neue Kartentypen

Branch: `feat/m23-updates` · nach M21, vor M22. Vertrag: CONTRACTS §22. Design: `Steve/design/phase-3.html` Screens 11 und 12.

## Befund
- Phase 3 erzeugt viele Ereignisse: Sync, Recovery, Wochen-Review, Abo-Verlängerung, Agent fertig. Landen alle in „Prepared for you“, ist das keine reine Freigabe-Liste mehr. Landen sie nur in der Glocke, gehen sie unter.
- Entscheidung E4: eine eigene Sidebar-Kategorie **Updates**. Mission Control zeigt davon die Top 3.
- Gespeichert wird in der vorhandenen Entität `notification` (§22), nicht in einer neuen Tabelle.

## Tickets

- [ ] **T23.1 Store-Migration `006_updates.sql` (MIGRATION GATE)**
  - Do:
    - `notification` um `area`, `action` und `created_at` erweitern, nur hinzufügend.
    - `store_column`-Einträge anlegen.
    - Bestehende Zeilen behalten `area = NULL`.
  - Done when: pytest — Migration läuft auf einer Kopie mit vorhandenen Benachrichtigungen. Alte Zeilen sind unverändert lesbar, und `store_column` passt zu `PRAGMA table_info`.

- [ ] **T23.2 Brain: `updates.*`-Befehle und Top-3-Sortierung**
  - Do:
    - `updates.list/read/read_all/act` nach §22.
    - `act` legt bei `kind:"card"` die Karte über den vorhandenen Karten-Pfad an und ist idempotent.
    - Reine Funktion `rank_updates(rows)` für Mission Control.
  - Done when: pytest — Filter nach Bereich; `act` ein- und zweimal (genau eine Karte); Sortierung mit gemischten Bereichen und gleichem Zeitpunkt.

- [ ] **T23.3 Erzeuger**
  - Do:
    - `recovery` und `day_synced` im Wearable-Sync (§19).
    - `sync_failed` nach 3 Fehlern in Folge.
    - `week_review` und `month_summary` als Scheduler-Aufgaben.
    - `goal_reached` nach der Wochenrechnung.
    - `run_done` am Lauf-Ende.
    - `renewal` bekommt `area = finance` und eine Folgeaktion.
    - Schwelle für `recovery` → `plan_adjust`: Einstellung `fitness.recovery_threshold`, Standard 50 %.
  - Done when: pytest je Erzeuger mit festen Eingaben. `day_synced` erzeugt keinen Toast (`J.banner` wird nicht aufgerufen).

- [ ] **T23.4 UI: Seite Updates, Sidebar, Mission Control**
  - Do:
    - `ui/pages/updates.js`: Filter (Alle/Fitness/Health/Finance/Agents/System), Karten mit Bereichsfarbe, Folgeaktion, „Gelesen“, „Alle gelesen“. Nach `act` zeigt der Button „Karte vorbereitet“, und der Zähler von Prepared steigt.
    - Sidebar: Eintrag „Updates“ direkt unter „Prepared for you“ mit Zähler der ungelesenen Updates (`ui/core.js` `renderSide`, nicht in `NAV_CATS`, weil er zur Arbeitsliste gehört).
    - Mission Control: Block „Top 3 Updates“.
  - Done when: Playwright — Update mit Folgeaktion anklicken → eine Karte in Prepared, das Update bleibt unverändert. Screenshot `docs/phase-3/shots/updates.png`; `design-beweis`-Probe (Kontrast in Ruhe, Hover und Fokus, Zielgröße ≥ 24 px) ohne Befund.

- [ ] **T23.5 Neue Kartentypen im Renderer**
  - Do: `kindLbl` in `ui/pages/ready.js` um `workout_plan`, `plan_adjust`, `folder_migration`, `subscription_add`, `scope_grant` und `harness_install` ergänzen, dazu ihre Blöcke (Wochenleiste, Umbenennungsliste mit Diff, Rechte-Zeile).
  - Done when: Je Kartentyp ein Render-Test mit Beispiel-Payload. Kein Typ fällt auf das Label „Action“ zurück.
