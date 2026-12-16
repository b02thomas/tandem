# Phase 3 · LOG

Ein Eintrag je erledigtem oder blockiertem Ticket: Datum · Ticket · Ergebnis · Beleg (Kommando + Ausgabe oder Screenshot-Pfad). `BLOCKED: <Grund>` statt eines Hakens, wenn eine externe Voraussetzung fehlt.

## 2026-12-15 · Plan
- Phase-3-Plan angelegt (README, CONTRACTS §17–§21, M17–M22).
- Owner-Entscheidungen: E1 (Garmin zwei Wege), E2 (context/research/sources), E3 (WHOOP über Composio).
- Mit der Planfreigabe bestätigt: A1–A4.

## 2026-12-15 · Design-HTML & Karten-Katalog
- `Steve/design/phase-3.html`: 12 animierte Screens (M17–M21, M23, Katalog) mit echten App-Styles. Ein Notizfeld pro Screen, Export als JSON.
- Beleg: `node design/tests/phase3.mjs` → `screens 12`, `ERRORS 0 []`, Screenshots in `design/tests/shots/phase3-*.png`.
- Owner-Entscheidung E4: eigene Kategorie Updates. Contract §22, Meilenstein M23.
- Befund beim Schreiben von §22: `notification` (`001_init.sql:67`) gibt es schon. Updates erweitern diese Entität per `005_updates.sql`, statt eine zweite Tabelle anzulegen.
- T19.1: Entwurf liegt vor, Abnahme durch den Owner offen.

## 2026-12-15 · Stage-Mode-Feedback & Entscheidungen E5–E9
- Design: `Steve/design/stage-mode.html` (Projektansicht wie `ui/pages/projects.js` mit „Use as agent context“, Agent archivieren, Prepared for you als Karten-Deck mit Projekt-Blasen, Automations nach Kategorie und Ordner, M17-Ordnernamen, Updates in der Stage-Sidebar).
- E5: Automations kommen vollständig in Phase 3 (Kategorie, Ordner, Modell; Migration `006_automations_v2.sql`, §23, T18.4–T18.6). Proaktive Vorschläge des Tandem-Agents in Phase 4.
- E6: Archivieren = Flag in der Frontmatter, Ordner bleibt, Automationen des Agents pausieren (T19.6).
- E7: Kontextdatei dauerhaft, nur lesend, nur im eigenen Projekt, sonst `scope_grant` (T19.7).
- E8: Prototyp nutzt die M17-Namen `context/`, `research/`, `sources/`.
- E9: Karten bekommen `project`; eine Blasen-Reihe (All, Quellen, Projekte). Zuordnung macht ab Phase 4 der Tandem-Agent proaktiv.
- T19.1: Abnahme durch den Owner weiter offen.

## 2026-12-15 · Start der Umsetzung (Plan freigegeben)

- Q1 (Owner): Nicht committete Altlasten aus `tandem/` auf `chore/brand-and-composio` gesichert (Logo/Icons, Version 0.2.13, Phase-2-Docs, Phase-3-Plan). `website/` nur in `.git/info/exclude`, nichts gelöscht.
- Q2 (Owner): **T19.1 abgenommen.** `Steve/design/stage-mode.html` mit dem Stand vom 15.12. ist das verbindliche M19-Design.
- Q3 (Owner): Durchlauf ohne Warten; Owner-Schritte werden hier als `BLOCKED: <Grund>` gesammelt.
- Q4 (Owner): `feat/mail-tools` (Mail-Tools hinter Freigabe-Karten, 2 Composio-Fixes) wird mit dem Altbestand vereint. Die ältere Composio-Variante aus `tandem/` ist durch `53c9fb0` überholt und liegt als Patch unter `.code-guardian-evidence/2026-12-15--phase3-impl/superseded-composio.patch`.
- Baseline vor Phase 3: senses, brain, desktop, Dev-Build grün; ui rot (4 Specs). Ursachen: (a) `37bf0e9` macht den Nachrichtentext optional, die Motion-Schicht setzte ihn voraus; (b) `mot.spec` prüfte das in `6a0f43f` bewusst entfernte Demo-Transkript; (c) `mdl.spec` klickte gegen das simulierte Browser-Overlay (Timing). Behoben in `97e5cb1`, ui danach zweimal 9/9 grün.
- **Korrektur Migrationsnummern:** Die Zeilen oben mit `005_updates.sql` und `006_automations_v2.sql` gelten nicht mehr. Neu in Ausführungsreihenfolge: M18 `004_automations_v2.sql`, M20 `005_wearables.sql`, M23 `006_updates.sql` (Grund: README, „Migrationsnummern folgen der Ausführungsreihenfolge“).
- Kalt-Review des Umsetzungsplans (9 Befunde, 4 belegt) eingearbeitet: Isolation über `TANDEM_DATA_DIR` statt `TANDEM_HOME`, stille Leser von `_config`/`_context` in T17.1/T17.2, Wurzel-Slots (`root_slot`), Automationen über den Brain-Scheduler, T19.3 nach M18 vorgezogen.

## 2026-12-16 · M17 Ordner ohne Unterstrich (Branch `feat/m17-folder-rename`)

- Umgesetzt: T17.1–T17.5. Neue Namen `context/`, `research/`, `sources/`, `config/`, `Agents/templates/`; jeder Leser nimmt den neuen Namen zuerst und fällt auf den alten zurück. Der Rückfall für `config/` wird je Ordner entschieden (Brain `folders.config_file`, Rust `owner_file`, senses `models.toml`), nie je Datei, damit nie `config/` und `_config/` nebeneinander entstehen.
- Schreibschutz: Jeder Ordner `sources/` oder `_raw/` unterhalb der Second-Brain-Wurzel ist schreibgeschützt, in jeder Schreibweise, die das Dateisystem gleich behandelt (auch `ſources`, APFS faltet das lange s), in jeder Tiefe. Verglichen wird wie auf der Platte: Groß-/Kleinschreibung und Unicode-Zusammensetzung (NFC/NFD) zählen nicht. Dazu gehört der gespeicherte Quellen-Ort, wo immer er liegt (innerhalb des Home-Ordners, wie senses ihn prüft). Brain (`folders.ReadOnly`, genutzt von `Scope` und einem bewachten deepagents-Backend für write/edit/delete/upload) und senses (`safety.inReadOnly` mit `{ under: root }`, Baumprüfung vor `rm -r`, `chmod -RL`, `mv`) folgen derselben Regel. Ein `Sources/` außerhalb des Brains (Code-Repo) bleibt beschreibbar.
- Migration (`workspace/migrate_folders.py`, Karte `folder_migration`): `plan()` liest nur; umbenannt wird erst nach Freigabe der Karte, nach den 5 s Undo. Konflikte (beide Namen da) werden nur gemeldet. AGENTS.md wird nur an Pfaden zu wirklich umbenannten Ordnern geändert und nur, wenn die Datei seit dem Plan gleich blieb. `secondBrain` wird im Store und in `Data/settings.json` je für sich umgeschrieben. Ein zweites Freigeben erledigt, was ein abgebrochener Versuch übrig ließ. Ändert sich der Plan, ersetzt eine neue Karte die alte.
- Kalt-Review: 4 Runden mit 11, 9, 10 und 9 Befunden. Alle CONFIRMED-Befunde aus dieser Änderung sind behoben, je mit Regressionstest (`brain/tests/test_phase3_m17_folders.py`, 66 Tests; `senses/test/secondbrain.test.mjs`). Die kritischen betrafen jedes Mal den Schreibschutz: Groß-/Kleinschreibung, langes s, Groß-/Kleinschreibung im Brain-Pfad, NFD. Darum entscheidet im Brain jetzt eine einzige Regel (`ReadOnly`) statt Glob-Mustern.
- Bekannte Grenzen (nicht in M17 behoben): (a) senses-Shell-Tricks gegen `sources/` (Klammern, Anführungszeichen im Namen, `$var`, `xargs rm`, `rsync --remove-source-files`, harter Link) ergeben „ask“ statt „block“. Das war schon vor M17 so und steht in `.code-guardian-todo.md` (Wirkung S). (b) Liegt die Brain-Wurzel außerhalb des Home-Ordners, schaltet senses den Schutz ganz ab; der Brain schützt weiter. Das ist die strengere Seite.
- Done when T17.1: `rg` auf die alten Namen → 42 Treffer im Produktcode, alle Rückfall-Lesen, Schreibschutz, Migrationscode oder Kommentar; dazu `cli.py:176 def _config()` (Methode, kein Ordner). Liste: `.code-guardian-evidence/2026-12-15--phase3-impl/m17-residual-legacy-hits.txt`. `find … -type d -name '_*'` → kein Treffer.
- Done when T17.2: frischer Brain-Start mit `TANDEM_HOME=<tmp>` legt `config/` und `Agents/templates/` an, 0 Ordner mit `_` (`m17-fresh-workspace.txt`).
- Battery: senses 0 · brain 0 (339 passed) · ui 0 · desktop 0 (43 passed) · build 0 (`battery-m17.txt`).
- BLOCKED: Owner — die echte Migration von `~/Tandem` und `~/Desktop/Benedikt OS` startet nur der Owner per Klick auf die Karte „Rename folders without the underscore“.
- BLOCKED: Owner-Entscheidung — die CLI-Harnesses (Claude Code, Codex) schreiben über ihr eigenes Dateisystem-Werkzeug; der `sources/`-Schutz greift dort erst mit der Scope-Erzwingung T19.3 (in M18 vorgezogen).

## 2026-12-16 · M18 Automations v2 (Branch `feat/m18-automations-v2`)

- Umgesetzt: T18.1–T18.6 und T19.3 (Scope-Erzwingung, vorgezogen). Kategorien, Ordner und Modell je Automation (`004_automations_v2.sql`), Lauf-Log mit Verweis auf Automation und Harness-Lauf (`005_automation_run_link.sql`). Ein Lauf ohne Ordner bekommt einen leeren Scope, mit Ordner liest er das Projekt und schreibt nur nach `research/`. Zeitpläne nehmen nur `HH:MM`, `every day HH:MM`, `<Wochentag> HH:MM` und `every N min|h` an; alles andere wird abgelehnt statt als täglicher Lauf geraten. Ein Lauf auf einmal je Automation, ein zweiter fälliger Lauf wird als `skipped` protokolliert.
- Kalt-Review: 3 Runden. Runde 3: Änderungen über `store.apply` planen sofort neu (`Automations.on_store_change`, Regressionstest), Migrationsnummern in den Docs folgen der Ausführungsreihenfolge (005 Run-Link, 006 Wearables, 007 Updates).
- Battery: senses 0 · brain 0 (402 passed) · ui 0 (17 passed) · desktop 0 (43 passed) · build 0.
- Screenshots: `docs/phase-3/shots/automations.png`, `automations-empty.png`.

## 2026-12-16 · M19 + M20 integriert und kalt geprüft (Branch `feat/m21-first-run`)

- `feat/m19-agent-spawn` und `feat/m20-wearables` auf M18 gemergt (Konflikte in `main.py`, CONTRACTS, M20-Doc, README, `fake.js`, `contract.test.mjs` von Hand gelöst).
- M19 Kalt-Review (6 Befunde, alle behoben, je mit Test): Werkzeuge tragen jetzt ihre Reichweite (`tandem_reach` = local/network/terminal), statt über eine Namensliste gefiltert zu werden; ein nicht deklariertes Werkzeug ist für Nicht-Main-Agenten gesperrt. `scope_grant` gilt nur für eine Karte, die der Brain selbst ausgestellt hat (`agents.grants`). Kontext nur als Datei. Ein CLI-Agent behält ohne Modell seinen Harness. Der tote `scope`-Parameter in `claude_code.py` ist entfernt. Gemini schließt seine eingebauten Werkzeuge aus. Dazu: Archivieren bricht die offenen Läufe des Agenten ab.
- M20 Kalt-Review (6 Warnungen): Mindestintervall je Quelle erzwungen; `route()` übersteht eine fehlerhafte Quelle; Trennen während eines Syncs überschreibt nichts; Zone und Splits nur aus echten Daten; manuelle Einträge mit lokalem Datum. Offen als bekannte Grenze: Strava-Dedupe vergleicht „moving“ mit „elapsed“ (SUSPECTED).
- Offen (BLOCKED: Owner): WHOOP-Slugs nicht gepinnt (kein Composio-Key), `garminconnect` 0.3.22 und `curl-cffi` ohne Reputationsprüfung (offline).

## 2026-12-16 · M21 Erste Schritte (Branch `feat/m21-first-run`)

- Umgesetzt: T21.1–T21.5. `weekly_goals` in `calc/training.py` (Tabelle je Ziel × Stufe), `fitness.setup` in `brain/src/tandem_brain/fitness.py`. Der Fitness Coach plant die Woche nur als JSON nach §20; ein Schema-Check verwirft alles andere und fällt auf `Skills/workout-plan/defaults.json` zurück (Karte mit „(template)“). Nimmt man die Karte an, entstehen Vorlage und geplante Workouts sowie eine zweite Karte `shift` für die Kalenderblöcke, aber kein Kalendereintrag ohne deren Freigabe.
- UI: Einrichtung in sechs Schritten auf der leeren Fitness-Seite, neu startbar unter Templates & goals. Die Karte `workout_plan` in Prepared hat je Einheit einen Tag-Wähler; auf einem belegten Tag tauschen die beiden Einheiten. Health beginnt mit drei Wegen; Schlafziel und Zielbettzeit sind Einstellungen (`sleepGoalH`, `bedtime`) und steuern beide Grafiken und die Serie. Finance zeigt eine Checkliste statt Null-KPIs. `?fresh=1` startet den Fake als Neuinstallation.
- Annahme: Der Profil-Schritt ist Pflicht (Ziel, Tage, Profil), weil Kalorien und Protein ihn brauchen. Sportarten und Erfahrung lassen sich überspringen.
- Tests: `brain/tests/test_phase3_m21_fitness.py` (22), `ui/test/m21-first-run.spec.mjs` (3). `health-data.spec` erwartet jetzt den Einstieg statt des alten Leerzustands.
- T21.6 offen: Die `design-beweis`-Probe auf den drei Einstiegen (`?page=…&fresh=1`) findet keine neue Befundklasse. Alle Treffer an den neuen Elementen sind App-weite Tokens, die auch Settings zeigt: Flächenkontrast von `.btn`/`.chip`/`.card`/`.fld input` unter 3:1 (die Probe ist strenger als WCAG 1.4.11) und `.btn.xs` 22 px hoch bei 375 px. Diese Tokens zu ändern ist eine eigene Design-Aufgabe, keine von M21. Nicht geprüft: die Karte `workout_plan` in Prepared (liegt hinter einem Klick).
- Screenshots: `fresh-fitness-setup.png`, `fresh-fitness-goals.png`, `fresh-workout-plan-card.png`, `fresh-health-start.png`, `fresh-finance-start.png`.

## 2026-12-16 · M23 Updates & neue Kartentypen (Branch `feat/m23-updates-cards`)

- Umgesetzt: T23.1–T23.5. `007_updates.sql` ergänzt `notification` um `area`, `action` und `created_at`. `brain/src/tandem_brain/updates.py` bringt `updates.list/read/read_all/act`, `rank_updates`, die Erzeuger (`recovery`, `day_synced`, `sync_failed`, `week_review`, `month_summary`, `renewal`, `goal_reached`, `run_done`) und die Freigaben von `plan_adjust`, `subscription_add` und der Abo-Erinnerung. UI: Seite Updates, Sidebar-Eintrag unter Prepared, „Top updates“ auf Mission Control, Renderer für die sechs neuen Kartentypen.
- MIGRATION GATE (`.code-guardian-migration-report.md`, APPROVED): M1 Vorwärts-Migration wie 001–006, nur NULL-bare Spalten. M2 nur Expand. M3 keine Datenänderung. M4 SQLite `ADD COLUMN` schreibt nur den Schema-Eintrag. M5 kein Backfill. Detektor: `destructive=0 irreversible=0 backfill=0`. Beleg: `test_migration_keeps_old_notifications_and_lists_every_column`.
- Glocke: Eine Änderung an `notification` zeichnet weiter die Kopfzeile neu, dazu jetzt die Sidebar (Zähler) und auf Updates und Mission Control die Seite.
- Tests: `brain/tests/test_phase3_m23_updates.py` (12), `ui/test/m23-updates.spec.mjs` (4, darunter je Kartentyp ein Render-Test).
- Lücken: `harness_install` hat nur den Renderer. `agents.create` meldet eine fehlende CLI weiter als Fehler mit Installationshinweis; eine Installation über eine Karte würde einen Shell-Befehl ausführen und braucht eine eigene Entscheidung. `subscription_add` hat noch keinen Erzeuger (Skills können die Karte über `cards.prepare` anlegen).
- T23.4 offen wie T21.6: Die `design-beweis`-Probe auf `?page=updates` findet an den neuen Zeilen nur App-weite Token-Befunde (`.btn.xs` und `.seg` 22 px hoch bei 375 px, Fokus bei 375 px von der Shell verdeckt) sowie die Glocke der Kopfzeile. Screenshot `docs/phase-3/shots/updates.png`.


## 2026-12-16 · M22 Abnahme Phase 3 (Branch `feat/m22-acceptance`)

- T22.1 ✓ `scripts/acceptance_fresh.py` fährt den echten Brain über `/bridge` mit frischem `TANDEM_HOME` und eigenem `HOME`: Onboarding (3 Projekte), `fitness.setup` ohne Modell → markierte Vorlage, Plan freigegeben → Workouts, Kalender wartet auf die eigene Karte, Projekt-Agent `study-scout` (gemini-cli, Projekt studium), `updates.list`, kein Ordner mit `_` → 10/10. Beleg `.code-guardian-evidence/2026-12-16--phase3-m22/t22.1-fresh.txt`. Screenshots `fresh-onboarding.png` (neu) und die M21-Stationen `fresh-fitness-*`, `fresh-health-start`, `fresh-finance-start`; Agent-Dialog `m19-spawn-dialog.png`.
- T22.2 ✓ `scripts/acceptance_migrated.py`: Phase-2-Workspace mit `_config`, `Agents/_templates` und Second Brain (3 Projekte, `_context/_research/_raw`, ein Projekt mit `_context` und `context`). Migrationskarte beim Start (13 Umbenennungen, 1 Konflikt), freigegeben: alles umbenannt außer dem Konflikt, Konflikt unverändert, `tandem context` liest `context/`, Schreiben in `sources/` → `read_only` → 10/10. Fund dabei: `build_context` suchte Projekte nicht unter `<root>/Projekte` (Fix `371e161`, Test).
- T22.3 BLOCKED: Owner — keine Garmin/WHOOP/Strava-Konten und kein Composio-Key auf diesem Rechner.
- T22.4 Battery grün (senses · brain 511 · ui 36 · desktop 43 · build dev), `./scripts/build.sh` (Release) grün, `codesign --verify --deep --strict` und `hdiutil verify` VALID (Self-Signed). **Budget verfehlt:** `Tandem.app` 273,45 MiB (M15: 264,77 MiB; das 220-MB-Ziel aus M13b wurde schon dort nicht erreicht). Phase 3 bringt +8,7 MiB, vor allem `curl_cffi` (7 MB) für `garminconnect`. Größte Posten: `tandem-node` 117 MB, Brain 140 MB (anthropic 20, openai 16, cryptography 11). Darunter zu kommen ist eine Produktentscheidung (Node-Runtime oder LLM-SDKs), kein Aufräumen. DMG 92,94 MiB, SHA-256 `bee05c73feb92f5a3ee9b4b1dd0e0bf5b7fa9db30dda710774da18a55b05469e`. Signierte DMG auf frischem macOS-Account: Owner-Schritt.
- Kalt-Review über alle Phase-3-Commits (3 Reviewer, 23 Befunde, 2 kritisch, alle kritischen behoben, je mit Test, der ohne den Fix rot ist):
  - Kritisch: Eine Automation, die ein Agent anlegt, lief als `main` mit Mail, Screen und Netz. Jetzt ist jeder Lauf mit eigenem Scope (§23) eingeschränkt, auch als `main`.
  - Kritisch: Übungszeilen eines Plans wurden in Fitness ungeschützt gerendert (XSS). Jetzt escaped, der Brain prüft die Zeilen.
  - Behoben: Kalenderkarte schreibt nur Termine angenommener Workouts (Titel und Dauer vom Workout), ein Plan je Woche ohne doppelte Vorlage oder Kalenderkarte, vergangene Tage werden nicht geplant, ab Freitag plant das Setup die nächste Woche, Coach mit 120 s Frist und Vorlage als Rückfall, Profil- und Tagestypen streng; Sonntags-Rückblick plant nur `plan:`-Zeilen; `plan_adjust` handelt nur über das eigene Update und nur kürzer und heute; Abo-Werte geprüft; Update-IDs ≤ 60 Zeichen, damit UI und Brain dieselbe Karten-ID rechnen; Karten eines Agent-Laufs gehen an den Lauf zurück; das Agent-Werkzeug `cards.prepare` setzt weder `id` noch `run`; Registry-Werkzeuge ohne erklärte Reichweite gehen nicht mehr als `local` durch; Kalenderwoche einheitlich (`calc/calendar.py`, `ui/pages/week.js`) für alle Erzeuger von `event`; Shift-Karten ohne `events` zeigen ihre Felder; Fake prüft Pläne wie der Brain; Ernährung ohne Gewicht fragt nach dem Gewicht statt 0 g Protein zu zeigen.
  - Paralleler Stand: Ein Teil der Härtung (`67951d5`: Garmin-Trennung mit Generation, ein Sync je Quelle, archivierte Agents, Health-Werkzeuge auf `today`, Finance-Schritte) kam aus einer parallelen Sitzung, während diese pausierte; hier geprüft und mit der Battery bestätigt.
- Offen (Warnung, SUSPECTED, nicht behoben): Gemini-CLI-Builtins als Sperrliste statt Erlaubnisliste und Nutzer-Settings nicht isoliert; Garmin-Neuanmeldung während eines laufenden Syncs kann den Wasserstand der alten Verbindung übernehmen; `created_at` als Text sortiert (eine Stunde Unschärfe bei der Zeitumstellung); `harness_install` nur Renderer, `subscription_add` ohne Erzeuger (aus M23).
