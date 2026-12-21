# M27 · Integrierter Stage-Browser, Screen-Agent & CLI-Approvals

Priorität: **P1** · baut auf M24 auf

## Ziel
Der integrierte Tandem-Browser rendert echte Webseiten zuverlässig (kein schwarzer Kasten), der Agent kann Seiten öffnen und lesen, der Freefall Screen-Agent erzeugt bei riskanten Aktionen echte Approval-Cards, und auch CLI-Agenten (Claude Code / Codex / Gemini CLI) können sicher Freigaben per Approval-Card anfordern statt alle schreibenden Tools zu verlieren.

---

## Tickets

- [x] **T27.1 Nativen Stage-Browser-Webview-Render-Bug beheben**
  - **Problem:** Im Live-Computer-Use-Test öffnete `Browser` das `<dialog class="stage-browser">`, nach Eingabe von `https://example.com` + Klick auf `Go` blieb die Inhaltsfläche jedoch komplett dunkel/leer. Ursache prüfen: (a) Top-Layer-`<dialog>` vs. natives macOS-Child-`WKWebView` Z-Ordering/Koordinaten (Retina/Titlebar-Offset), (b) ob `browser_navigate` einen Fehler wirft, der von `.catch(() => {})` in `ui/pages/browser.js:62` still verschluckt wird!
  - **Dateien:** `desktop/src/browser.rs`, `ui/pages/browser.js`, `ui/app.css`
  - **Do:**
    - Stilles `.catch(() => {})` in `invokeNative()` entfernen und Fehler sichtbar in der Browser-UI + Console melden.
    - Koordinaten/Bounds-Berechnung (`viewportBounds()`) und Sichtbarkeit des Child-Webviews auf macOS (WKWebView Z-Order über dem Haupt-Webview, kein Verdecken durch Modal-Backdrop) verifizieren und reparieren.
    - Sicherstellen, dass Schließen (`Esc ×`), Tab-Wechsel, Fenster-Resize und Seitenwechsel das native Child-Webview immer sauber verstecken/mitführen.
  - **Done when:**
    - Live-Computer-Use-Test in `Tandem.app`: `Browser` öffnen → `https://example.com` laden → Screenshot zeigt klar den gerenderten Inhalt von *Example Domain*; `Esc ×` schließt sauber ohne hängenden Webview.

- [x] **T27.2 `stage.open` & `browser.read_page` für den Agenten zuverlässig verdrahten**
  - **Problem:** Beim Prompt *„Open google in the integrated browser inside tandem“* antwortete Tandem im Live-Chat: *„the browser action was rejected as an invalid plan“*. Zudem kann der Agent aktuell nur öffnen, aber keinen Seiteninhalt aus dem offenen Browser-Tab lesen.
  - **Dateien:** `brain/src/tandem_brain/tools/registry.py`, `brain/src/tandem_brain/tools/schemas/stage.open.json`, `desktop/src/browser.rs`, `ui/pages/browser.js`
  - **Do:**
    - Ursache für *„invalid plan“* (Schema-/Parameter-Validierung oder Verwechslung mit `screen.act`) in `stage.open` & System-Prompt beheben, sodass der Agent für „öffne im integrierten Browser“ zuverlässig `stage.open(mode="browser", url=...)` aufruft.
    - Neues Read-only-Tool `browser.read_page()` (extrahiert Titel, aktuelle URL und gekürzten sichtbaren Text des aktiven Tandem-Browser-Tabs über ein Tauri-Command, strikt ohne Passwortfelder).
  - **Done when:**
    - Live-Test in `Tandem.app`: Chat-Prompt *„Öffne https://example.com im integrierten Browser“* öffnet den Stage-Browser mit geladener Seite ohne Fehlermeldung.

- [x] **T27.3 `FreefallScreenEngine` mit `Cards` & klarem Permission-Status verbinden**
  - **Problem:** In `brain/src/tandem_brain/tools/registry.py:21` wird `_SCREEN_ENGINE = FreefallScreenEngine()` auf Modul-Ebene **ohne `cards`** instanziiert. Wenn `screen.act` eine Approval-Card erstellen will (`screen/engine.py:124`), ist `self.cards` immer `None`. Außerdem scheitert `tandem-hands` still oder unverständlich, wenn macOS-Bedienungshilfen fehlen.
  - **Dateien:** `brain/src/tandem_brain/tools/registry.py`, `brain/src/tandem_brain/main.py`, `brain/src/tandem_brain/screen/engine.py`
  - **Do:**
    - `FreefallScreenEngine` in `compose_modules()` mit dem echten `cards`-Objekt (und `cards.prepare(...)`-Signatur passend zu `Cards.prepare(dict)`) verdrahten — Achtung: aktuell ruft `engine.py:125` `self.cards.prepare(kind=..., title=...)` mit Keyword-Args auf, `Cards.prepare` erwartet aber ein `dict`! Diesen Signatur-Bug ebenfalls fixen.
    - Bei fehlender Accessibility-Permission eine klare strukturierte Meldung + Direktlink zu macOS-Systemeinstellungen zurückgeben.
  - **Done when:**
    - `pytest`: Riskanter `screen.act`-Aufruf erzeugt eine echte Approval-Card im Store (kein TypeError, kein `cards is None`).

- [x] **T27.4 CLI-Approval-Transport (MCP-Pause + Approval-Card für Claude Code / Codex / Gemini CLI)**
  - **Problem:** In `brain/src/tandem_brain/harness/runner.py:311-314` werden alle Tools aus `config/approvals.md` für CLI-Harnesses komplett gestrichen (`names = names - approvals`), weil CLI-Tools bisher keinen Approval-Interrupt über MCP hatten.
  - **Dateien:** `brain/src/tandem_brain/harness/runner.py`, `brain/src/tandem_brain/server/mcp.py` (bzw. MCP-Tool-Wrapper), `brain/src/tandem_brain/cards/ask_bridge.py`
  - **Do:**
    - Für MCP-Tool-Aufrufe von CLI-Runs, deren Tool in `approvals` steht:
      - Der MCP-Handler legt eine echte `Approval-Card` im Status `open` an, setzt den Run-Status auf `waiting` und wartet asynchron (per `asyncio.Event` mit Timeout) auf deine Entscheidung (`approve` / `reject` / `edit`) in `Prepared for you`.
      - Nach „Freigeben“ läuft der MCP-Tool-Call sauber durch und gibt das Ergebnis an die CLI zurück; nach „Ablehnen“ erhält die CLI eine klare Ablehnungs-Antwort.
    - Damit können auch Claude Code, Codex und Gemini CLI sicher `mail_send`, `fs_delete`, `shell.run` oder `git.commit` mit deiner Freigabe nutzen.
  - **Done when:**
    - `pytest` (Fake-CLI über `/mcp`): Aufruf eines Approval-Tools erzeugt eine offene Approval-Card, blockiert bis `cards.approve` und liefert danach das Tool-Ergebnis (bzw. Ablehnung bei `cards.dismiss`).
