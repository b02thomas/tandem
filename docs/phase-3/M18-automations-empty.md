# M18 · Automations: Kategorien, Ordner, Modell & Leerzustände

Branch: `feat/m18-automations` · Contracts: §23 · Design: `Steve/design/stage-mode.html#auto` · baut auf M17 auf (`research/`, `sources/`) · MIGRATION GATE für `004_automations_v2.sql`.

**Owner-Entscheidung 15.12.2026:** Automations kommen in Phase 3 vollständig rein: Kategorien, Ordner je Automation, Modell je Automation, Vorschläge mit Ordnerwahl, gruppierte Darstellung für viele Einträge. Am Ende von Phase 3 laufen Automations echt (Zeitplan, Scope, Modell, Run-Log). **Phase 4:** Der Tandem-Agent erzeugt Vorschläge proaktiv und bereitet Karten vor; in Phase 3 kommen Vorschläge weiter aus der nächtlichen Muster-Suche.

## Befund
`ui/pages/automations.js`: Die Karte „Your automations“ hat `style="padding:0"`, und `.card-h` hat `padding:14px 14px 0`. Ohne Einträge fehlt jeder Inhalt unter der Kopfzeile, die Karte ist dadurch nur so hoch wie die Überschrift ohne unteren Abstand und schneidet sie ab (Screenshot vom 15.12.). Der Run-Log zeigt bei 0 Läufen nur den Tabellenkopf.

## Tickets

- [x] **T18.1 Karte „Your automations“ reparieren**
  - Do: Das Padding bleibt an `.auto`-Zeilen, aber die Karte bekommt unten Abstand. Bei `J.auto.list.length === 0` erscheint ein Leerzustand mit Icon, „Noch keine Automation“, einem Satz („Lege eine an oder nimm einen Vorschlag von Tandem an.“) und dem Button `+ Automation` (`data-dlg="automation"`).
  - Done when: Playwright bei leerem Store: Die Überschrift ist voll sichtbar (die Bounding-Box der `h3` liegt innerhalb der Karte, mit mindestens 12 px unterem Abstand), und der Button öffnet den Dialog.

- [x] **T18.2 Run-Log und Vorschläge leer**
  - Do:
    - Run-Log ohne Läufe: Statt der Tabelle steht eine Zeile „Noch keine Läufe – jeder Lauf erscheint hier mit Ergebnis und Dauer.“
    - Vorschläge leer: Der bestehende Text bleibt, aber der Abstand wird an die Karten darunter angeglichen.
  - Done when: Screenshot `docs/phase-3/shots/automations-empty.png`; `design-beweis`-Probe (Kontrast in Ruhe, Hover und Fokus des Buttons, Zielgröße ≥ 24 px) ohne Befund.

- [x] **T18.3 Gleiche Prüfung für alle Seiten**
  - Do: Ein Playwright-Spec rendert jede Seite (`ui/pages/*.js`) mit leerem Store und prüft, dass kein `.card` eine `h3` abschneidet (gleiche Bounding-Box-Regel). Gefundene Stellen werden im selben Meilenstein repariert.
  - Done when: Der Spec ist grün und Teil von `ui npm test`.

- [x] **T18.4 Store-Migration `004_automations_v2.sql` (MIGRATION GATE)** + `005_automation_run_link.sql`
  - Do: nur hinzufügend, STRICT, jede Spalte auch in `store_column`:
    - `automation.project TEXT` (Projekt-ID, NULL = kein Ordner);
    - `automation.category TEXT` (`mail|fitness|health|finance|projects|system`, Standard aus dem Trigger, änderbar);
    - `automation.model TEXT` (`provider:model` oder `code` für Läufe ohne Modell);
    - `automation_suggestion.project TEXT`, `automation_suggestion.category TEXT`;
    - `card.project TEXT` (§22-Ergänzung, für die Projekt-Blasen in Prepared for you).
    - Bestehende Zeilen: `category` aus `tk` ableiten, `project` NULL, `model` = bisheriger Standard. `ap` (Freigabestufe) bleibt.
  - Done when: pytest: Migration auf einer Kopie mit Phase-2-Daten läuft durch, ist idempotent, und alte Automationen behalten `on`, `ap`, `last`.

- [x] **T18.5 Brain: Automations v2 nach §23**
  - Do:
    - `create_automation` (`tools/registry.py:196`) und der Dialog nehmen `project`, `category`, `model` an; `model` wird gegen `models.list` geprüft (`model_unavailable`).
    - Der Ordner ist der Sandbox-Scope: Ein Lauf liest das Projekt und schreibt nur nach `<Projekt>/research/`. `box` wird aus `project` abgeleitet statt frei gewählt; `sources/` bleibt immer `deny`.
    - Der Executor bekommt exakt das gespeicherte Modell. Fällt es weg, schlägt der Lauf sichtbar fehl (Update `sync_failed`-artig, `area: system`), ohne stilles Ersatzmodell.
    - `automation.run_now {id}` und `automation.toggle {id, on}`.
    - `automation_suggestion.accept {id, project?}`: übernimmt den Vorschlag mit dem gewählten Ordner; `dismiss` merkt sich das Muster.
  - Done when: pytest: Lauf mit Projekt schreibt nach `research/`, Schreiben nach `context/` und `sources/` abgelehnt; gespeichertes Modell kommt im Executor an; fehlendes Modell → sichtbarer Fehler; Accept mit anderem Ordner speichert diesen Ordner.

- [x] **T18.6 UI: Automations-Seite wie im Design**
  - Do: `ui/pages/automations.js` nach `stage-mode.html#auto`:
    - Kategorie-Tabs mit Anzahl; Ordner-Filter („Alle Ordner“, „Ohne Ordner“, Projekte); Suche.
    - „Suggested by Tandem“: Karten mit Beleg-Chips, When → then, Select „Runs in folder“, Accept · Dismiss.
    - „Running now“: Gruppen je Kategorie, einklappbar, Kopf „x running · y total“; Zeile mit Icon, Name, Trigger → Aktion, Ordner-Pill, Modell-Pill, Freigabestufe, letzter Lauf, Run, Schalter.
    - Dialog `+ Automation` mit Kategorie, Ordner und Modell.
  - Done when: Playwright mit 60 Automationen in 6 Kategorien: Filter, Suche und Einklappen funktionieren; Accept mit Ordner „Verein“ zeigt die Zeile mit Ordner-Pill „Verein“; Screenshot `docs/phase-3/shots/automations.png`; `design-beweis`-Probe ohne Befund.
