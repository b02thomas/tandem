# M36 · Orca-like Coding (`cd <Ordner>`), Paket-Installationen & macOS-Sandbox

**Ziel:** Claude Code, Codex CLI und der Tandem Agent können direkt aus der Tandem-App heraus wie in Orca oder im Terminal in einem ausgewählten Projekt- oder Code-Ordner arbeiten (`cd <Ordner>`), Code schreiben, Tests ausführen und bei Bedarf Pakete/Tools (z. B. `git`, `brew`, `npm`, `pip`, `uv`) sauber nach Freigabe installieren — optional geschützt durch eine echte **macOS-OS-Sandbox (`sandbox-exec`) + Git-Worktree**.

---

## Tickets

### [ ] T36.1 · Projektordner = `cd <Ordner>` für Claude Code, Codex CLI & Tandem Agent
- **Dateien:** `brain/src/tandem_brain/harness/adapters/cli.py`, `brain/src/tandem_brain/harness/runner.py`, `brain/src/tandem_brain/agents.py`, `ui/pages/projects.js`, `ui/pages/chat.js`
- **Aufgabe:**
  - Neuer Agent-/Ordner-Modus **`Coding / Ordner-Modus`** (neben dem bisherigen Read-Only-Research-Modus):
    - Startest du einen Agenten (Claude Code, Codex CLI, Gemini CLI oder Tandem Deep Agent) aus einem **Projektordner** heraus (oder wählst den Ordner im Dialog / per `tandem agent spawn --folder`), wird `cwd` direkt auf diesen Zielordner gesetzt — genau wie `cd <Ordner>` im Terminal!
    - Schreibrechte gelten für den gesamten gewählten Ordner (bzw. seinen Git-Worktree); **`sources/` bleibt weiterhin strikt schreibgeschützt**.
    - Auf der Seite **Projekte** gibt es einen schnellen Button **`Code mit Agent`** (startet direkt einen Thread/Agenten mit `cwd` = aktueller Projekt- oder Unterordner).
    - Für Claude Code & Codex im Coding-Modus werden Datei- und Terminal-Operationen sauber über den gewählten Ordner-Scope (+ Worktree-Diff/Merge-UI aus M33) ausgeführt.
- **Akzeptanzkriterien:**
  - In `Projekte` gewählter Ordner → Agent führt `pwd` aus und steht direkt in diesem Ordner (bzw. dessen Git-Worktree); geschriebener Code landet real im Ordner und lässt sich per Diff/Merge übernehmen.

### [ ] T36.2 · 3-Stufen-Safety für Shell & Paket-Installationen (`git`, `brew`, `npm`, `pip`, `uv`)
- **Dateien:** `brain/src/tandem_brain/tools/shell.py`, `brain/src/tandem_brain/harness/runner.py`, `brain/src/tandem_brain/cards/__init__.py`
- **Aufgabe:**
  - Klassifizierung jedes Shell-Befehls in 3 klare Sicherheitsstufen:
    1. **Stufe 1 — Auto-erlaubt (im erlaubten Ordner):** Lesen, Status, Builds, Tests & Linter (`ls`, `rg`, `cat`, `git status/diff/log`, `pytest`, `npm test`, `cargo test`, `uv run`).
    2. **Stufe 2 — Explizite Approval-Card (mit exaktem Befehl & Ziel):** Paket-/Tool-Installationen & Remote-Git-Aktionen (`brew install git`, `npm install ...`, `pip install ...`, `uv add ...`, `git push`, `xcode-select --install`). Die Approval-Card zeigt exakt den Befehl, das Arbeitsverzeichnis und was installiert wird → 1 Klick zum Freigeben oder Ablehnen.
    3. **Stufe 3 — Immer hart gesperrt:** `sudo`, destruktive Löschbefehle außerhalb des Ordners (`rm -rf /`, `rm -rf ~`), Keychain/`.ssh`/`.aws`-Zugriff, ungeprüftes `curl | bash`.
  - Jede freigegebene Installation wird im **Audit-Log** (M34) protokolliert.
- **Akzeptanzkriterien:**
  - `pytest` läuft ohne Reibung durch; `brew install ripgrep` oder `npm install lodash` erzeugt eine klare Approval-Card und führt den Befehl erst nach Freigabe aus; `sudo ...` und `cat ~/.ssh/id_rsa` bleiben hart geblockt.

### [ ] T36.3 · Wählbare OS-Sandbox beim Agent-Start (`Worktree + Seatbelt`, `Worktree`, `Direct`)
- **Dateien:** `brain/src/tandem_brain/tools/shell.py`, `brain/src/tandem_brain/harness/sandbox.py` (neu), `brain/src/tandem_brain/harness/adapters/cli.py`, `ui/pages/chat.js`, `brain/src/tandem_brain/cli.py`
- **Aufgabe:**
  - Neues Feld **Sandbox-Modus** im *New Agent*-Dialog und in `tandem agent spawn --sandbox seatbelt|worktree|direct`:
    - **`Seatbelt + Worktree` (Empfohlen für Code):** Isolierter Git-Worktree **plus** macOS `sandbox-exec` (Seatbelt-Profil): OS-Kernel erlaubt Schreibzugriffe ausschließlich im Worktree + `/tmp`, blockt Lesen von `~/.ssh`, `~/.aws`, Keychains und fremden Ordnern; Netzwerk nur wenn im Agent explizit aktiviert.
    - **`Worktree`:** Isolierter Git-Branch/Worktree ohne `sandbox-exec` (z. B. wenn globale Paket-Manager wie `brew` nötig sind).
    - **`Direct Folder`:** Direkt im ausgewählten Ordner (funktioniert auch ohne Git).
  - Transparente Anzeige der aktiven Sandbox als Badge im Chat-Header und Right-Pane.
- **Akzeptanzkriterien:**
  - Ein Agent im `Seatbelt`-Modus kann Dateien im eigenen Ordner schreiben und Tests ausführen, scheitert aber auf Kernel-Ebene (`Operation not permitted`) beim Versuch, eine Datei außerhalb des Ordners oder in `~/.ssh` zu lesen/schreiben.

---

## Verifikation
- `pytest tests/test_phase8_m36.py` (3-Stufen-Klassifizierung, Seatbelt-Profil-Test auf macOS, `cd`-Ordner-Scope + `sources/`-Schutz).
- Live-Test in `Tandem.app`: Projektordner wählen → Coding-Agent starten → Code-Datei erstellen → Test laufen lassen → Diff prüfen & mergen.
