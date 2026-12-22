<div align="center">

<img src="ui/assets/tandem.svg" width="84" alt="Tandem logo">

<h1>Tandem</h1>

<p><strong>Local-first AI desktop workspace &amp; voice agent.</strong></p>

<p>It sees your screen, points, draws, clicks, manages projects, and calls tools—grounded in your local folders.</p>

<p>
<a href="https://github.com/b02thomas/tandem/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/b02thomas/tandem?style=flat-square"></a>
<img alt="Platforms" src="https://img.shields.io/badge/macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-desktop-1f883d?style=flat-square">
<img alt="Models" src="https://img.shields.io/badge/Gemini%20%C2%B7%20Claude%20%C2%B7%20ChatGPT%20%C2%B7%20local-models-d97757?style=flat-square">
<img alt="License" src="https://img.shields.io/badge/license-AGPL--3.0-0969da?style=flat-square">
</p>

<p><a href="#install">Install</a> · <a href="#features">Features</a> · <a href="#project-onboarding">Project Onboarding</a> · <a href="#cli">CLI</a> · <a href="#safety">Safety</a></p>

</div>

## Install

Download the latest macOS build for your Mac (macOS 13.5 or later):
- [Apple silicon DMG (M-series)](https://github.com/b02thomas/tandem/releases/latest/download/Tandem-macos-arm64.dmg)
- [Intel DMG](https://github.com/b02thomas/tandem/releases/latest/download/Tandem-macos-x64.dmg)

Open the DMG, drag **Tandem.app** to **Applications**, eject the disk image, then launch Tandem from Applications. The app includes its Node and Python runtimes. Complete onboarding and connect your providers on this Mac. Builds without Apple notarization may be blocked by macOS.

Or install via script:

```bash
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/b02thomas/tandem/main/get.sh | bash
```

```powershell
# Windows (PowerShell)
curl.exe -fsSL https://raw.githubusercontent.com/b02thomas/tandem/main/get.ps1 | powershell -NoProfile -ExecutionPolicy Bypass -Command -
```

Build from source:

```bash
git clone https://github.com/b02thomas/tandem.git
cd tandem
(cd senses && npm ci && npm test)
(cd brain && uv run pytest)
./scripts/build.sh
```

- Requirements: Rust, Node.js 22+, Python (`uv`), [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)

## Features

- **Open Workspace Harness**: Plug in any coding or reasoning harness—Claude Code, Codex, Gemini CLI, DeepAgents, or local models (Ollama, LM Studio)—all sharing the same local `projects/` folders (`AGENTS.md`, `CLAUDE.md` `@AGENTS.md`, read-only `sources/`).
- **Computer Use (built like Skydive)**: Screen & window inspection, accessibility/OCR targeting, pointer/click/type/draw/hotkey actions, closed-loop verification, and explicit approval gates before risky actions.
- **Voice & Screen Overlay**: Hold `⌃ + ⌥` (`Ctrl + Alt`) and speak. Tandem answers out loud and can point, draw, or click on screen.
- **Prepared for you (Approval Cards)**: Risky actions—sending replies, onboarding projects, updating workout plans—wait for your approval before running.
- **Fitness Coach**: Deterministic goals, idempotent workout logging (no duplicates, no 0-minute rest days), and weekly planning.

## Project Onboarding

Every project lives under `projects/<slug>/` with one source of truth shared across Tandem Chat, Claude Code, Codex, and Gemini CLI:

```
projects/<slug>/
├── AGENTS.md      # Goal, folder structure, and working rules
├── CLAUDE.md      # @AGENTS.md import (prevents drift)
├── CONTEXT.md     # Short project status & overview
├── sources/       # Read-only material (never modified by agents)
├── research/      # Drafts, findings, and outputs
└── notes/         # Working notes
```

- Existing files are never overwritten without `--force`.
- From **Tandem Chat**, `project.onboard` always creates an approval card in **Prepared for you** before writing anything to disk.

## CLI

```bash
# Onboard a new project
tandem project onboard "Client Portal" --type client --goal "Customer dashboard" --dry-run
tandem project onboard "Client Portal" --type client --goal "Customer dashboard"

# Clean up legacy duplicate or 0-minute rest-day workouts
tandem fitness cleanup
tandem fitness cleanup --apply

# Measure how well Tandem picks its tools, and turn real failures into new test cases (stays in Data/evals/)
tandem eval learn
tandem eval add --from real-1a2b3c4d --tool workspace_list_projects
tandem eval run
tandem eval history
```

## Shortcuts

| Action | macOS | Windows / Linux |
| :--- | :--- | :--- |
| Talk | `⌃ + ⌥` | `Ctrl + Alt` |
| Highlight | `⌃ + ⌘` | — |
| Type | `⌥ + ⌘` | `Ctrl + Shift` |
| Show / Hide | `⌃ + ⌥ + S` | `Ctrl + Shift + S` |

## Safety

Risky actions start disabled and require explicit approval:

```jsonc
{
  "allowActions": false, // file edits, commands, app control
  "skipAllow":    false, // risky steps ask first
  "rawReadOnly":  true,  // fixed: sources/ is never written
  "telemetry":    false  // fixed: nothing leaves to the developer
}
```

- Data goes only to the model/provider you choose (see [PRIVACY.md](PRIVACY.md)).
- Report security issues via [SECURITY.md](SECURITY.md).

## License & Credits

- Licensed under [AGPL-3.0](LICENSE). Share source if you distribute modifications.
- Built from [EricTechPro/jarvis](https://github.com/EricTechPro/jarvis) (`af7465f`), based on [Roamies](https://github.com/KenKaiii/Roamies) by Ken Kai and `gg-framework`.
- Third-party notices: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
