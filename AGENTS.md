# AGENTS.md

Tandem (built from Jarvis, based on Roamies): a Tauri 2 desktop app (Rust shell in `desktop`), a Node sidecar that runs the
agent (`senses`), shared browser JS in `ui/overlay`, macOS Swift helpers built by
`desktop/build.rs`, and two Windows helpers built by `build.sh` for Windows targets: voice
(`desktop/voice-win`, Rust + Parakeet; `--transcribe <wav>` and `--test-audio <wav>` test speech without a
Windows PC, see the top of its `main.rs`) and hands (`desktop/hands-win`, the twin of `hands/main.swift`: same
commands and JSON, over Win32, UI Automation and Windows OCR). Only hands-win's `logic.rs` builds off Windows, so
`cargo test` there runs its checks anywhere; `tandem-hands --smoke` drives Notepad on a real Windows desktop (CI).
From a Mac, `cargo xwin check --target x86_64-pc-windows-msvc` type-checks the Windows code with the real SDK.

Linux (beta) uses the same voice helper (`voice-win` builds for Linux too: ALSA mic, talk keys over X11, and a
`toggle` command for `tandem --talk` on Wayland) and no hands helper. Its shell code is `desktop/src/linux.rs`:
every window is an X11 window (`GDK_BACKEND=x11` on Wayland, through XWayland), the overlay lets clicks through by
region (the page reports its click areas, `host.js` → `set_hit_rects`) instead of following the cursor, and
screenshots, copying, Open at Login and AppImage-only updates live there. Debug aids: `TANDEM_TRACE=1` prints the
overlay's click areas, and in debug builds `TANDEM_TEST_AUDIO=<wav>` stands in for the microphone.

## Commands

```sh
cd senses && npm ci     # install sidecar deps
npm test                                # sidecar tests (reply stream, storage, pointing, safety, voice model download)
npm run build                           # bundle the sidecar into dist/
cd .. && ./scripts/build.sh dev                 # web files + sidecar + debug `cargo build`
./scripts/build.sh                              # release bundle for this OS (signs on macOS if a Developer ID is in the keychain)
```

There is no linter configured yet.

Releases: bump the version in `tauri.conf.json`, `Cargo.toml` and `Cargo.lock`, then push a matching `v*` tag (or run
`.github/workflows/release.yml` by hand). It builds a macOS DMG and updater archive (Apple silicon and Intel), an unsigned
Windows installer and the Linux beta (AppImage, .deb, built on Ubuntu 24.04 because ONNX Runtime needs glibc 2.38) into a
published GitHub release. Mac builds are signed with Tandem's own certificate (secrets `MAC_SIGNING_P12` and
`MAC_SIGNING_PASSWORD`, `scripts/import-signing.sh`) and notarized only when the Apple secrets are set. Never change
that certificate or release without it: macOS ties Accessibility and Screen Recording to it, so every user would have to
allow both again. A failed macOS arm64 build blocks the release; a failed Windows or Linux leg is left out of it and does not
stop the release. Asset names carry no version (`Tandem-macos-arm64.dmg`, `Tandem-windows-x64-setup.exe`, ...) because
the one-line installers `get.sh` (macOS, Linux) and `get.ps1` (Windows, stock PowerShell 5.1) download
`releases/latest/download/<name>`. Keep the names in those scripts and in release.yml in step. The release job writes
`latest.json` from the staged `.sig` files and pushes it to the `updates` branch; the manifest fails without the updater
signing key.

## Commits

Subject: `type(scope): description`, lowercase and imperative, then short bullets in the body, for example
`feat(install): add one-line curl installers`. Types: feat · fix · chore · docs · refactor · test · perf · ci. The
scope is optional.

- `.githooks/commit-msg` rejects other subjects (git's own Merge, Revert and fixup! subjects pass). Enable it once
  per clone: `git config core.hooksPath .githooks`.
- Squash merges use the pull request title, so the title follows the same format; `.github/workflows/pr-title.yml`
  checks it with the same hook.

## Rules

- Every tool that touches files, commands, URLs or other apps goes through `senses/safety.mjs`
  (tested in `test/safety.test.mjs`); the hands helpers also refuse to type or click in the apps in `HANDS_OFF`
  (by bundle id in `hands/main.swift`, by program name in `hands-win/src/logic.rs`).
  Add a test case with every rule change.
- In-app updates read `latest.json` from the newest published release, signed with the key in the
  `TAURI_SIGNING_PRIVATE_KEY` secret. Keep `plugins.updater.pubkey` in `tauri.conf.json` matching it.
  When GitHub's release links fail, the updater falls back to the copy on the `updates` branch, which
  `.github/workflows/update-feed.yml` writes whenever a release is published; downloads go through the API.

- CI lives in `.github/workflows/ci.yml` and must stay green.
- Never commit with `--no-verify`.
- Never commit experiments (prototypes, test pages, design tools). They stay local and are listed in `.git/info/exclude`; check `git status` before every commit.
- Never commit secrets (Apple ID passwords, certificates, `~/.gg/auth.json`); signing credentials go in GitHub Actions secrets.
