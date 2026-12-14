# Phase 2 Contracts (Erweiterung zu `docs/phase-1/CONTRACTS.md`)

Alle Verträge aus `docs/phase-1/CONTRACTS.md` gelten weiter. Dieses Dokument definiert die neuen Schnittstellen für Phase 2. Änderungen werden immer im selben Commit hier nachgezogen und in `LOG.md` begründet.

## §10 · Zentrale Benutzeridentität (M9)

- Quelle der Wahrheit: `~/Tandem/_config/owner.md` + `store.settings_get()` (`ownerName`, `ownerInitials`, `workspaceTitle`, `secondBrainRoot`).
- `hello` und `workspace.profile` liefern:
  ```json
  {
    "name": "Benedikt",
    "initials": "BT",
    "workspaceTitle": "Benedikt OS",
    "secondBrainRoot": "~/Desktop/Benedikt/Projekte"
  }
  ```
- Keine UI-Datei (`ui/core.js`, `ui/pages/*.js`) darf statische Beispielnamen (`Alex`, `AB`, `8 Projekte`, `3 Agenten`) enthalten. Leere Zustände zeigen neutrale Platzhalter (`0 Projekte`, Initialen aus dem echten Namen).

## §11 · Einheitliche Hotkey-Konfiguration (M12)

- Eine einzige Datenquelle in `settings.json` (`hotkeys`) → vom Rust-Shell-Layer registriert und über `settings.get` an Onboarding, Settings und Overlay ausgeliefert:
  - `talk` (Push-to-Talk / Voice)
  - `type` (Ask Bar / Schreiben)
  - `area` (Bereich auswählen + Drag)
  - `workspace` (Workspace öffnen/verstecken)
- Onboarding und Settings dürfen niemals hartkodierte Tastenkombinationen anzeigen.

## §12 · Voice ↔ Brain Protokoll (M11)

- **Gemini Live Modus:** `senses/live.mjs` baut den System-Prompt aus `GET /voice/context` (vom Brain: `AGENTS.md` + `_config/voice.md` + `Memory/AGENTS.md` + aktive Seite).
  - Tool-Calls aus Gemini Live gehen an `POST /voice/tool` auf dem Brain (mit Launch-Token), inkl. `tandem.delegate(task)` für Aufgaben, die auf dem konfigurierten Hauptmodell (Claude/ChatGPT/Ollama) laufen sollen.
  - Abgeschlossene Voice-Turns (User-Transkript + Assistant-Antwort) werden über `POST /voice/turn` in den `main`-Chat-Verlauf (`entity: "message"`) geschrieben.
- **Claude/ChatGPT/Ollama Voice Modus:** `tandem-voice` (Parakeet STT) → Text direkt an `chat.send { agent: "main", text, via: "voice" }` → Antwort-Stream als Overlay-Event (`voice.state`: `listening | thinking | executing | speaking | idle`).
- **Einheitliche Zustände:** Sowohl der LED-Globus als auch die Workspace-Statusanzeige abonnieren `voice.state` und `run`-Events.

## §13 · Konfigurierbare Modell-Rollen (M12)

- `models.roles` / `models.set_role` unterstützen die Rollen:
  - `chat` (Hauptgespräch / komplexe Aufgaben)
  - `voice` (`gemini-live` oder `parakeet+chat`)
  - `heartbeat` (stündlicher Goal-Check – empfohlen: kleines/lokales Modell)
  - `dreaming` (nächtliche Memory-Konsolidierung)
  - `fast` (Kurz-Zusammenfassungen, Workflow-Hilfsschritte)
- Fällt eine Rolle aus (Key entfernt / Ollama offline), fällt das Brain deterministisch auf `chat` zurück und sendet ein `notify`-Event.

## §14 · Composio BYOK & Multi-Account (M14)

- **BYOK:** Der Composio-API-Key gehört dem jeweiligen Nutzer (`POST /keys/set { id: "composio", value }`, gespeichert im macOS Keychain via `senses/secrets.mjs`, Antwort liefert nur `last4`).
- **Senses-Routen:**
  - `POST /composio/link { toolkit, alias }` → ruft Composio v3.1 mit `allow_multiple: true` auf und liefert `{ redirect_url, request_id }`. `redirect_url` läuft durch `senses/safety.mjs` vor dem Öffnen im Browser.
  - `GET /composio/link/:id` → Status (`INITIATED | ACTIVE | FAILED`) + `connected_account_id` (`ca_...`).
  - `GET /composio/accounts` · `DELETE /composio/accounts/:id`.
  - `POST /composio/execute { slug, account, user_id, arguments, grant? }` → nur Slugs aus `senses/composio-slugs.json`; jeder Write/Send-Slug verlangt ein einmaliges `grant`-Token, das `brain` erst nach `cards.decide(id, "send")` ausstellt.
- **Priorisierte Toolkits:** `outlook`, `gmail`, `googlecalendar`, `outlookcalendar`, `googledrive`, `onedrive`.

## §15 · Tandem CLI & Ordner-Agents (M16)

- Binär-/Entry-Command `tandem` (dünner Client gegen das laufende lokale Brain auf `127.0.0.1` oder Offline-Reader auf `~/Tandem/`):
  - `tandem context [--project <slug>] [--json]` → gibt zusammengesetzten ICM-Kontext (`AGENTS.md`, `_config/`, `Memory/AGENTS.md`, ggf. `Projekte/<slug>/_context/`) aus.
  - `tandem memory search <query>` · `tandem memory note <text> --source <src>`
  - `tandem ask <agent> <prompt>` → startet einen regulären Run über das Brain (gleiche Approval-Card-Pflicht!).
- **Sicherheit:** Keine externen Aktionen ohne Approval-Card. `_raw/` bleibt für jeden Agent und jedes CLI-Tool strikt read-only.

## §16 · Phase-3-Kompatibilität (Tailscale / Web / Handy)

- Alle normalen Workspace-Seiten (`ui/pages/*.js`) kommunizieren ausschließlich über `ui/brain.js` (WebSocket).
- Desktop-exklusive Tauri-Aufrufe (z. B. `workspace_hide`, native Dateidialoge) sind hinter Feature-Checks (`if (globalThis.__TAURI__)`) gekapselt, damit `dist/workspace/` in Phase 3 unverändert über `tailscale serve` im Browser oder als iOS-PWA laufen kann.
