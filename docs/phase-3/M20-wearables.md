# M20 · Wearables: Garmin, WHOOP, Strava mit geplantem Abgleich

Branch: `feat/m20-wearables` · Contracts: §19 · Entscheidungen: E1, E3, A4.

## Grundprinzipien
- **Nur lesen.** Tandem schreibt nie zu Garmin, WHOOP oder Strava. Es werden keine Schreib-Slugs freigegeben.
- **Gleiches Muster wie M14:** Ein Connector pro Quelle mit `sync(account)` und Watermark in `brain/src/tandem_brain/connectors/` (Vorbild `Outlook`/`Gmail` in `composio.py`). Composio-Aufrufe laufen über Senses (`SensesComposioClient.execute`), der Composio-Key bleibt im Keychain.
- **Garmin direkt ist inoffiziell.** Die UI sagt das vor dem Login in einem Satz. Bricht der Login nach einer Garmin-Änderung, erscheint eine Karte statt eines stillen Fehlers.
- **Keine Passwörter speichern.** Nur Tokens im Keychain (`POST /keys/set`).

## Bausteine aus Open Source
| Was | Wofür | Lizenz / Status |
|---|---|---|
| `python-garminconnect` (cyberjunky) | Garmin-Daten (Schlaf, HRV, Ruhepuls, Schritte, Training Readiness, Aktivitäten) | MIT, inoffiziell; Auth-Abhängigkeit (`garth` eingestellt → `garth-ng`) im Dependency-Gate prüfen |
| Composio-Toolkit `whoop` | WHOOP Cycles, Recovery, Sleep, Workouts | über den BYOK-Key aus M14 |
| Composio-Toolkit `strava` | Aktivitäten (Garmin-Weg b) | über den BYOK-Key |
| Open Wearables (the-momentum) | **nur Referenz** für Feldnamen und Einheiten | MIT; als Server zu schwer für die Desktop-App, keine Abhängigkeit |

## Tickets

- [x] **T20.1 Store-Migration `006_wearables.sql` (MIGRATION GATE)** *(16.12.: von 005 auf 006 umbenannt, M18 braucht 005)*
  - Do: Migration nach §19 in `brain/src/tandem_brain/store/migrations/`, mit Einträgen in `store_column` für alle neuen Tabellen und Spalten. `workout.date` für bestehende Zeilen aus `day` und der laufenden Woche ableiten (einmaliger, begrenzter Backfill, Zeilenzahl im Gate nennen). Fake-Daten in `ui/adapters/fake-data.js` und `store/seed.py` ergänzen.
  - Done when: Schema-Vollbild-Block mit `VERDICT: APPROVED`; pytest prüft:
    - frische Migration;
    - Migration über einen Phase-2-Store mit Workouts;
    - eindeutige Indizes greifen (zweiter Insert gleicher `source,date` → Upsert, nicht Duplikat).

- [ ] **T20.2 WHOOP über Composio**
  - *Stand 16.12.2026:* `whoop` erlaubt, `WhoopConnector` mit Tests fertig; Lese-Slugs **BLOCKED: kein Composio-Key/WHOOP-Toolkit nicht im Composio-Index** — nicht gepinnt, Senses lehnt sie ab (§19).
  - Do:
    - **Zuerst** `whoop` in `ALLOWED_TOOLKITS` (`senses/composio.mjs:10`) aufnehmen; sonst antwortet Senses `400 bad_toolkit`.
    - Lese-Slugs ermitteln (`GET /composio/tools?toolkit=whoop` mit Test-Key) und in `senses/composio-slugs.json` pinnen; §19 nachtragen.
    - `WhoopConnector.sync(account)`:
      - Recovery → `readiness`, HRV → `hrv_ms`, Ruhepuls → `rhr_bpm`;
      - Sleep → Phasen in Minuten sowie `bed_at`/`wake_at`;
      - Cycle Strain → `strain`;
      - Workouts → `workout` mit `source: "whoop"` und `external_id`.
    - Recovery existiert erst nach Schlafende: Ein fehlender Wert ist kein Fehler.
  - Done when: pytest mit `FakeComposioClient`: zwei WHOOP-Konten, idempotenter Abgleich, Watermark schreitet fort, fehlende Recovery am Morgen → kein Fehler, kein Datensatz mit 0-Werten.

- [x] **T20.3 Strava über Composio (Garmin-Weg b)**
  - Do: `strava` in `ALLOWED_TOOLKITS` (`senses/composio.mjs:10`) aufnehmen, Slugs pinnen; `StravaConnector.sync` → `workout` (Sportart-Mapping auf `SPORTS` aus `ui/pages/fitness.js`, Distanz, Dauer, Puls). Dedupe nach §19 gegen `garmin`.
  - Done when: pytest: Aktivität aus Strava und dieselbe aus Garmin → ein Workout; Strava allein → angelegt.

- [x] **T20.4 Garmin direkt (Garmin-Weg a, DEPENDENCY GATE)**
  - Do:
    - Supply-Chain-Block für `garminconnect` und seine Auth-Abhängigkeit (D1–D5, `uv add`, `brain/uv.lock` im selben Commit; Größe im Bundle gegen das M13b-Budget prüfen).
    - `GarminConnector`:
      - `login(email, password, mfa?)` → Tokens über Senses in den Keychain;
      - `sync()` liest Schlaf, HRV-Status, Ruhepuls, Schritte, Training Readiness/Body Battery und Aktivitäten der letzten N Tage (Watermark).
    - Der Login läuft in einem Thread, damit die Event-Loop frei bleibt.
    - Rate-Limit: höchstens ein Abgleich je 30 Minuten (§19).
  - Done when: pytest mit Fake-Garmin-Client:
    - MFA-Pfad;
    - Token abgelaufen → nach 3 Fehlern Karte „Garmin neu verbinden“;
    - Abgleich idempotent.

    senses-Test: `/keys/set garmin_tokens` antwortet nur `last4`. `rg` über die Logs eines Testlaufs findet weder Passwort noch Token. Supply-Chain `VERDICT: APPROVED`.

- [x] **T20.5 Abgleich nach Plan**
  - Do:
    - Brain-Befehle `wearables.*` (§19), Registrierung über ein `wearables_commands(...)` in `main.py:271-280` (wie `connector_commands`).
    - **Scheduler erweitern** (`scheduler/__init__.py`): `every(rule, route, payload=None)` gibt `payload` an die Route; neu ist `cancel(task_id)`. Heute nimmt `every()` kein `payload`, und unbekannte Routennamen laufen still ins Leere (`_call_route`, Z. 224).
    - Eine Route `wearables.sync` bekommt `{ "id": <source-id> }`. Beim Brain-Start und nach `connect` läuft je aktiver Quelle ein Task (ID im Speicher). `wearables.set` und `disconnect` entfernen ihn per `cancel` und legen ihn gegebenenfalls neu an.
    - Fehler → `wearable_source.error` und ein vollständiger Eintrag in `automation_run` (`t`, `n`, `st`, `d`, `x`, alle Pflicht).
    - Die Automations-Seite zeigt die Abgleiche im Run-Log.
  - Done when: pytest mit gefakter Uhr (`scheduler` hat `now`/`call_later`): drei Quellen mit Intervallen 15/60/30 laufen zu den richtigen Zeiten und jeweils mit ihrer `id`; Intervall ändern → alter Task weg, neuer im neuen Takt; `disconnect` → kein weiterer Lauf; `interval_min < 15` → `bad_args`; Garmin `< 30` → `bad_args`.

- [x] **T20.6 Settings → Connected Apps → Health**
  - Do: `ui/pages/apps.js`, Kategorie Health (`ui/core.js` APPS hat `garmin`, `strava`, `oura`, `health`; `whoop` ergänzen):
    - **Garmin:** Auswahl „Direkt (alle Daten, inoffiziell)“ → Login-Dialog (E-Mail, Passwort, MFA-Code bei Bedarf) oder „Über Strava (nur Workouts)“ → Strava-Connect.
    - **WHOOP, Strava:** Composio-Connect. Ohne Composio-Key erscheint der Hinweis mit Link zu dessen Feld.
    - Jede verbundene Quelle zeigt Status, letzten Abgleich, Intervall (Select 15/30/60/180 min, Garmin ab 30), „Sync now“ und „Trennen“.
  - Done when: Playwright (Fake-Adapter): Garmin direkt verbinden (mit MFA) → Kachel „verbunden“; WHOOP ohne Composio-Key → Hinweis; Intervall ändern → `wearables.set`.

- [x] **T20.7 Health & Fitness zeigen echte Daten**
  - Do:
    - `ui/pages/health.js`: KPIs, 7-Nächte-Schlaf, Phasen, Schlafkonsistenz und Readiness aus `health_daily` (Vorrang `garmin > whoop > import > manual`).
    - Alle festen Werte entfernen (`'7h 42m'`, `'68 ms'`, `'51 bpm'`, `'84%'`, `last night 23:18 – 07:18`, `sub` mit „synced 14:02“).
    - Quelle und letzter Abgleich in `sub` und Kontextspalte.
    - `ui/pages/fitness.js`:
      - Wochenkopf aus dem echten Datum (KW, Datumsbereich) statt `Week 50 · 7–13 Dec`, `Today · Wed 9 Dec`, `W51`, `2026-w50.md`;
      - Readiness in der Kontextspalte aus `health_daily`;
      - importierte Workouts mit Quell-Icon.
  - Done when: `rg -n "7h 42m|68 ms|51 bpm|84%|Week 50|Wed 9 Dec|W51|2026-w50" ui/pages` → 0 Treffer; Playwright mit Fake-`health_daily` zeigt die Werte; ohne Daten erscheint der Einstieg aus M21.

- [ ] **T20.8 Live-Prüfung**
  - *Stand 16.12.2026:* `BLOCKED: Garmin direkt – kein Testkonto`, `BLOCKED: Garmin über Strava – kein Testkonto`, `BLOCKED: WHOOP – kein Testkonto`.
  - Do: Garmin direkt, Garmin über Strava und WHOOP je mit einem echten Konto verbinden, eine Stunde laufen lassen.
  - Done when: `LOG.md` mit Zahl der abgeglichenen Tage und Workouts je Quelle; fehlt ein Konto: `BLOCKED: <Quelle> – kein Testkonto`.
