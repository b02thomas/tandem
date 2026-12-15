# M21 · Erste Schritte: Fitness, Health, Finance

Branch: `feat/m21-first-run` · Contracts: §20 · Entscheidung: A1 · baut auf M20 auf (Uhr verbinden).

## Ziel
Wer Fitness, Health & Sleep oder Finance & Admin zum ersten Mal öffnet, sieht keine leeren Kacheln mit 0-Werten. Er sieht einen kurzen, geführten Einstieg, der danach verschwindet und sich jederzeit neu öffnen lässt.

## Tickets

- [ ] **T21.1 Ziel-Rechnung im Code**
  - Do: `weekly_goals(goal, sports, days, minutes, level, *, weight_kg, calories)` in `brain/src/tandem_brain/calc/training.py`, Ergebnis `{sessions, km, vol, min, protein}`. `calories` kommt vorher aus `calc/nutrition.py` `tdee(...)` plus Zielaufschlag (§20).
    - `sessions = len(days)` und `min = len(days) × minutes`.
    - `km` und `vol` kommen aus einer Tabelle je `goal × level`, nur für Sportarten, die auswählt sind (Lauf/Rad/Schwimmen → km, Kraft → vol).
    - `protein` kommt aus `calc/nutrition.py` `macro_targets(calories=…, weight_kg=…)`. Diese Funktion verlangt beide Werte als Keyword-Argumente.
  - Done when: pytest fixiert die Tabelle (je Ziel und Stufe ein Fall plus Grenzfälle: 0 Tage, nur Mobility).

- [ ] **T21.2 Fitness-Einrichtung (Karte auf der leeren Seite)**
  - Do: In `ui/pages/fitness.js` ersetzt eine mehrstufige Karte den Leerzustand „Plan your week“. Fortschritt oben, Zurück/Weiter, jeder Schritt einzeln überspringbar bis auf Ziel und Tage.
    1. **Ziel:** Muskelaufbau · Ausdauer · Abnehmen · Gesundheit.
    2. **Sportarten:** Mehrfachauswahl aus `SPORTS`.
    3. **Trainingstage:** Mo–So zum Antippen, dazu Minuten pro Einheit (30/45/60/90).
    4. **Erfahrung:** Einsteiger · Fortgeschritten · Erfahren.
    5. **Profil:** Geschlecht, Alter, Größe, Gewicht, Alltagsaktivität.
    6. **Uhr verbinden:** Garmin · WHOOP · Strava · Später. Öffnet den M20-Flow und kehrt danach zurück.

    Abschluss ruft `fitness.setup` (§20). Die Seite zeigt dann die Wochenziele und den Hinweis „Dein Plan wird vorbereitet – du findest ihn unter Prepared for you“. Header-Aktion „Ziele & Plan neu einrichten“ in den Templates & goals.
  - Done when: Playwright auf frischem Workspace (Fake-Adapter): alle sechs Schritte, Ziele stehen in der Woche, Zurück behält Eingaben, „Später“ bei der Uhr funktioniert.

- [ ] **T21.3 Wochenplan vom Fitness Coach (Prepared-Karte)**
  - Do:
    - `fitness.setup` startet den Agenten aus `Agents/templates/fitness-coach` (wird beim ersten Mal nach `Agents/fitness-coach/` kopiert) mit Skill `Skills/workout-plan`.
    - Der Skill bekommt die Antworten und gibt **nur** JSON nach §20 zurück; ein Schema-Check im Brain verwirft Ungültiges.
    - Die Karte `workout_plan` (Renderer in `ui/pages/ready.js`) zeigt die Woche als Tagesleiste. Editieren ist möglich (Tag verschieben, Einheit tauschen).
    - Annehmen erzeugt Vorlage und geplante Workouts sowie eine **zweite** Karte für die Kalenderblöcke.
    - Ohne Modell: Fallback `Skills/workout-plan/defaults.json`, gekennzeichnet.
  - Done when: pytest mit Fake-Modell:
    - gültiges JSON → Karte;
    - ungültiges → Fallback und Hinweis;
    - Annehmen → `workout_template` und N `workout` mit `date` dieser Woche, Kalenderkarte offen (kein Kalendereintrag ohne deren Freigabe).

- [ ] **T21.4 Health-Einstieg**
  - Do: `ui/pages/health.js`-Leerzustand: drei Wege als Kacheln, nämlich **Uhr verbinden** (M20-Flow), **Datei importieren** (Dialog `himport`) und **Manuell erfassen** (Gewicht, Schlaf, Wasser). Dazu Schlafziel (Stunden) und Zielbettzeit, gespeichert als Settings und von der Schlafkonsistenz genutzt statt der festen `23:15 ± 30 min`.
  - Done when: Playwright: frischer Workspace → drei Wege sichtbar; Schlafziel 8 h und Bettzeit 22:45 gesetzt → Grafik nutzt diese Werte; nach einem manuellen Eintrag erscheint die volle Ansicht.

- [ ] **T21.5 Finance-Einstieg**
  - Do: In `ui/pages/finance.js` steht bei „neu“ (§20) eine Checkliste statt KPI-Reihe und leerer Tabelle. Jeder Punkt hakt sich selbst ab, sobald die Bedingung erfüllt ist:
    1. **Belege automatisch erfassen:** Gmail/Outlook verbunden (Link zu Settings → Inbox sources), erfüllt bei ≥1 Mail-Quelle.
    2. **Ersten Beleg hinzufügen:** Dialog Invoice, erfüllt bei ≥1 `invoice`.
    3. **Kontoauszug importieren:** Dialog Bank CSV, erfüllt bei ≥1 `finance_month` mit Umsatz.
    4. **Abos eintragen:** erfüllt bei ≥1 `subscription`.
    5. **Steuer-Kategorien prüfen:** erfüllt, wenn der Nutzer sie einmal geöffnet hat.

    Die KPI-Kacheln erscheinen, sobald 2. oder 3. erfüllt ist; die Checkliste bleibt einklappbar, bis alle fünf erledigt sind.
  - Done when: Playwright: frischer Workspace → Checkliste, keine `0,00 €`-Kacheln; Beleg anlegen → Punkt 2 abgehakt, KPIs sichtbar.

- [ ] **T21.6 Texte & Sprache**
  - Do: Alle neuen Texte in der App-Sprache (derzeit Englisch in `ui/pages`), ohne Fachbegriffe wie BMR in Überschriften. Die Formel bleibt im Detail sichtbar.
  - Done when: `design-beweis`-Probe auf den drei Einstiegen (Kontrast, Fokus, Zielgrößen) ohne Befund; Screenshots in `docs/phase-3/shots/`.
