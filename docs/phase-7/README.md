# Tandem · Phase 7 Implementierungsplan: Persistent Agent, Computer-Use 2.0, Voice Studio, Dokumente & Tandem CLI

Phase 7 baut direkt auf den abgeschlossenen Meilensteinen M24–M29 (Phase 6) auf und adressiert alle Ergebnisse aus der vertieften Code-Analyse, dem Live-Computer-Use-Audit vom 21.12.2026 sowie der Auswertung von [Souravdey777/notchling](https://github.com/Souravdey777/notchling) (MIT).

**Kernziele von Phase 7:**
1. **Echter Persistent Agent (LangChain-/Deep-Agents-Prinzip):** Keine Ein-Nachricht-Amnesie mehr — dauerhafte Threads pro Agent, automatische `MemoryMiddleware`, intelligentes LLM-Dreaming und proaktiver Heartbeat.
2. **Computer-Use 2.0:** Zuverlässige macOS-Bedienung über repariertes `tandem-hands`, `screen.windows` + `screen.screenshot`, vollständige Maus-/Tastaturaktionen, Closed-Loop-Verifikation, Stage-Browser-DOM-Tools und bewährte Patterns aus **Notchling** (Fast-Path, Constant-Cost-Screenshots, Fast→Strong-Escalation, Loop-Schutz, globales `Esc×2`).
3. **Voice Studio & Stimmen-Vielfalt:** Freischaltung aller 30 Gemini-Stimmen + Fish Audio + OpenAI TTS + ElevenLabs + lokales **Kokoro-82M-ONNX** (offline, kostenlos, Apple Silicon) + macOS-Stimmen, **deutsche & englische Füllwörter (Beats)**, Probehören-UI und vollständiger End-to-End-Voice-Test.
4. **Dokumente (PDF, DOCX, XLSX, PPTX) im Chat & Projektordner:** Lesen, Erstellen, Speichern im Projektordner + visuelle Chat-Karten und Stage-Vorschau — siehe interaktive Vorschau [m33-documents-preview.html](m33-documents-preview.html).
5. **Tandem CLI & Betriebssicherheit:** Vollständige `tandem` CLI für Agent-Spawning, Worktree-Diff/Merge und Thread-Erzeugung direkt am Agenten + Token-/Loop-Limits, Audit-Log und macOS-Permissions-Assistent.

---

## Bewertung: Was übernehmen wir aus `Souravdey777/notchling` (MIT)?

Tandem besitzt mit **Rust/Tauri + Swift (`tandem-hands` & `tandem-voice`) + LangGraph/DeepAgents** bereits das mächtigere Fundament als Notchlings Electron/Three.js-App. Dennoch lösen **6 konkrete Patterns** aus Notchling genau unsere aktuellen Lücken:

| Bereich | Notchling-Ansatz (MIT) | Nutzen für Tandem | Ziel-Meilenstein |
|---|---|---|---|
| **Computer Use** | **Zero-LLM Fast-Path** für triviale Kommandos (*„öffne Safari“*, *„scroll runter“*, *„nächster Tab“*) | Sofortige Reaktion (<100 ms), 0 Token-Kosten | **M31** |
| **Computer Use** | **Constant-Cost Step-Loop:** höchstens 1 aktueller Screenshot pro Schritt (0 wenn AX reicht), alte Screenshots nie wieder senden & sofort löschen | Schritt 20 kostet genauso wenig wie Schritt 1, mehr Privatsphäre | **M31** |
| **Computer Use** | **Fast → Strong Model Escalation** (bei 2 Fehlversuchen/Stall automatisch stärkeres Modell) + **Loop-Erkennung & 30-Step/5-Min-Cap** | Deutlich höhere Erfolgsquote ohne Kostenexplosion | **M31** |
| **Computer Use** | **Globales `Esc×2` (Notstopp) & `Return`/`Esc` für Freigaben** + 1-Klick-Link in macOS-Berechtigungen | Sichere Steuerung aus jeder App heraus | **M31 / M34** |
| **Computer Use** | **Prompt-Injection-Markierung** für Bildschirm-Texte + harte Sperre für Passwort-Manager & Keychain | Schutz vor bösartigem Text auf Webseiten/Mails | **M31** |
| **Voice / TTS** | **Kokoro-82M-ONNX (Apache 2.0, lokal)** + optional **Chatterbox Turbo** lokales Voice-Cloning + macOS Enhanced-Fallback | Natürliche, kostenlose Offline-Stimmen ohne API-Key | **M32** |

---

## Meilensteine Phase 7

| # | Datei | Fokus | Priorität |
|---|---|---|---|
| **M30** | [M30-persistent-agent-and-threads.md](M30-persistent-agent-and-threads.md) | Persistent Agent: dauerhafte `thread_id`, Multi-Thread pro Agent, `MemoryMiddleware`, LLM-Dreaming & proaktiver Heartbeat | P0 |
| **M31** | [M31-computer-use-2.0.md](M31-computer-use-2.0.md) | Computer-Use 2.0: `resolveWin`-Fix, `screen.windows`/`screenshot`, `hotkey`/`drag`/`wait`, Closed-Loop, Notchling-Patterns & Stage-Browser-DOM-Tools | P0 |
| **M32** | [M32-voice-studio-and-voices.md](M32-voice-studio-and-voices.md) | Voice Studio: 30 Gemini-Stimmen, OpenAI TTS, Fish Audio, ElevenLabs, Kokoro-82M lokal, deutsche/englische Füllwörter (Beats), Probehören & Voice-Tests | P0 |
| **M33** | [M33-documents-and-project-workspace.md](M33-documents-and-project-workspace.md) | Dokumente (**PDF, DOCX, XLSX, PPTX**) erstellen/lesen & im Projektordner speichern + Chat-/Stage-Vorschau ([HTML-Mockup](m33-documents-preview.html)) + Worktree-Diff/Merge-UI | P1 |
| **M34** | [M34-tandem-cli-and-reliability.md](M34-tandem-cli-and-reliability.md) | `tandem` CLI (`agent spawn/list/run/diff/merge` + `thread new/list/send`) + Token-/Loop-Limits, Audit-Log & macOS-Permissions-Check | P1 |

---

## Ausblick Phase 8 (danach: Projekt-Ordner-Kontext über `tandem` CLI)

Sobald M30–M34 stabil laufen, folgt **Phase 8 (M35)** gezielt für noch besseren Projekt-Kontext über die `tandem` CLI:
- `tandem context index --project <slug>` / `tandem context pack --budget 8000` (intelligente Zusammenfassung von Projekt-Ordnern, `CONTEXT.md`, `sources/`-Quellenverzeichnis, offenen Aufgaben & letzten Änderungen)
- Automatische Kontext-Injektion für gespawnte CLI-Agenten (Claude Code / Codex / Gemini CLI) direkt beim Start eines Projekt-Threads
- Benchmark-Testreihe: Vergleich der Antwortqualität mit vs. ohne `tandem context` auf echten Projektordnern.
