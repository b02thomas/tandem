# Phase 3 Contracts (Erweiterung zu Phase 1 und 2)

Die Verträge aus `docs/phase-1/CONTRACTS.md` und `docs/phase-2/CONTRACTS.md` gelten weiter. **Ausnahme:** Jeder Pfad dort, der `_config/`, `_context/`, `_research/`, `_raw/` oder `Agents/_templates/` nennt, gilt ab M17 mit dem neuen Namen aus §17. Änderungen an diesem Dokument kommen in denselben Commit wie der Code und werden in `LOG.md` vermerkt.

## §17 · Ordnernamen & Migration (M17)

**Neue Namen**

| Alt | Neu | Regel |
|---|---|---|
| `<Projekt>/_context/` | `<Projekt>/context/` | zusammengefasstes Wissen, Agents lesen zuerst |
| `<Projekt>/_research/` | `<Projekt>/research/` | Agent-Ausgaben landen hier |
| `<Projekt>/_raw/` | `<Projekt>/sources/` | Originale/Belege, **für alle Agents schreibgeschützt** |
| `~/Tandem/_config/` | `~/Tandem/config/` | `owner.md`, `voice.md`, `people.md`, `approvals.md`, `models.toml` |
| `~/Tandem/Agents/_templates/` | `~/Tandem/Agents/templates/` | Agent-Vorlagen, kein Agent |

**Schreibschutz**
- Geschützt sind `sources/` **und** jedes noch vorhandene `_raw/`, ohne Rücksicht auf Groß- und Kleinschreibung.
- Das gilt an allen vier Schreibstellen:
  - `senses/safety.mjs` (read-only folders);
  - `brain/src/tandem_brain/harness/adapters/deepagents.py` (FilesystemPermission deny);
  - `brain/src/tandem_brain/workspace/__init__.py:208-209` (Scope-Schreibprüfung);
  - `brain/src/tandem_brain/connectors/local_files.py:49-77` (`write`).
- Der Legacy-Name bleibt dauerhaft geschützt. Eine Migration, die nicht lief, darf nie Schreibrechte öffnen.

**Lesen alter Namen**
- Bis zur Migration lesen `icm.py`, `triage/score.py` und `workspace/onboarding.py` beide Namen.
- Der neue Name gewinnt. Gibt es beide Ordner, wird nur der neue gelesen und eine Warnung ausgegeben.

**Brain-Befehle**
- `workspace.migrate_folders.plan` liefert:
  ```json
  { "renames": [{ "from": "<abs>", "to": "<abs>", "kind": "project_slot|root_slot|config|templates" }],
    "conflicts": [{ "from": "<abs>", "to": "<abs>", "reason": "both_exist" }],
    "rewrites": [{ "file": "<abs>/AGENTS.md", "diff": "<unified diff>" }] }
  ```
  Der Befehl ist rein lesend und idempotent; bei bereits migriertem Workspace sind alle drei Listen leer.
- `workspace.migrate_folders.prepare` legt eine Prepared-Karte (`kind: "folder_migration"`) mit genau dieser Liste an.
- Ausgeführt wird **nur** über `cards.decide(<id>, "send")` (Freigabe der Karte, nach den 5 s Undo). Ausführung heißt:
  - `os.rename` je Eintrag, der auf der Karte steht und noch geplant ist;
  - in den gelisteten `AGENTS.md` werden die Pfade zu den wirklich umbenannten Ordnern ersetzt (relativ zur Datei, auch `./`); im Tandem-Ordner und in der Brain-Wurzel zusätzlich die alten Namen allein, in der Brain-Wurzel nur die der Slots. Eine seit dem Plan geänderte Datei bleibt unberührt (`skipped`);
  - `workspace.profile` liest danach die neuen Namen (kein Zustand im Speicher). (Korrigiert 16.12.: „approve“ gibt es in `cards.decide` nicht.)
- Konflikte werden nie zusammengeführt. Sie bleiben in der Karte stehen.
- Vom Nutzer selbst gesetzte Pfade in den Second-Brain-Settings (`secondbrain.mjs` LOCATIONS, nicht Default) werden nicht angefasst.
- **Wurzel-Slots (`root_slot`, 15.12.):** Gespeichert sind auch Standardorte als absolute Pfade (`secondbrain.mjs` `makeDesktopBrain`). Ein Ort gilt deshalb als Standard, wenn sein Ordnername der alte Standardname ist. Er wird umbenannt, und `secondBrain` wird in `Data/settings.json` und `setting` in derselben Freigabe umgeschrieben. `plan` liefert dafür zusätzlich `settings: [{ key, from, to }]`.
- Nach der Ausführung wird der `project_file`-Index der umbenannten Ordner neu aufgebaut, damit `lock` und Pfade stimmen.
- Beim Brain-Start: Findet `plan` Einträge, entsteht einmal eine Karte. Danach erst wieder, wenn sich die Liste ändert.

**Reservierte Agent-Ordner:** `RESERVED_AGENT_DIRS = {"templates", "_templates", "runs"}` (`workspace/__init__.py`), dazu der Filter in `senses/agents.mjs`.

## §18 · Agents v2: Harness, Modell, Scope (M19)

**Anlegen**
- `agents.create { name, role, harness, model?, project?, context?, color? }`
  - `harness`: eine Ordner-ID aus `Harnesses/` (`claude-code | codex | gemini-cli | deepagents | <eigene>`).
  - `model`: `provider:model`. Pflicht für `deepagents`. Für CLI-Harnesses optional, sonst gilt der Harness-Standard.
  - `project`: eine Projekt-ID. Fehlt sie, bekommt der Agent keine Ordnerrechte; nur Chat und Brain-Tools.
- Fehlercodes:
  - `bad_args`;
  - `unknown_harness`: Harness-Ordner fehlt;
  - `harness_missing`: CLI nicht installiert, die Antwort trägt `install`;
  - `model_unavailable`: Modell nicht von Senses gemeldet oder passt nicht zum Harness;
  - `already_exists`.
- Antwort: `{ "id": "<slug>" }`; liegt `context` außerhalb des Projekts, zusätzlich `card` (die `scope_grant`-Karte).
- Ohne `harness` gilt weiter der Phase-2-Aufruf `{ name, role, color? }` (M19: rückwärtskompatibel, Frontmatter wie bisher).

**Frontmatter, die das Brain schreibt (A2)**
```yaml
# repo: optional, unverändert aus Phase 2 (runner.py:278-291)
name: Verein Butler
description: Drafts replies for a project
harness: claude-code
model: anthropic:claude-sonnet-5-5
type: organizer
color: "#4F46E5"
project: verein
scope:
  read: ["<abs Projekt>"]
  write: ["<abs Projekt>/research"]
  network: false
  terminal: false
```

**Erzwingung** (umgesetzt M19, `harness/fs_tools.py`)
- Der Run-Token trägt den `Scope` des Agents (`RunTokens.mint(tools, scope=)`); `fs_*` finden ihn über den Token des laufenden `/mcp`-Aufrufs. Relative Pfade gehen vom Projektordner (`Scope.base`) aus; Ablehnungen kommen als Tool-Fehler `<code>: <Meldung>` zurück (`scope_denied`, `read_only`).
- `network`/`terminal` filtern die Allowlist für alle Harnesses nach der **deklarierten Reichweite** jedes Tools (`harness/fs_tools.reach`: `local` · `network` · `terminal`). Mail-Tools, eigene MCP-Server, `stage.open` und `connect_app` sind `network`, `screen.*` ist `terminal`, ein Tool ohne Deklaration bekommt ein eingeschränkter Agent nie (Review 16.12.). Der Main-Agent ist ausgenommen; er fragt vor externen Aktionen. Gemini CLI startet ohne eigene Shell-, Web- und Datei-Tools (`tools.exclude`), wie Claude Code (`--tools ""`) und Codex (`features.*=false`).
- Eine `scope_grant`-Karte wirkt nur, wenn `agents.set_context` sie ausgestellt hat (Setting `agents.grants`); Agent und Datei kommen aus diesem Eintrag, nie aus den Feldern der Karte. Ein Kontext-Pfad muss eine Datei sein, auch außerhalb des Projekts.
- deepagents nutzt die `fs_*` nicht, sondern sein Scope-Backend (`/scope/<n>/`, im System-Prompt aufgelistet).
- `Scope` gibt es schon (`workspace/__init__.py:159-176`; liest `scope.read`/`scope.write`, genutzt in `runner.py:231` und `deepagents.py:95-118`). Er wird um `network` und `terminal` erweitert, und `scope.repo` (`runner.py:278-291`) bleibt erhalten.
- `sources/` und `_raw/` sind immer `deny`, auch wenn `scope.write` sie einschließt.
- CLI-Harnesses bekommen weiter `--tools ""` plus die Brain-MCP-Allowlist. **Neu:** Die Brain-MCP bekommt scoped Datei-Tools (`fs_read`, `fs_list`, `fs_write`), die jeden Pfad gegen den `Scope` des laufenden Agents prüfen. Sie werden in den CLI-Adapter (`harness/adapters/cli.py`, heute nur `run_dir/work`) und `claude_code.py` eingehängt. Heute definiert `mcp_tools.py` nur `mcp_list`/`mcp_call`.

**Archivieren (Owner 15.12.2026, T19.6)**
- `agents.archive {id}` → setzt `archived: true` in der Frontmatter, pausiert die Automationen des Agents (`paused_by_archive`), entfernt ihn aus @-Mentions. Der Ordner bleibt, wo er ist.
- `agents.restore {id}` → `archived: false`, schaltet nur die durch das Archivieren pausierten Automationen wieder an.
- Ein Lauf eines archivierten Agents endet mit Fehlercode `agent_archived`; `agents.archive` bricht laufende und wartende Läufe des Agents ab.

**Kontextdatei (Owner 15.12.2026, T19.7)**
- Frontmatter `context: ["<Pfad relativ zum Projekt>"]`, gesetzt über `agents.create {…, context?}` oder `agents.set_context {id, path|null}`.
- Wird bei jedem Lauf zuerst gelesen (Abschnitt `## Pinned context: <Pfad>` vor den Agent-Anweisungen), nur lesend: Schreiben in die Datei → `read_only`, außer sie liegt in `research/`. Pfade außerhalb des Projekts → Karte `scope_grant` (`fields {path, access: "read", context: true}`) statt Fehler; `agents.set_context` antwortet dann `{id, context, card}`. Freigeben trägt den Pfad dauerhaft in `scope.read` und `context` ein. Ist die Datei beim Lauf nicht lesbar, fehlt der Abschnitt.

**`agents.list`** liefert zusätzlich `{ harness, harnessName, model, project, scope, status, archived, context }`.
- `status ∈ idle | running | waiting_approval | error`, abgeleitet aus dem letzten `run` und offenen Karten des Agents.
- Statuswechsel werden als `changed`-Event für `agent` gesendet.

**Modell-Filter je Harness**
- `harness.models { harness }` (registriert neben den übrigen `harness.*`-Befehlen in `harness/detection.py`, `detection_commands`) liefert die zulässigen Modelle aus `models.list` von Senses:
  - `claude-code` → Provider `claude` (Claude-Login) und `anthropic`;
  - `codex` → `openai` (ChatGPT-Login);
  - `gemini-cli` → `gemini`, `gemini-api`, `google`;
  - `deepagents` → alle.
- Ein eigener Harness ohne Angabe bekommt alle Modelle; `providers = [...]` in seiner `HARNESS.toml` schränkt ein.
- Modelle mit `harnessOnly` (Claude per Abo) gehören nur ihrem Harness, auch nicht `deepagents`. Antwortzeilen `{ id, name, provider }`.
- Die CLI-Adapter geben `--model` ohne Provider-Präfix weiter (`claude:claude-sonnet-5-5` → `claude-sonnet-5-5`).

## §19 · Wearables (M20)

**Store-Migration `006_wearables.sql`** (umbenannt von `005_wearables.sql` am 16.12., weil M18 `005_automation_run_link.sql` davor braucht; nur hinzufügend, STRICT, jede neue Spalte auch in `store_column`)

```sql
CREATE TABLE "health_daily" (
  "id" TEXT PRIMARY KEY NOT NULL,          -- "<source>:<YYYY-MM-DD>"
  "date" TEXT NOT NULL,                    -- lokales Datum YYYY-MM-DD
  "source" TEXT NOT NULL,                  -- garmin | whoop | manual | import
  "sleep_min" INTEGER, "deep_min" INTEGER, "rem_min" INTEGER, "light_min" INTEGER, "awake_min" INTEGER,
  "bed_at" TEXT, "wake_at" TEXT,           -- ISO-8601 mit Offset
  "hrv_ms" REAL, "rhr_bpm" INTEGER, "steps" INTEGER,
  "readiness" INTEGER,                     -- 0–100: WHOOP Recovery bzw. Garmin Training Readiness/Body Battery-Morgenwert
  "strain" REAL,                           -- WHOOP Strain (0–21); Garmin: NULL
  "raw" TEXT CHECK ("raw" IS NULL OR json_valid("raw")),
  "synced_at" TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX idx_health_daily_src_date ON health_daily (source, date);

CREATE TABLE "wearable_source" (
  "id" TEXT PRIMARY KEY NOT NULL,          -- garmin | whoop:<ca_id> | strava:<ca_id>
  "kind" TEXT NOT NULL,                    -- garmin_direct | whoop | strava
  "label" TEXT NOT NULL,
  "interval_min" INTEGER NOT NULL DEFAULT 60,
  "last_sync" TEXT, "watermark" TEXT, "error" TEXT,
  "on" INTEGER NOT NULL DEFAULT 1 CHECK ("on" IN (0, 1))
) STRICT;

ALTER TABLE "workout" ADD COLUMN "date" TEXT;         -- echtes Datum; "day" bleibt Wochentag 0–6
ALTER TABLE "workout" ADD COLUMN "source" TEXT;       -- NULL = manuell
ALTER TABLE "workout" ADD COLUMN "external_id" TEXT;
ALTER TABLE "workout" ADD COLUMN "start_at" TEXT;     -- M20-Nachtrag: Startzeit ISO-8601 mit Offset (für den Dedupe)
CREATE UNIQUE INDEX idx_workout_ext ON workout (source, external_id) WHERE external_id IS NOT NULL;
-- Bestehende Workouts bekommen "date" = Montag der laufenden Woche + "day" (wie die 004-Kategorie-Füllung).
```

*M20-Nachtrag:* `start_at` war im Vertrag nicht vorgesehen; ohne Startzeit ist „Start ±5 Minuten“ nicht prüfbar. Rein additiv, nullable, in `store_column`.

**Dedupe:** Ein Workout aus `strava` mit gleicher Sportart, Start ±5 Minuten und Dauer ±10 % wie ein `garmin`-Workout wird nicht angelegt. Garmin direkt gewinnt.
*M20-Nachtrag:* Kommt Garmin nach Strava, löscht der Garmin-Abgleich die passende Strava-Kopie (beide Reihenfolgen ergeben ein Workout). IDs: `health_daily.id = "<source>:<date>"`, `workout.id = "<source>:<external_id>"`. Ein nicht gemeldeter Wert bleibt leer, nie 0 (WHOOP-Recovery kommt oft erst nach dem Aufwachen). Zwei WHOOP-Konten teilen sich `whoop:<date>` (der Vertrag kennt nur eine Quelle je Datum).

**Brain-Befehle**
- `wearables.list` liefert `[wearable_source…]` (ohne Tokens).
- `wearables.connect { kind, alias? }`:
  - `kind` ist `whoop` oder `strava`. Das Brain ruft `SensesComposioClient.link(toolkit, alias)` (`connectors/composio.py:23`) auf, also Senses `POST /composio/link`, und liefert `{ redirect_url, request_id }`.
  - Nach `ACTIVE` legt das Brain `wearable_source` an und plant den Abgleich ein.
- `wearables.garmin.login { email, password, mfa? }`:
  - Das Brain meldet sich mit `garminconnect` an und speichert **nur die Tokens** über Senses `POST /keys/set { id: "garmin_tokens", value }` im Keychain.
  - Das Passwort wird nicht gespeichert und nicht geloggt.
  - Antwort `{ ok, needs_mfa? }`. Mit `needs_mfa` hält das Brain den Anmeldezustand nur im Speicher; der zweite Aufruf schickt `{ email, mfa }` ohne Passwort.
  - *M20-Nachtrag:* Der Abgleich braucht die Tokens zurück. Senses kennt dafür `POST /keys/get { id }` → `{ id, value }`, nur für `garmin_tokens` (`BRAIN_READABLE_KEY_IDS`, sonst `403 not_readable`), und das Brain reicht `keys.get` **nicht** an die UI durch. Im Keychain heißt der Eintrag `garmin-tokens` (Keychain-Namen ohne Unterstrich).
  - Fehlermeldungen der Bibliothek werden auf ihren Typ gekürzt (`Garmin sign-in failed (<Typ>)`), damit weder E-Mail noch Passwort im Log landen.
- `wearables.sync { id? }` gleicht eine oder alle Quellen sofort ab. Antwort `{ synced: n, errors: [{ id, error }], skipped: [id] }`. *M20-Nachtrag:* `skipped` nennt Garmin-direkt-Quellen, deren letzter Abgleich keine 30 Minuten her ist (auch bei „Sync now“).
- `wearables.set { id, interval_min?, on? }` erzwingt `interval_min ≥ 15`, für `garmin_direct ≥ 30`.
- `wearables.disconnect { id }`:
  - Garmin: Tokens löschen (`POST /keys/delete { id: "garmin_tokens" }`).
  - WHOOP/Strava: `SensesComposioClient.disconnect(account_id)` (`connectors/composio.py:34`) → Senses `DELETE /composio/accounts/:id`.
  - Die Zeile wird gelöscht, bereits abgeglichene Daten bleiben.

**Scheduler:** Routen werden exakt nach Namen gesucht, unbekannte laufen still ins Leere, und `every()` nimmt heute kein `payload` an (`scheduler/__init__.py:88,224`). Deshalb:
- `Scheduler.every(rule, route, payload=None)` reicht `payload` an die Route durch;
- neu ist `Scheduler.cancel(task_id)`;
- es gibt **eine** Route `wearables.sync`, die `{ "id": <source-id> }` bekommt;
- je aktiver Quelle läuft ein Task, dessen ID das Brain im Speicher hält. Bei `wearables.set` (neues Intervall, `on: false`) und `disconnect` wird er per `cancel` entfernt und gegebenenfalls neu angelegt;
- dazu einmal beim Brain-Start. *M20-Nachtrag:* eine Minute nach dem Start läuft einmal die Route ohne `payload`; sie gleicht dann alle aktiven Quellen ab. Wie alle Nicht-Traum-Aufgaben ruhen die Abgleiche in den Ruhezeiten (22–07 Uhr) und holen sie um 07:00 nach.
- Die Karte nach dem dritten Fehler hat `id: "reconnect-<source>"`, `kind: "wearable_reconnect"`; „Approve“ quittiert sie nur (kein Lauf dahinter).
- Ein erfolgreicher geplanter Abgleich schreibt nur dann eine `automation_run`-Zeile (`st: "ok"`), wenn er etwas geändert hat; „Sync now“ schreibt immer eine.

Ein Fehler setzt `wearable_source.error` und schreibt einen vollständigen Eintrag in `automation_run`. Alle Felder sind Pflicht: `t` (Zeit), `n: "Sync <label>"`, `st: "error"`, `d` (Dauer), `x` (Fehlertext, gekürzt). und legt nach dem dritten Fehler in Folge eine Karte „<Quelle> neu verbinden“ an.

**Composio-Toolkits und -Slugs (nur Lesen).** Senses lehnt heute jedes Toolkit außerhalb von `ALLOWED_TOOLKITS` (`senses/composio.mjs:10`) mit `400 bad_toolkit` ab. **Zuerst** kommen `whoop` und `strava` dort hinzu, danach die Slugs in `senses/composio-slugs.json`:
- WHOOP: Cycles, Recovery, Sleep, Workouts, Profil, Körpermaße.
- Strava: Athlete Activities, Activity by ID.
- Die exakten Slug-Namen werden in T20.2/T20.3 gegen `GET /composio/tools?toolkit=…` festgestellt und hier nachgetragen. **Keine Schreib-Slugs.**
- *M20-Stand (16.12.2026, ohne Composio-Key, also ohne `GET /composio/tools`):*
  - Strava: `STRAVA_LIST_ATHLETE_ACTIVITIES` und `STRAVA_GET_ACTIVITY`, Version `20260422_01`, `mode: read` — aus der Composio-Doku (next.docs.composio.dev/toolkits/strava.md), **nicht** live geprüft. Gepinnt.
  - WHOOP: Composios öffentlicher Toolkit-Index nennt **kein** WHOOP-Toolkit. Der Connector ruft vorläufig `WHOOP_GET_SLEEP_COLLECTION`, `WHOOP_GET_RECOVERY_COLLECTION`, `WHOOP_GET_CYCLE_COLLECTION`, `WHOOP_GET_WORKOUT_COLLECTION` (nach WHOOP API v2), diese sind **nicht** gepinnt; Senses lehnt sie mit `403 not_allowed` ab, bis ein echter Key sie bestätigt. Offene Eigentümer-Entscheidung: E3 (WHOOP über Composio) ggf. auf direktes WHOOP-OAuth umstellen.

**Anzeige-Ableitung (UI, reine Rechnung)**
- Health liest die letzten 7 Tage aus `health_daily`. Bei mehreren Quellen am selben Tag gilt die Reihenfolge `garmin > whoop > import > manual`.
- Die Einzelzeile `health` (`id: "today"`) bleibt für die manuellen Felder (Wasser, Stimmung, Gewicht).

## §20 · Erste Schritte (M21)

**Fitness-Einrichtung**
- Befehl `fitness.setup { goal, sports[], days[], minutes, level, profile: { sex, age, h, weight }, act }`:
  - `goal ∈ build | endurance | lose | health`;
  - `days` ⊂ `0..6`;
  - `level ∈ beginner | intermediate | advanced`.
- Der Befehl schreibt **deterministisch**:
  - `fitness_profile` (`id: "me"`; `goal` wird auf `cut|maintain|bulk` abgebildet);
  - das Gewicht in `health.weight`;
  - `fitness_goals` (`id: "week"`). Die neue Funktion `weekly_goals(goal, sports, days, minutes, level, *, weight_kg, calories)` in `brain/src/tandem_brain/calc/training.py` rechnet:
    - `sessions = len(days)`, `min = len(days) × minutes`;
    - `km` und `vol` aus einer Tabelle, die im Test fixiert ist;
    - `protein` über `calc/nutrition.py` `macro_targets(calories=…, weight_kg=…)`.

    `calories` kommt vorher aus `tdee(...)` plus dem Zielaufschlag (`cut −400 / maintain 0 / bulk +300`, wie `ui/pages/fitness.js` `calc()`).
- Danach startet er den Agenten `fitness-coach` mit Skill `workout-plan`. Ergebnis ist eine Prepared-Karte `kind: "workout_plan"` mit `{ days: [{ day, sport, title, dur, ex? }] }`.
- Annehmen der Karte erzeugt:
  - einen `workout_template`;
  - je Tag ein geplantes `workout` (`done: 0`, `date` der laufenden Woche);
  - **eine weitere** Freigabekarte für die Kalenderblöcke. Kalendereinträge entstehen nie ohne eigene Freigabe.
- Fehlt ein Modell, bekommt die Karte einen festen Vorschlag aus `Skills/workout-plan/defaults.json`, gekennzeichnet als „Vorlage, nicht personalisiert“.

**Leerzustände:** Ein Bereich gilt als „neu“, solange er keine Daten hat:
- Fitness: kein `fitness_goals:week`;
- Health: kein `health_daily` und kein Gewicht;
- Finance: kein `invoice`, keine `subscription` und kein `finance_month` mit Umsatz.

Neue Bereiche zeigen den Einstieg aus M21 statt Kacheln mit 0-Werten.

## §21 · Agent-Status in der Sidebar (M19)

- Jede Agent-Zeile trägt `J.avatar`, ein Harness-Badge (Logo aus `ui/assets/logos/`, Fallback Monogramm) und einen Statuspunkt:
  - grau `idle`;
  - blau pulsierend `running`;
  - amber `waiting_approval`;
  - rot `error`.
- `Tandem` (main) bleibt oben angeheftet mit `MAIN`. Projekt-Agents zeigen zusätzlich das Projekt-Monogramm.
- Die Reihenfolge ist: main, dann laufende Agents, dann der Rest alphabetisch.
- Archivierte Agents stehen in einer einklappbaren Gruppe „Archived“ (Deckkraft .6), ohne Statuspunkt.
- Der Status kommt aus `agents.list`; das Brain sendet `changed {entity: "agent", id}` bei jedem Zustandswechsel eines Laufs.

## §22 · Karten & Updates (M23)

Design: `Steve/design/phase-3.html`, Screens 11 (Updates) und 12 (Karten-Katalog).

**Grundregel:** Eine **Freigabe-Karte** (`card`, Seite „Prepared for you“) ist nötig, sobald etwas den Mac verlässt, den Kalender oder Nutzerdateien ändert oder Rechte erweitert. Ein **Update** ist reine Information. Ein Update ändert nie etwas. Seine Folgeaktion legt immer eine Freigabe-Karte an oder öffnet eine Seite, sie führt nie selbst etwas aus.

**Speicher: die bestehende Entität `notification` wird erweitert, keine neue Tabelle.**
- `notification` (`001_init.sql:67`) hat schon `kind, title, body, time, go, thread, read` und speist die Glocke (`ui/core.js:422`, `J.notify`). Eine zweite Tabelle für fast dieselben Felder würde zwei Quellen für „was ist passiert“ erzeugen.
- Migration `007_updates.sql` (nur hinzufügend, STRICT, jede Spalte auch in `store_column`):
  - `area TEXT` (`fitness|health|finance|agents|system`, NULL = alte Benachrichtigung ohne Bereich);
  - `action TEXT CHECK (json_valid("action"))`: `{label, kind:"card"|"go", card_kind?, payload?, go?}`;
  - `created_at TEXT` (ISO-Zeit; `time` bleibt für die Anzeige HH:MM).
- Die Glocke zeigt weiter alle Einträge. Die Seite **Updates** zeigt die Einträge mit `area IS NOT NULL`.

**Kartentypen (Freigabe)**, neu in `ui/pages/ready.js` `kindLbl` und im Brain-Renderer:

| `kind` | Titel | Auslöser | Aktionen | Meilenstein |
|---|---|---|---|---|
| `workout_plan` | Wochenplan | Fitness-Einrichtung, Sonntags-Review | Annehmen · Bearbeiten · Verwerfen | M21 |
| `shift` (vorhanden) | Kalenderblöcke für Workouts | nach angenommenem Plan | Eintragen · Verwerfen | M21 |
| `plan_adjust` | Leichtere Einheit heute? | Recovery/Readiness unter der Schwelle | Übernehmen · Plan behalten | M23 |
| `folder_migration` | Ordner umbenennen | Brain-Start mit `_`-Ordnern | Umbenennen · Später | M17 |
| `subscription_add` | Abo erkannt | wiederkehrender Betrag in Beleg oder Mail | Eintragen · Ignorieren | M23 |
| `file` (vorhanden) | Beleg ablegen | Rechnung erkannt | Ablegen · Prüfen | – |
| `scope_grant` | Agent-Zugriff erweitern | Agent will außerhalb von `research/` schreiben | Einmal · Dauerhaft · Ablehnen | M19 |
| `harness_install` | CLI installieren | Agent mit fehlender CLI angelegt | Installieren · Abbrechen | M19 |
| `automation` (vorhanden) | Neue Automation | Muster-Vorschlag | Annehmen · Bearbeiten | – |

**Update-Arten** (`notification.kind`, mit `area`):

| `kind` | Bereich | Erzeuger | Folgeaktion |
|---|---|---|---|
| `recovery` | health | erster Wearable-Sync des Tages (§19) | bei Wert unter der Schwelle → Karte `plan_adjust` |
| `week_review` | fitness | Scheduler, So 20:00 | „Plan für nächste Woche“ → Karte `workout_plan` |
| `goal_reached` | fitness | Wochenziel erfüllt (Rechnung in `calc/training.py`) | – |
| `renewal` (vorhanden) | finance | 7 Tage vor Abo-Verlängerung | „Kündigen-Erinnerung“ → Karte `shift` |
| `month_summary` | finance | Scheduler, 1. des Monats | `go: finance` (Export) |
| `sync_failed` | system | 3 fehlgeschlagene Syncs in Folge (§19) | `go: apps` (neu verbinden) |
| `run_done` | agents | Lauf-Ende eines Agents | `go` auf die Ergebnisdatei |
| `day_synced` | health | jeder Sync | – · standardmäßig still: kein Toast, nur gezählt |

**Mission Control** zeigt die drei wichtigsten ungelesenen Updates. Sortiert wird nach Bereich (`system`, `health`, `fitness`, `finance`, `agents`), dann nach `created_at` absteigend. Die Sortierung liegt in einer reinen Funktion und hat einen Test.

**Befehle:**
- `updates.list {area?, unread_only?}` → Einträge.
- `updates.read {id}`, `updates.read_all {area?}`.
- **Projekt je Karte (Owner 15.12.2026):** `card.project TEXT` (Migration `004_automations_v2.sql`, §23). Prepared for you zeigt eine Blasen-Reihe: All, dann je Quelle, dann je Projekt mit offenen Karten. In Phase 3 setzen Skills, die das Projekt kennen (z. B. `postfach-ordnen`), das Feld. **Phase 4:** Der Tandem-Agent ordnet Karten proaktiv einem Projekt zu und liefert damit auch den Kontext.
- Prepared for you zeigt eine Karte auf einmal (Ghost-Karten dahinter, ‹ › und ← →), wie `ui/pages/ready.js`.
- **Umsetzung (M23):** Jeder Erzeuger schreibt unter einer festen Id (`upd_<art>-<schlüssel>`, z. B. `upd_recovery-2026-12-16`), deshalb legt ein zweiter Lauf (zweiter Sync, stündlicher Takt nach einem Neustart) keine zweite Zeile an. `week_review`, `month_summary`, `renewal` und `goal_reached` prüft ein stündlicher Scheduler-Takt (Route `updates`). `day_synced` ist eine Zeile je Quelle und Tag, gelesen gespeichert, mit Zähler im Text. `run_done` gilt nur für Agents außer `main` und führt in den Chat (`go: chat`), weil das Ergebnis dort steht. Die Karte einer Folgeaktion hat die Id `upd-<update-id>`. Genehmigt: `plan_adjust` halbiert die Dauer der heutigen Einheit (mind. 10 min), `subscription_add` legt das Abo an, `shift` mit `tool: updates.reminder` trägt die Erinnerung am Vortag ein. Die Karte `workout_plan` aus dem Wochen-Review trägt `fields.week` (Montag der nächsten Woche).
- `updates.act {id}`: führt `action` aus. Bei `kind:"card"` legt der Befehl eine Karte mit `card_kind` und `payload` an und gibt deren `id` zurück, bei `kind:"go"` gibt er nur das Ziel zurück. Ein zweiter Aufruf legt keine zweite Karte an (idempotent über `notification.id`).

## §23 · Automations v2 (M18)

Owner-Entscheidung 15.12.2026: vollständig in Phase 3. Design: `Steve/design/stage-mode.html#auto`.

**Migration `004_automations_v2.sql`** (nur hinzufügend, STRICT, jede Spalte auch in `store_column`):
- `automation`: `project TEXT`, `category TEXT NOT NULL DEFAULT 'system'`, `model TEXT`;
  - dazu für §18/T19.6 (16.12., weil 004 die einzige Migration vor M19 ist): `agent TEXT` (Agent-ID, der die Automation gehört; NULL = Tandem) und `paused_by_archive INTEGER NOT NULL DEFAULT 0` (vom Archivieren pausiert; Restore schaltet nur diese wieder an);
  - bestehende Zeilen: `category = 'mail'` bei `tk = 'mail'`, sonst `system`; `model` NULL heißt „Standard wie vor Phase 3“;
- `automation_suggestion`: `project TEXT`, `category TEXT`;
- `card`: `project TEXT` (§22).

**Migration `005_automation_run_link.sql`** (nur hinzufügend, STRICT, jede Spalte auch in `store_column`):
- `automation_run`: `automation TEXT` (Automation-ID), `run TEXT` (Harness-Run-ID für wartende Läufe nach Neustart oder Umbenennung).

**Felder**
- `category ∈ mail | fitness | health | finance | projects | system`. Standard aus dem Trigger, vom Nutzer änderbar.
- `project`: Projekt-ID oder NULL. **Der Ordner ist der Sandbox-Scope:** lesen im Projekt, schreiben nur nach `<Projekt>/research/`, `sources/` immer `deny`. `box` wird daraus abgeleitet.
- `model`: `provider:model` oder `code` (Lauf ohne Modell, z. B. Wearable-Sync). Geprüft gegen `models.list`; fehlt es zur Laufzeit → Lauf schlägt sichtbar fehl, kein Ersatzmodell.
- `ap` (Freigabestufe) bleibt und wird in der Zeile angezeigt.

**Befehle**
- `automation.create {name, trigger, action, approval, category, project?, model}` → `{id}`; Fehler `bad_args`, `model_unavailable`, `unknown_project`.
- `automation.toggle {id, on}`, `automation.run_now {id}` (legt einen `automation_run` an).
- `automation_suggestion.accept {id, project?}` / `.dismiss {id}` (Muster wird nicht erneut vorgeschlagen).
- `automation.list {category?, project?, q?}` für Filter und Suche.

**Phase 4:** Der Tandem-Agent schlägt Automations proaktiv vor und bereitet ihre Karten vor.

