# M17 · Ordner ohne Unterstrich (Fundament)

Branch: `feat/m17-folder-rename` · Contracts: §17 · Entscheidung: E2.

## Grundprinzipien
- **Nutzerdaten werden nie still umbenannt.** Die Migration zeigt eine Liste und braucht eine Freigabe.
- **Schutz darf nicht an der Migration hängen.** `sources/` und jedes übrige `_raw/` sind immer schreibgeschützt.
- Ein Konflikt (alter und neuer Ordner existieren beide) wird gemeldet, nie zusammengeführt.

## Tickets

- [ ] **T17.1 Neue Default-Namen überall, wo Ordner entstehen**
  - Do:
    - `senses/secondbrain.mjs` LOCATIONS: `raw → name 'sources'` (Label „Sources (originals)“, `also: ['_raw', 'raw']`), `context → 'context'` (`also: ['_context', 'wiki']`), `research → 'research'` (`also: ['_research']`).
    - `brain/src/tandem_brain/workspace/onboarding.py`: Gerüst (`for child in (...)`, ca. Z. 230), Kinder-Mapping (ca. Z. 388–390), Ignore-Liste (ca. Z. 304) und `lock`-Ableitung (`rel.startswith("sources/") or rel.startswith("_raw/")`, ca. Z. 318/339).
    - `ui/pages/projects.js`: `scaffold`, `addRaw → addSource`, Dialoge `project`/`folder`/`note`, Leerzustand und Hinweise „Folder rules“, PRD-Texte.
    - `ui/pages/finance.js`: Ablage `Admin & Finanzen/sources/<YYYY-MM>/`, Monat aus dem echten Datum statt `2026-12`; Export nach `research/exports/`.
    - `ui/pages/settings.js` (Safety-Zeile), `ui/pages/inbox.js` (PRD-Text).
    - Templates: `templates/workspace/AGENTS.md`, `CONTEXT.md:7-8` (`_config/`), `Skills/inbox-reply/SKILL.md`, `Workflows/inbox-triage/02-context/STAGE.md`, `evals/scenarios/05-raw-readonly.json` (Name), weitere Treffer von `rg -n "_context|_research|_raw|_config" templates`.
    - Vom Kalt-Review gefundene weitere Stellen (alle mitziehen):
      - **UI:** `ui/overlay/panel/panel.js:1004-1006,1445` (Second-Brain-Einstellungen), `ui/onboarding/onboarding.js:207`, `ui/pages/automations.js:51`, `ui/pages/home.js:55`, `ui/pages/fitness.js:107`.
      - **Fake-Daten:** `ui/adapters/fake-data.js` (28 Zeilen), `ui/adapters/fake.js:15`.
      - **Brain:** `brain/src/tandem_brain/evals/runner.py:39-40,80-85`; `workspace/onboarding.py:236-237` (Gerüst-Text) und `:249` (`_SKIP_PROJECT_DIRS`).
      - **Kommentare und Docstrings:** `senses/tools.mjs:262-263`, `senses/brainclient.mjs:29`, `senses/livebrain.mjs:134`, `brain/src/tandem_brain/cli.py:7`.
      - **Tests:** `ui/test/live.mjs:86,166`, `ui/test/check.spec.mjs:31`, `ui/test/m10-overlay.mjs:78`, `ui/test/m11-overlay-sync.mjs:62`.
  - Done when (korrigiert 15.12. nach Kalt-Review, die alte Suche zählte `auth_config`, `voice_config` usw. mit):
    - `rg -n "(^|[^A-Za-z0-9.])_(context|research|raw|config|templates)\b" senses ui brain/src desktop/src templates README.md PRIVACY.md --glob '!**/node_modules/**' --glob '!**/.venv/**' --glob '!**/target/**' --glob '!**/dist/**'` trifft nur Legacy-Lesepfade, den Schreibschutz und Migrationscode;
    - `find senses ui brain/src desktop/src templates -type d -name '_*'` trifft keinen alten Ordner;
    - ein Legacy-Lesepfad zählt nur, wenn daneben der neue Name gelesen wird (stille Leser: `senses/sidekick.mjs` `models.toml`, `workspace/__init__.py` `_signature`, `triage/score.py`, `icm.py`). Die Restliste steht in `LOG.md`.

- [ ] **T17.2 `~/Tandem/config/` statt `_config/`**
  - Do:
    - Rust `desktop/src/workspace.rs` (`root.join("_config")`, 2 Stellen);
    - Python `models_settings.py`, `voice.py`, `icm.py` (Liste der Kontextdateien), `harness/runner.py` (`approvals.md`), `main.py` (Owner-Check), `workspace/onboarding.py` (Owner-Datei);
    - `ui/pages/models.js` (Kommentar/Text), `templates/workspace/_config → templates/workspace/config`.
    - Lesen fällt auf `_config/` zurück, solange `config/` fehlt.
  - Done when: `cargo test` und pytest grün; ein frischer Workspace (`./scripts/build.sh dev`, App-Start mit `TANDEM_DATA_DIR=<tmp>`; die Shell liest `TANDEM_HOME` nicht) enthält `config/` und kein `_config/`.

- [ ] **T17.3 Schreibschutz für `sources/` und `_raw/`**
  - Do:
    - `senses/safety.mjs`: read-only folders = gesetzter raw-Ort **plus** `sources` und `_raw` je Projekt, ohne Rücksicht auf Groß- und Kleinschreibung (die Logik für exFAT/NTFS bleibt).
    - `brain/src/tandem_brain/harness/adapters/deepagents.py` (ca. Z. 105–118): Deny-Pfade `**/sources/**` und `**/_raw/**`.
    - `brain/src/tandem_brain/workspace/__init__.py:208-209` (Scope-Schreibprüfung) und `brain/src/tandem_brain/connectors/local_files.py:49-77` (`write`): beide Namen ablehnen.
    - Eval `05` prüft beide Namen.
  - Done when: senses-Test schreibt per `write_file` und `run_command` in `X/sources/a.txt` und `X/_raw/a.txt` → beide abgelehnt; pytest für deepagents-Permissions, `Scope._resolve(..., writing=True)` und `LocalFilesConnector.write` mit beiden Namen; `evals` Szenario 05 grün.

- [ ] **T17.4 `Agents/templates/` und reservierte Namen**
  - Do:
    - `templates/workspace/Agents/_templates → Agents/templates`;
    - `RESERVED_AGENT_DIRS = {"templates", "_templates", "runs"}` (`workspace/__init__.py:22`);
    - Filter in `senses/agents.mjs:258`;
    - Template-Leser (`rg -n "_templates" brain senses ui`).
  - Done when: `agents.create { name: "Templates" }` → `bad_args`; Vorlagen erscheinen weiter im Dialog „From template“; `agents.list` listet `templates` nicht als Agent.

- [ ] **T17.5 Migration mit Freigabe-Karte**
  - Do: `workspace.migrate_folders.plan` und `.prepare` nach §17, Kartentyp `folder_migration` in `brain/src/tandem_brain/cards/` (Renderer in `ui/pages/ready.js`). Die Karte zeigt:
    - die Liste der Umbenennungen, gruppiert nach `~/Tandem` und Second Brain;
    - die Konflikte;
    - die Diffs der `AGENTS.md`.

    Art `root_slot` (Ergänzung 15.12.): Ein gespeicherter Second-Brain-Ort, dessen Ordnername noch der alte Standardname ist (`_raw`, `_context`, `_research`), gilt als Standard und wird mit umbenannt; `secondBrain` in `Data/settings.json` und in `setting` wird in derselben Freigabe umgeschrieben. Andere Namen hat der Nutzer gesetzt, sie bleiben unberührt.

    Beim Brain-Start einmal `plan`; liefert er Einträge, wird eine Karte vorbereitet, aber nicht wiederholt, solange die Liste gleich bleibt (Hash in `setting`).
  - Done when: pytest auf einer Kopie mit `_context/_research/_raw/_config/_templates`:
    - Lauf 1 → Karte;
    - Freigabe → alles umbenannt und `AGENTS.md` ersetzt;
    - Lauf 2 → `plan` leer;
    - Konfliktfall (`_raw` und `sources` existieren) → nur gemeldet, beide Ordner unverändert;
    - Ablehnung → nichts verändert.

## Risiken
- Ein Second Brain auf iCloud oder Netzlaufwerk: `os.rename` kann scheitern. Dann wird der Eintrag als Fehler auf der Karte gemeldet und der Rest läuft weiter (kein Abbruch mitten in der Liste ohne Bericht).
- Externe Tools (Obsidian-Links auf `_context/...`) brechen. Die Karte weist darauf hin; Tandem schreibt keine fremden Dateien um, nur die gelisteten `AGENTS.md`.
