# Tandem · Phase 3 Implementierungsplan: Erste Schritte, Wearables, Ordner & Agents

Phase 3 macht die leeren Bereiche (Fitness, Health & Sleep, Finance & Admin) beim ersten Öffnen nutzbar und verbindet Garmin, WHOOP und Strava mit einem geplanten Abgleich. Die Ordner im Second Brain verlieren ihren Unterstrich. Ein Agent lässt sich mit Harness, Modell und Ordner-Scope anlegen, und das Layout der Automations-Seite wird repariert.

## Quellen der Wahrheit

| Was | Wo | Wofür |
|---|---|---|
| Phase-1-Contracts (Basis) | `docs/phase-1/CONTRACTS.md` | alle Meilensteine |
| Phase-2-Contracts (§10–§16) | `docs/phase-2/CONTRACTS.md` | M19, M20 (§16 = Remote-Vorbereitung, jetzt Phase 4) |
| Phase-3-Contracts (§17–§22, Zählung schließt an Phase 2 an) | `docs/phase-3/CONTRACTS.md` | alle Meilensteine |
| Prototyp & Design | `design/` (Steve-Repo) und `ui/` | M18, M19, M21 |
| Store-Schema | `brain/src/tandem_brain/store/migrations/001_init.sql` | M20, M21 |

## Verbindliche Entscheidungen (Phase 3)

| # | Entscheidung | Quelle |
|---|---|---|
| E1 | **Garmin: zwei Wege, der Nutzer wählt.** (a) **Direkt** über `python-garminconnect`: alle Daten (Schlaf, HRV, Ruhepuls, Schritte, Workouts), inoffiziell. (b) **Über Strava** (Composio): nur Workouts, offiziell. Der Datei-Import (FIT/GPX/CSV, Dialog `himport`) bleibt als dritter Weg. | Owner, 15.12.2026 |
| E2 | **Ordner ohne Unterstrich, auf der Platte umbenannt:** `_context/ → context/`, `_research/ → research/`, `_raw/ → sources/` (bleibt schreibgeschützt), `~/Tandem/_config/ → ~/Tandem/config/`, `Agents/_templates/ → Agents/templates/`. Die Migration läuft nur nach einer Freigabe-Karte. | Owner, 15.12.2026 |
| E3 | **WHOOP über Composio** mit dem BYOK-Key aus M14. | Owner-Auftrag |
| E4 | **Infos bekommen eine eigene Sidebar-Kategorie „Updates“.** Mission Control zeigt die Top 3. „Prepared for you“ bleibt eine reine Freigabe-Liste. Die Folgeaktion eines Updates legt immer eine Freigabe-Karte an (§22). | Owner, 15.12.2026 |
| A1 | **Trainingsplan:** Wochenziele, kcal und Makros rechnet der Code. Den Wochenplan schlägt der Fitness Coach mit dem Skill `workout-plan` als Prepared-Karte vor. Nach „Annehmen“ wird er Vorlage, geplante Workouts und eine Kalender-Freigabekarte. | Annahme, mit der Planfreigabe vom 15.12. bestätigt |
| A2 | **Agent-Standardzugriff:** liest das ganze Projekt, schreibt nur nach `research/`, kein Netz, kein Terminal. Alles nach außen läuft über eine Freigabe-Karte. Pro Agent in `AGENT.md` erweiterbar. | wie A1 |
| A3 | Remote-Zugriff (Tailscale/Web/iPhone, in Phase 2 als „Phase 3“ vorgemerkt) wird **Phase 4**. | wie A1 |
| A4 | Wearable-Abgleich standardmäßig **stündlich**, dazu beim App-Start und per „Sync now“. Das Intervall ist in Settings einstellbar, mindestens 15 Minuten, für Garmin direkt mindestens 30 Minuten. | wie A1 |

**Warum es `sources/` (früher `_raw/`) gibt:** Dort liegen Originale, also Rechnungs-PDFs, Protokolle und Exporte. Agents lesen und zitieren sie, ändern sie aber nie. Ohne diesen geschützten Ort könnte ein Agent beim Zusammenfassen einen Beleg überschreiben. Der Beweis wäre dann weg.

## Arbeitsweise & Code-Guardian-Disziplin

Wie in Phase 2:
- Ein Branch pro Meilenstein (`feat/m<N>-<slug>`), atomare Commits, Dateien einzeln stagen (nie `git add .`/`-A`).
- Kein `--no-verify`, keine Secrets in Dateien oder Logs.

**Pflicht-Gate vor jedem Merge in `main`:**
1. Alle 4 Suites und der Dev-Build sind grün:
   ```sh
   (cd senses && npm test)
   (cd brain && uv run --frozen pytest -q -W error::RuntimeWarning)
   (cd ui && npm test)
   (cd desktop && cargo test)
   ./scripts/build.sh dev
   ```
2. Code-Guardian-Diff-Review auf `main..HEAD` (kalt, mit Probes für bestätigte Befunde). Befunde werden behoben und in `LOG.md` festgehalten.
3. Sondergates:
   - **M20:** MIGRATION GATE für `006_wearables.sql` und DEPENDENCY GATE für `garminconnect`.
   - **M23:** MIGRATION GATE für `007_updates.sql`.
   - **M18:** MIGRATION GATE für `004_automations_v2.sql` und `005_automation_run_link.sql`.
   - **M17:** Die Umbenennung von Nutzerdaten läuft nur über eine Freigabe-Karte.
4. Ein Ticket wird erst abgehakt, wenn sein **Done when** beobachtbar erfüllt ist. Fehlt eine externe Voraussetzung (Garmin-/WHOOP-Konto, Composio-Key), wird `BLOCKED: <Grund>` in `LOG.md` eingetragen.

## Meilensteine (in Ausführungsreihenfolge)

| # | Datei | Ergebnis |
|---|---|---|
| M17 | [M17-folders.md](M17-folders.md) | Ordner ohne Unterstrich, Migration per Freigabe-Karte, Schreibschutz für `sources/` und alte `_raw/` |
| M18 | [M18-automations-empty.md](M18-automations-empty.md) | Automations v2: Kategorien, Ordner und Modell je Automation, Vorschläge mit Ordnerwahl, gruppierte Liste, Leerzustände |
| M19 | [M19-agent-spawn.md](M19-agent-spawn.md) | Agent mit Harness, Modell und Projekt-Scope anlegen; erscheint unter Tandem; Grok-Chat mit Scope-Chips (Design zuerst) |
| M20 | [M20-wearables.md](M20-wearables.md) | Garmin (direkt oder über Strava), WHOOP und Strava mit geplantem Abgleich; Health und Fitness zeigen echte Daten |
| M21 | [M21-first-run.md](M21-first-run.md) | Einrichtung für Fitness (Ziele, Plan, Uhr), Einstieg für Health und Finance |
| M23 | [M23-updates-cards.md](M23-updates-cards.md) | Updates-Kategorie (auf `notification`), Top 3 in Mission Control, neue Kartentypen im Renderer |
| M22 | [M22-acceptance.md](M22-acceptance.md) | Abnahme: frischer und migrierter Workspace, Screenshots, signierte DMG |

M17 kommt zuerst, weil M18–M21 in die neuen Ordner schreiben. M18 braucht seit der Entscheidung vom 15.12. die M17-Ordner (Automations schreiben nach `research/`). M20 liegt vor M21, weil die Fitness-Einrichtung den Verbindungs-Flow für Uhren nutzt. M23 folgt nach M21, weil seine Erzeuger den Wearable-Sync und den Wochenplan brauchen; M22 nimmt alles zusammen ab.

**Migrationsnummern folgen der Ausführungsreihenfolge (16.12.):** M18 `004_automations_v2.sql` + `005_automation_run_link.sql`, M20 `006_wearables.sql`, M23 `007_updates.sql`. Der Store wendet nur Dateien über `PRAGMA user_version` an (`store/__init__.py:32-48`); eine Nummer, die kleiner ist als eine schon angewandte, würde in einer bestehenden Datenbank still übersprungen.

**T19.3 (Scope-Erzwingung für alle Harnesses) läuft in M18 mit,** weil T18.5 „Ordner = Scope“ für jedes Modell nachweisen muss.

**Design zuerst:** `Steve/design/phase-3.html` zeigt alle neuen Screens animiert (M17–M21, M23 und den Karten-Katalog). Notizen des Owners pro Screen lassen sich dort als JSON exportieren und gehen in `LOG.md`.

## Phase 3 ist abgeschlossen, wenn

1. Ein frischer Workspace zeigt in Fitness, Health und Finance einen geführten Einstieg statt leerer Kacheln. Die Fitness-Einrichtung endet mit gesetzten Wochenzielen und einem angenommenen Wochenplan.
2. Garmin (direkt oder über Strava), WHOOP und Strava lassen sich in Settings verbinden und gleichen nach Plan ab. Health zeigt Schlaf, HRV, Ruhepuls, Readiness/Recovery und Schritte aus `health_daily`. Fitness zeigt importierte Workouts mit Quelle. Es gibt keine festen Prototyp-Werte mehr.
3. Kein Ordner, den die App anlegt, beginnt mit `_`. Bestehende Workspaces werden nach einer Freigabe migriert. `sources/` und nicht migrierte `_raw/` sind für alle Agents schreibgeschützt.
4. „New agent“ und „Spawn agent“ fragen Harness, Modell und Ordner ab. Der Agent erscheint unter Tandem mit Harness-Badge und Status. Seine DM zeigt Harness, Modell und Scope, und er kann nicht außerhalb von `research/` schreiben.
5. Die Automations-Seite ist bei 0 Einträgen sauber, ohne abgeschnittene Überschrift.
5a. Die Seite Updates zeigt Infos nach Bereich, und Mission Control zeigt die Top 3. Jede Folgeaktion legt eine Freigabe-Karte an, und jeder neue Kartentyp hat ein eigenes Label.
6. Alle 4 Suites und die Code-Guardian-Gates sind grün, und die signierte DMG startet auf einem frischen macOS-Account.
