# M12 · Onboarding, Einstellungen & Modell-Rollen

Branch: `feat/m12-onboarding-settings` · Contracts: §11, §13.

## Tickets

- [x] **T12.1 Einheitliche Tastenkürzel (Single Source of Truth)**
  - Do:
    - `settings.json` (`hotkeys`) als einzige Quelle für `talk`, `type`, `area`, `workspace`.
    - Onboarding (`ui/onboarding/`), Settings (`ui/pages/settings.js`), Overlay und Rust-Hotkey-Registrierung lesen alle aus derselben Konfiguration – die Abweichungen (`⌃⌥` vs `⌥⌘`, `⌥⌘` vs `⌥⇧`, `⌃⌥+Drag` vs `⌃⌘+Drag`) sind vollständig beseitigt.
    - Ändert der Nutzer ein Kürzel in den Einstellungen, wird es live neu registriert.
  - Done when: Automatisierter Test prüft, dass Onboarding, Settings und Rust-Registrierung identische Belegungen anzeigen und eine Änderung ohne Neustart greift.

- [x] **T12.2 Konfigurierbare Modell-Rollen (inkl. kleiner Modelle für Hintergrund-Jobs)**
  - Do:
    - Erweitere `brain/src/tandem_brain/models_settings.py` und `ui/pages/models.js` um die Rollen `chat`, `voice`, `heartbeat`, `dreaming`, `fast` (§13).
    - Jede Rolle bietet nur die tatsächlich verbundenen/verfügbaren Modelle des Nutzers (Claude Login, ChatGPT Login, Gemini, OpenRouter, Ollama …) mit sauberem Fallback auf `chat` bei Ausfall.
    - Heartbeat (`main.py`) und Dreaming (`memory/`) nutzen zwingend ihre jeweilige Rollen-Konfiguration statt das teure Main-Modell.
  - Done when: pytest beweist getrennte Modell-Auswahl für `chat` vs. `heartbeat` vs. `dreaming` inkl. Fallback-Notify; UI-Test speichert und lädt alle Rollen.

- [x] **T12.3 Echte Login-, Mikrofon- und Berechtigungs-Checks im Onboarding**
  - Do:
    - ChatGPT-Login (Browser + Localhost-Callback) und Claude-Login (Claude Code OAuth) im Onboarding + Settings vollständig verifizieren (inkl. Status-Anzeige, Fehlertext und Abbruch).
    - Mikrofon-Pegelanzeige und macOS-Berechtigungen (Mikrofon, Bedienungshilfen, Bildschirmaufnahme) direkt im Onboarding testbar machen – keine simulierten Erfolgsmeldungen.
  - Done when: Onboarding-UI-Test prüft echte Status-Rückmeldungen bei Erfolg/Fehler; Live-Protokoll für Claude- & ChatGPT-Login in `LOG.md`.

- [x] **T12.4 Alte Setup-Oberfläche (`ui/onboarding-legacy/`) vollständig entfernen**
  - Do:
    - Entferne `ui/onboarding-legacy/` und alle Verweise darauf in `scripts/build.sh` und `desktop/src/`.
  - Done when: `rg "onboarding-legacy"` liefert 0 Treffer; frischer Start öffnet ausschließlich das neue Tandem-Onboarding.

## Gate M12
Alle 4 Suites + `./scripts/build.sh dev` grün. Code-Guardian Diff-Review grün.
