# M35 · Fitness-Schema-Fix, DB-Cleanup & README-Bereinigung

**Priorität:** P0 · Schritt 1 in Phase 8  
**Bezug:** Entscheidungsfragen #3 & #7

## Ziel
Bestehende Daten-/Schema-Fehler in Fitness schließen und die veralteten Open-Source-Einstiegslinks in `README.md` korrigieren.

## Aufgaben
- [ ] **T35.1 `log_workout.exercises`-Schema angleichen**
  - Datei: `brain/src/tandem_brain/tools/schemas/log_workout.json`
  - Aktuell: `items: { "type": "object", "additionalProperties": true }`
  - Ziel: Tupel-Array `[name, sets, reps, kg, rpe?, prev?]` passend zu `ui/pages/fitness.js` und `brain/src/tandem_brain/fitness.py`.
  - In `registry.py` Eingaben sauber validieren/normalisieren (und lesbare Fehlermeldung bei falschem Format liefern).
- [ ] **T35.2 Einmaliger DB-Cleanup für Altlasten**
  - CLI-Befehl / Helper (z. B. `tandem fitness cleanup --dry-run` / `--apply`):
    - Entfernt 0-Minuten-Ruhetage (`Rest day`, `Ruhetag`, `no time/workout`).
    - Führt doppelte Workouts auf demselben `date` + `sport` + normalisiertem Titel zusammen (behält `done: true` Einträge).
    - Markiert oder ordnet alte Workouts ohne `date` sauber zu, damit sie nicht mehr in jeder Woche auftauchen.
- [ ] **T35.3 `README.md` & Repo-Links bereinigen**
  - Veraltete Links zu `EricTechPro/jarvis` in `get.sh`, `get.ps1` und `git clone` aktualisieren (Origin-Hinweis im Credits-Abschnitt behalten).
  - Große lokale Release-Zips im Parent-Ordner prüfen / aus `.gitignore`/Release-Prozess heraushalten.

## Akzeptanzkriterien
- `log_workout` erzeugt Kraft-Workouts, die in `fitness.js` Volumen & Tabelle korrekt anzeigen.
- `cleanup --dry-run` zeigt exakt die betroffenen Duplikate/Ruhetage ohne etwas zu löschen; `--apply` bereinigt idempotent.
- Alle bestehenden Tests in `brain/tests/test_tools.py` und `brain/tests/test_phase3_m21_fitness.py` bleiben grün.
