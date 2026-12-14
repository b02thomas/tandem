# M13b · Build-Schlankheit, Signierung & Release-Pipeline

Branch: `feat/m13b-build-hygiene` · Ziel: Workspace von **~11 GB → < 2 GB**, `Tandem.app` von **322 MB → < 220 MB**, schnelle Dev-Builds und stabile Signierung.

## Tickets

- [ ] **T13b.1 Workspace-Ballast & Rust-Dev-Profile optimieren**
  - Do:
    - Entferne den auf macOS ungenutzten Windows/Linux-Build-Cache (`tandem/desktop/voice-win/target/`, −623 MB) und schließe ihn in `.gitignore` aus.
    - Füge in `tandem/desktop/Cargo.toml` ein `[profile.dev]` mit `debug = "line-tables-only"` (oder `debug = 0` für Dependencies via `[profile.dev.package."*"] debug = false`) hinzu → reduziert `desktop/target/debug` von ~3,3 GB auf < 1 GB.
    - Nach Abschluss von M13: Dokumentiere/bereinige den alten `jarvis/`-Referenzordner (−3,5 GB, außerhalb des `tandem/`-Git-Repos, nach kurzer Bestätigung durch den Owner).
  - Done when: Frischer `./scripts/build.sh dev` erzeugt `< 1,2 GB` in `desktop/target/debug` (Messung in `LOG.md`).

- [ ] **T13b.2 Python-Bundle prunen & Staging-Duplikate in `build.sh` aufräumen**
  - Do:
    - In `scripts/bundle-brain.sh`: Schließe ungenutzte Stdlib-Teile (`test/`, `idlelib/`, `tkinter/`, `turtledemo/`, `ensurepip/`, `pydoc_data/`, `*.pyc`, `tests/` in `site-packages`) aus dem gebündelten `brain-runtime` aus und verifiziere den Smoke-Test (`python3.13 -IB`) danach.
    - In `scripts/build.sh`: Räume temporäre Staging-Kopien (`desktop/dist/brain-runtime/`) nach erfolgreichem `cargo tauri build` auf, sodass Python nicht 5× auf der Platte liegt.
  - Done when: `Tandem.app` liegt unter **220 MB** (DMG unter **80 MB**), isolierter Start mit `PATH=/usr/bin:/bin` bleibt grün und startet in < 7 s.

- [ ] **T13b.3 Stabile lokale Signierung & GitHub-Release-Workflow**
  - Do:
    - Dokumentiere/automatisiere ein Skript (`scripts/setup-signing.sh`) zum Einrichten eines lokalen `Tandem Self-Signed` Code-Signing-Zertifikats (falls kein `Developer ID Application` vorhanden), damit macOS Mikrofon-/Accessibility-Rechte über Rebuilds hinweg behält.
    - Ergänze einen GitHub-Actions-Release-Workflow (`.github/workflows/release.yml`) für manuell getriggerte Tags (`v*`), der die macOS-DMG + Updater-Manifest (`latest.json` für `tauri-plugin-updater`) baut und als Draft-Release hochlädt.
  - Done when: Lokaler Release-Build signiert mit stabiler Identität (`codesign -dvv` geprüft); GitHub-Workflow validiert syntaktisch (`actionlint` / YAML-Check).

## Gate M13b
Alle 4 Suites + `./scripts/build.sh` (Release) grün. Vorher/Nachher-Größenvergleich (Workspace, `Tandem.app`, `.dmg`) in `docs/phase-2/LOG.md`. Code-Guardian Diff-Review grün.
