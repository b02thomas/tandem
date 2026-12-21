# M32 · Voice Studio, Stimmen-Auswahl & Deutsche Füllwörter

**Ziel:** Tandem bekommt eine erstklassige, vielfältige Stimmen-Auswahl (Cloud + kostenlos lokal auf Apple Silicon) mit Probehören direkt in den Settings, natürlichen **deutschen & englischen Füllwörtern (Beats)** bei langsamen Tools sowie stabiler Sprach-Verbindung zum Persistent Agent — und wird am Ende vollständig End-to-End getestet.

**Auslöser (Code-Audit vom 21.12.2026 & Notchling-Auswertung):**
- Im `senses`-Backend existieren bereits **30 Gemini-Stimmen** (`senses/gemini.mjs:29`), **Fish Audio** (`Drama 3`, `S2.1 Pro`, eigene Voice-IDs) und **VoiceStudio** — aber die Tandem-UI (`ui/pages/models.js`) zeigt keinen Stimmen-Picker und kein Probehören!
- Die Wartesätze („Beats“) in `senses/speaker.mjs:42` sind aktuell rein Englisch (*„One sec.“*, *„Okie-dokie.“*).
- Notchling zeigt, wie **Kokoro-82M-ONNX (Apache 2.0)** lokal auf Apple Silicon kostenlose, sehr natürliche Stimmen in ~1 s liefert (plus optional lokales Voice-Cloning via Chatterbox Turbo).

---

## Tickets

### [x] T32.1 · Neue „Voice & Stimmen“-Einstellungsseite mit Probehören
- **Dateien:** `ui/pages/settings.js` (oder neue Unterseite/Tab `voice`), `ui/pages/models.js`, `senses/sidekick.mjs`, `brain/src/tandem_brain/main.py`
- **Aufgabe:**
  - Eigener Bereich **Settings → Voice & Stimmen** mit:
    - **Modus:** `Gemini Live` (Echtzeit-Telefonat) vs. `Classic (STT + Chat + TTS)` (funktioniert mit Claude, ChatGPT, Ollama & jedem TTS-Provider).
    - **TTS-Provider-Auswahl:** `Gemini TTS` (30 Stimmen), `OpenAI TTS`, `Fish Audio`, `ElevenLabs`, `Kokoro Lokal (Offline)`, `macOS Systemstimmen`.
    - **Stimmen-Katalog mit Filter** (Sprache: Deutsch / Englisch / Mehrsprachig; Stil: Warm, Ruhig, Klar, Energisch) + **1-Klick-Probehören-Button** (spielt einen kurzen Satz in der gewählten Stimme ab).
    - **Regler:** Sprechtempo (`0.8×–1.4×`), Sprach-Sperre (`Auto` / `Deutsch` / `English`), **Barge-In-Empfindlichkeit** (wie leicht man der Stimme ins Wort fallen kann) und **Eigene Voice-ID** (für Fish Audio / ElevenLabs).
    - Sichere API-Key-Eingabe (Keychain) direkt für Fish Audio & ElevenLabs (OpenAI & Gemini teilen sich optional die vorhandenen Model-Keys).
- **Akzeptanzkriterien:**
  - Alle 30 Gemini-Stimmen sowie weitere Provider-Stimmen sind in der UI wählbar, lassen sich probehören und bleiben nach Neustart gespeichert.

### [x] T32.2 · Neue TTS-Provider: OpenAI TTS, ElevenLabs, Kokoro-82M (lokal) & macOS Enhanced
- **Dateien:** `senses/speaker.mjs`, `senses/openai-tts.mjs` (neu), `senses/elevenlabs.mjs` (neu), `senses/kokoro.mjs` (neu), `senses/macos-tts.mjs` (neu)
- **Aufgabe:**
  - **OpenAI TTS (`gpt-4o-mini-tts`):** 11 Stimmen (*Alloy, Ash, Ballad, Coral, Echo, Fable, Onyx, Nova, Sage, Shimmer, Verse*) inkl. deutscher Stil-Instruktion und Streaming-PCM — nutzt direkt den bestehenden OpenAI-Key.
  - **ElevenLabs (BYOK):** Streaming-TTS mit Stimmen-Abruf (`/v1/voices`), sodass eigene & geklonte Stimmen aus dem ElevenLabs-Account automatisch erscheinen.
  - **Kokoro-82M-ONNX (lokal, kostenlos, Apache 2.0 — inspiriert von Notchling):** Läuft lokal auf dem Mac ohne API-Key, konfigurierbare Stimme + Tempo + Pitch; automatischer Fallback auf macOS-Systemstimmen (`say -v` inkl. Enhanced/Premium-Stimmen wie `Anna` / `Martin` / `Daniel`), solange das lokale Modell lädt oder offline ist.
  - **Optional (Power-User):** Lokales Voice-Cloning-Profil (z. B. Chatterbox / VoiceStudio) per Pfad/Endpoint anbindbar.
- **Akzeptanzkriterien:**
  - Jeder konfigurierte Provider liefert sauberes Audio im selben `speaker.mjs`-Pipeline-Format; bei Fehler oder fehlendem Key sauberer Fallback statt Stille oder Absturz.

### [x] T32.3 · Deutsche & englische Füllwörter („Beats“) + Sprach-Synchronisation
- **Dateien:** `senses/speaker.mjs`, `senses/livebrain.mjs`, `senses/sidekick.mjs`
- **Aufgabe:**
  - Sprachabhängige Beat-Listen (`BEATS_DE`, `BEATS_EN`), z. B. für Deutsch:
    - *„Einen Moment…“*, *„Ich schau kurz nach…“*, *„Alles klar, Sekunde…“*, *„Bin dran…“*, *„Gleich da…“*, *„Ich prüfe das kurz…“*, *„Verstanden, einen Augenblick…“*
  - Automatische Auswahl anhand von `speechLang` (oder erkannter Sprache des letzten Nutzer-Turns) — nie wieder englisches *„Okie-dokie“* in einem deutschen Gespräch!
  - Caching gerenderter Beats pro `(provider, voice, lang)` in `~/Tandem/Data/beats/`, damit Füllwörter mit **< 50 ms Latenz** starten, sobald ein langsames Tool (Mail, Web, Screen, Subagent) losläuft.
  - Im Gemini-Live-Prompt (`LIVE_GUIDANCE`) kurze deutsche Bestätigungs-Signale vor Tool-Aufrufen verstärken.
- **Akzeptanzkriterien:**
  - Bei deutschem Sprachbefehl mit langsamem Tool spielt innerhalb < 300 ms ein deutsches Füllwort in derselben Stimme; danach folgt nahtlos die echte Antwort.

### [x] T32.4 · Voice ↔ Persistent-Thread-Sync & End-to-End Voice-Verifikation
- **Dateien:** `brain/src/tandem_brain/voice.py`, `senses/livecall.mjs`, `senses/test/voice-providers.test.mjs` (neu)
- **Aufgabe:**
  - Sprach-Turns (sowohl Classic als auch Gemini Live) schreiben in den aktiven Persistent Thread (M30) statt isoliert verloren zu gehen, sodass eine Folgefrage per Text direkt an das Gesprochene anknüpfen kann.
  - Automatisierte Tests für alle TTS-Provider (Streaming, Fallback, deutsche Beats, Tempo/Pitch, Barge-In-Unterbrechung).
  - **Live-Test-Checkliste auf deinem Mac:**
    1. Probehören von mind. 3 verschiedenen Stimmen (z. B. Gemini, OpenAI, Kokoro/macOS) in `Settings → Voice & Stimmen`.
    2. Deutscher Sprachbefehl mit langsamem Tool → deutsches Füllwort hörbar → Antwort korrekt → im Chat-Thread gespeichert.
    3. Ins-Wort-Fallen (Barge-In) stoppt die laufende Sprachausgabe sofort.
- **Akzeptanzkriterien:**
  - Alle neuen Node- & Python-Voice-Tests grün + Live-Verifikation mit echtem Audio-Output bestanden.
