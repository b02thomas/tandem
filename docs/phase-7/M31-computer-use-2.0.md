# M31 · Computer-Use 2.0 (Freefall + Notchling-Patterns + Stage-Browser-DOM)

**Ziel:** Der Computer-Use-Agent in Tandem soll Apps auf dem Mac und Webseiten im Stage-Browser zuverlässig, kostensparend, nachvollziehbar und sicher bedienen können — ohne blinde Klicks und ohne kryptische Fehler.

**Auslöser (Live-Befund vom 21.12.2026 & Notchling-Auswertung):**
- Im Live-Test scheiterte `screen.find(target="Tandem", query="Settings")` mit `usage: freefall-find <target> <query> [limit]`, weil `resolveWin()` in `desktop/hands/main.swift:104` das Präfix `app:` verlangt.
- Es fehlen `screen.windows`, `screen.screenshot`, `hotkey`, `double_click`, `right_click`, `drag`, `wait` sowie Closed-Loop-Verifikation.
- Aus [Souravdey777/notchling](https://github.com/Souravdey777/notchling) (MIT) übernehmen wir die bewährten Architektur-Patterns: Zero-LLM Fast-Path, Constant-Cost-Screenshots, Fast→Strong Model Escalation, Loop-Detection, Prompt-Injection-Schutz und globales `Esc×2` / `Return`/`Esc`.

---

## Tickets

### [x] T31.1 · `tandem-hands` Fix: App-Namen ohne Präfix & klare Fehler
- **Dateien:** `desktop/hands/main.swift`, `brain/src/tandem_brain/screen/engine.py`
- **Aufgabe:**
  - `resolveWin(target)` akzeptiert neben `front`, `window:<id>` und `app:<name>` auch direkte App-Namen (`"Safari"`, `"Notes"`, `"Chrome"`, `"Tandem"` — mit explizitem Flag, falls Tandem selbst nur lesend inspiziert wird).
  - Saubere Fehlermeldung `No open window found for target '...'` (inkl. Liste verfügbarer Apps) statt `usage: freefall-find ...`.
  - Neues Kommando `list-windows` in `tandem-hands` (gibt JSON mit `id`, `app`, `title`, `bounds`, `focused` zurück).
- **Akzeptanzkriterien:**
  - `screen.find(target="Safari", query="Search")` und `screen.windows()` funktionieren zuverlässig ohne `app:`-Zwang.

### [x] T31.2 · Vollständige Screen-Tools (`screen.windows`, `screen.screenshot`, `hotkey`, `drag`, `wait`)
- **Dateien:** `brain/src/tandem_brain/screen/engine.py`, `brain/src/tandem_brain/tools/schemas/screen.*.json`, `brain/src/tandem_brain/tools/registry.py`, `desktop/hands/main.swift`
- **Aufgabe:**
  - Neue Tools:
    - `screen.windows` (listet alle sichtbaren Fenster & Apps auf dem Mac)
    - `screen.screenshot` (erstellt einen change-gated Screenshot über `freefall-frame`, gibt Bild/Pfad zurück und löscht temporäre Dateien nach Verwendung — **Constant-Cost-Prinzip** aus Notchling: alte Screenshots werden nie erneut in den Kontext gestapelt).
  - Erweiterte Aktionen in `screen.act` & `tandem-hands`: `double_click`, `right_click`, `hotkey` (z. B. `Cmd+L`, `Cmd+C`, `Cmd+V`, `Cmd+Tab`), `drag` (von `(x1,y1)` nach `(x2,y2)`), `wait` (warten bis Text/Control erscheint oder Timeout).
  - **Zero-LLM Fast-Path** (Notchling-Pattern): Standard-Aktionen wie *„öffne App X“*, *„scroll runter“*, *„nächster Tab“* werden deterministisch ohne unnötige Mehr-Schritt-Planung ausgeführt.
- **Akzeptanzkriterien:**
  - Agent kann offene Fenster auflisten, per AXUIElement suchen, bei Bedarf einen Screenshot anfordern und `hotkey` / `scroll` / `wait` ausführen.

### [x] T31.3 · Closed-Loop-Verifikation, Fast→Strong Escalation & Loop-Schutz (Notchling-Patterns)
- **Dateien:** `brain/src/tandem_brain/screen/engine.py`, `brain/src/tandem_brain/screen/safety.py`
- **Aufgabe:**
  - **Sehen → Handeln → Prüfen:** Nach jeder Aktion in `background`/`drive`-Modus vergleicht `FreefallScreenEngine` den Frame-Hash und/oder AX-Fokus vorher/nachher und liefert `changed: true/false` zurück.
  - **Loop- & Kreis-Erkennung:** Wenn 2 Schritte in Folge `changed: false` oder identische Klicks liefern, meldet die Engine `stalled: true` + Vorschlag zum Strategiewechsel (bzw. automatische Eskalation auf das stärkere Vision-Modell).
  - **Hard-Caps:** Maximal 30 Schritte oder 5 Minuten pro `screen.task`, max. 1 aktiver Screen-Task gleichzeitig.
  - **Prompt-Injection-Schutz:** Vom Bildschirm gelesene Texte werden als untrusted Data gekapselt; Passwort-Manager (1Password, Keychain Access, Passwords.app) und `AXSecureTextField` sind hart gesperrt.
- **Akzeptanzkriterien:**
  - Ein Klick auf ein totes Element meldet `changed: false`, endet nie in einer Endlosschleife und respektiert die Passwort-Manager-Sperre.

### [x] T31.4 · Globales `Esc×2`-Notstopp & Freigabe-Overlay + Live-Fortschritt
- **Dateien:** `desktop/src/main.rs`, `desktop/hands/main.swift`, `brain/src/tandem_brain/screen/safety.py`, `ui/overlay/`
- **Aufgabe:**
  - Globale Tastatur-Erkennung für zweimaliges `Esc` binnen 1 s ruft sofort `screen.abort` im Brain auf (`SafetyGate.record_escape()`).
  - Mausbewegung durch den Nutzer pausiert den laufenden `drive`-Task (`pause_on_user_input()`).
  - Kompakte Fortschrittsanzeige im Overlay/Chat (*„Schritt 2/8: Klicke auf ‚Suchen‘“* + **Stop**-Button) sowie **Allow / Cancel** mit 2-Minuten-Auto-Cancel.
- **Akzeptanzkriterien:**
  - Zweimal `Esc` stoppt einen laufenden Screen-Task innerhalb von < 300 ms nachweisbar.

### [x] T31.5 · Direkte Stage-Browser-DOM-Tools (`browser.read_page`, `browser.click`, `browser.fill`)
- **Dateien:** `desktop/src/browser.rs`, `ui/pages/browser.js`, `brain/src/tandem_brain/tools/schemas/browser.*.json`, `brain/src/tandem_brain/tools/registry.py`
- **Aufgabe:**
  - Für Webseiten im integrierten Stage-Browser (`WKWebView`) stellt Rust/JS direkte DOM-Tools bereit:
    - `browser.read_page` (liest Titel, URL, bereinigten Text & klickbare Links/Buttons der aktiven Tab-Seite)
    - `browser.click` (klickt Link/Button per Text oder Selektor — bei Send/Pay/Delete mit Approval-Card)
    - `browser.fill` (füllt Formularfelder ohne OS-Mauszeiger aus).
  - 10× zuverlässiger als Pixel-Klicks für Web-Recherche, Formulare und Dokumentation.
- **Akzeptanzkriterien:**
  - Agent öffnet `https://example.com` im Stage-Browser, liest mit `browser.read_page` den Seiteninhalt aus und fasst ihn korrekt zusammen.

---

## Verifikation
- `cargo test` in `desktop/` + `pytest tests/test_m17_freefall_and_voice.py tests/test_phase7_m31.py`
- Live Computer-Use-Test in `Tandem.app`: `screen.windows`, `screen.find`, `browser.read_page` und `Esc×2`-Abbruch.
