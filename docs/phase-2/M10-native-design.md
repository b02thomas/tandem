# M10 · Native Tandem Designsprache

Branch: `feat/m10-native-design` · Visuelle Trennung: **Tandem-Ring** (Produktlogo) vs. **LED-Globus** (Desktop-Assistent).

## Tickets

- [x] **T10.1 Eigenes macOS-App-Icon & Asset-Pipeline aus dem Tandem-Ring**
  - Do:
    - Erzeuge aus dem Tandem-Logo (`ui/motion/index.js:16`, Ring mit blauem Punkt) saubere Vektor-/PNG-Assets in allen benötigten Größen (`icon.icns`, `icon.ico`, `32x32`, `128x128`, `256x256`, `512x512`, `1024x1024`, Menüleisten-Template-Icon monochrome).
    - Ersetze das alte Jarvis-Icon in `desktop/icons/` und die DMG-Hintergrund-/Installer-Assets (`desktop/dmg/`).
  - Done when: Hash-Vergleich bestätigt, dass keines der Icons in `desktop/icons/` mehr mit dem alten Jarvis-Icon identisch ist; Dock, Finder, Menüleiste und DMG zeigen den Tandem-Ring.

- [x] **T10.2 Desktop-Orb durch den Tandem LED-Globus ersetzen**
  - Do:
    - Ersetze den türkisen Jarvis-Orb im Overlay (`ui/overlay/`) durch den LED-Globus aus unserem Design-System.
    - Übernehme Farbe, Größe und Bewegungsstil direkt aus den gespeicherten Onboarding-/Settings-Einstellungen (`settings.get`).
    - Einheitliche visuelle Zustände für `idle`, `listening`, `thinking`, `executing`, `speaking`.
  - Done when: Änderungen an Farbe/Größe in den Einstellungen aktualisieren den Desktop-LED-Globus live ohne Neustart; Screenshot-Vergleich gegen den Prototyp dokumentiert.

- [x] **T10.3 Sprechblase, Ask-Bar und Statusanzeigen im Tandem-Design**
  - Do:
    - Gestalte Sprechblase, Eingabeleiste (Ask-Bar), Genehmigungs-Hinweise und Status-Pills im Overlay (`ui/overlay/panel/`) mit Geist-Tokens (`ui/app.css`, Dark/Light-Theme) neu – keine pixelartige Jarvis-Optik mehr.
  - Done when: Overlay-UI besteht Playwright-/Screenshot-Prüfung in Dark- und Light-Mode ohne horizontales Überlaufen oder abgeschnittene Texte.

## Gate M10
Alle 4 Suites + `./scripts/build.sh dev` grün. Native Screenshots von Dock, Menüleiste, LED-Globus und Sprechblase in `docs/phase-2/shots/`. Code-Guardian Diff-Review grün.
