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
