# M40 · Event-Trigger-Bus, Deep Research, Mac-Alltags-Tools & PWA Web-Push

**Ziel:** Proaktive Hintergrund-Automationen auf reale Ereignisse (nicht nur starre Uhrzeiten), professionelle Web-Recherche, native Mac-Alltags-Tools und mobile Push-Hinweise über die bestehende Tailscale-PWA.

---

## Tickets

### [ ] T40.1 · Event-Trigger-Bus & `~/Downloads`-Ordner-Wächter
- **Dateien:** `brain/src/tandem_brain/scheduler/__init__.py`, `brain/src/tandem_brain/watchers.py` (neu), `brain/src/tandem_brain/main.py`
- **Aufgabe:**
  - Verdrahtung von `scheduler.on(...)` für reale Events:
    - **Pre-Meeting (15 Min. vor Termin):** Automatischer Kontext-Check aus Mails + Projektordner → kompaktes Briefing in `Updates`.
    - **Rechnungs-Eingang (Mail mit PDF-Anhang):** Betrag/Fälligkeit extrahieren → Ablage- & Buchungs-Card in *Prepared for you*.
    - **Ordner-Wächter (`~/Downloads` / konfigurierbarer Eingangsordner):** Neue PDF/DOCX/XLSX-Dateien erkennen, sinnvoll umbenennen und Einsortierung in den passenden Projektordner vorschlagen (per Approval-Card).
    - **Subagent fertig/fehlgeschlagen:** Main-Agent fasst Ergebnis kurz zusammen und postet nur relevante Hintergrund-Runs in `Updates`.

### [ ] T40.2 · Deep-Research-Stack (Tavily / Exa / Firecrawl BYOK) & Async Dossiers
- **Dateien:** `brain/src/tandem_brain/tools/web.py`, `brain/src/tandem_brain/tools/schemas/web.*.json`, `ui/pages/models.js`
- **Aufgabe:**
  - Optionale BYOK-Anbindung für **Tavily**, **Exa** oder **Firecrawl** (mit automatischem Fallback auf lokalen Fetch), sodass JS-Seiten und tiefere Web-Recherchen zuverlässig funktionieren.
  - Dedizierter Deep-Research-Workflow, der Quellen sammelt, zitiert und fertige Dossiers (Markdown/PDF) in `<Projekt>/research/` bzw. `deliverables/` ablegt.

### [ ] T40.3 · Native Mac-Alltags-Tools & lokaler Meeting-Notetaker
- **Dateien:** `brain/src/tandem_brain/tools/mac_tools.py` (neu), `brain/src/tandem_brain/tools/registry.py`
- **Aufgabe:**
  - Lokale Mac-Tools mit sauberer Freigabe: `clipboard.read` / `clipboard.write`, `apple_notes.search` / `apple_notes.create`, `reminders.list` / `reminders.create`.
  - Lokaler Meeting-Notetaker (Mikrofon/System-Audio → Transkript → Zusammenfassung + Aufgaben + Follow-up-Mail-Entwurf im Projektordner, ohne externen Meeting-Bot).

### [ ] T40.4 · Tailscale-PWA Web-Push & 1-Tap-Sprachmemo auf dem iPhone
- **Dateien:** `brain/src/tandem_brain/companion.py`, `ui/manifest.json`, `ui/sw.js` (neu)
- **Aufgabe:**
  - Web-Push-Benachrichtigungen über die bestehende Tailscale-PWA für wichtige Events (Morning Brief bereit, High-Priority-Mail, fertiger Newsletter/Subagent) — kein externer Telegram-/WhatsApp-Bot nötig.
  - Schneller 1-Tap-Sprach-Button auf dem mobilen Startscreen für kurze Sprachaufträge unterwegs.
