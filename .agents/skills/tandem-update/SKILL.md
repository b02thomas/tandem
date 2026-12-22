---
name: tandem-update
description: Release and ship in-app Tandem updates via GitHub Releases and Tauri's signed updater (no manual DMG reinstall for users). Triggers on 'tandem update', 'release tandem', 'publish update', 'auto-update setup', 'latest.json'.
---

# Tandem Update Workflow

Tandem uses **Tauri v2 + `tauri-plugin-updater`** to deliver signed in-app updates from GitHub Releases (`b02thomas/tandem`).
Users click **Update** inside the floating `UpdateCard` (`ui/app-update.js`) instead of downloading and dragging a new `.dmg` into Applications manually.

> Note: The release workflow still builds the macOS bundle once in CI so it can produce the signed updater archive (`Tandem.app.tar.gz` + `.sig`). End users never need to download a DMG again.

## Current Status in This Repo

- **UI & Bridge**: Active (`ui/app-update.js`, `ui/app-update.css`, `desktop/src/main.rs` `to_workspace` + `app_update` + progress streaming).
- **CI Workflows**: Active at `.github/workflows/release.yml` and `.github/workflows/update-feed.yml` (runs on `release: [published]`).
- **Switch**: **ON** (`UPDATES_ENABLED = true`, `createUpdaterArtifacts: true`, `tauri_plugin_updater` registered, signing secrets set in GitHub Actions).

## Part 1: One-Time Activation Checklist

Do this once before the first auto-updated release:

1. **Generate Tauri signing keys** (run locally, never commit the private key):
   ```bash
   npx @tauri-apps/cli signer generate -w ~/.tauri/tandem.key
   ```
   Save the generated password and public key.

2. **Add GitHub Repository Secrets** (`b02thomas/tandem` → Settings → Secrets → Actions):
   - `TAURI_SIGNING_PRIVATE_KEY` — contents of `~/.tauri/tandem.key`
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` — key password

3. **Enable updater artifacts and endpoints** in `desktop/tauri.conf.json`:
   - Set `"bundle.createUpdaterArtifacts": true`
   - Add `"plugins": { "updater": { ... } }`:
     ```json
     "plugins": {
       "updater": {
         "pubkey": "<PUBLIC_KEY_FROM_STEP_1>",
         "endpoints": [
           "https://github.com/b02thomas/tandem/releases/latest/download/latest.json",
           "https://raw.githubusercontent.com/b02thomas/tandem/updates/latest.json"
         ]
       }
     }
     ```

4. **Turn on the updater in Rust** (`desktop/src/main.rs`):
   - Set `const UPDATES_ENABLED: bool = true;`
   - In `main()`, register `.plugin(tauri_plugin_updater::Builder::new().build())`

5. **Re-enable automatic fallback feed** in `.github/workflows/update-feed.yml`:
   Add `release: { types: [published] }` back under `on:`.

## Part 2: Shipping Every Future Release (No Manual DMG for Users)

1. **Bump version** consistently in:
   - `desktop/tauri.conf.json` (`"version"`)
   - `desktop/Cargo.toml` (`version = "..."`)
2. **Commit and push the version tag**:
   ```bash
   git add desktop/tauri.conf.json desktop/Cargo.toml
   git commit -m "chore(release): bump version to v0.2.X"
   git tag v0.2.X
   git push origin main --tags
   ```
3. **CI builds & signs automatically** (`.github/workflows/release.yml`):
   - Builds macOS arm64 + x64 (`Tandem-macos-arm64.dmg`, `Tandem-macos-x64.dmg`), Windows NSIS (`Tandem-windows-x64-setup.exe`) and Linux AppImage/DEB (`Tandem-linux-x64.AppImage`, `Tandem-linux-x64.deb`).
   - Runs `./scripts/build.sh` with `TAURI_SIGNING_PRIVATE_KEY` on every leg, producing the updater archives and `.sig` files.
   - The final job writes `latest.json`, publishes the GitHub release and pushes the manifest to the `updates` branch in the same run (a `release: published` event made with `GITHUB_TOKEN` starts no workflow).
4. **Fallback**: `update-feed.yml` also runs on `workflow_run` of Release Tandem and on `release: published`, re-mirroring the newest release's `latest.json` to the `updates` branch.
5. **Verify**:
   - Check `https://github.com/b02thomas/tandem/releases/latest/download/latest.json` returns valid JSON with `version` and `platforms`.
   - Check `https://raw.githubusercontent.com/b02thomas/tandem/updates/latest.json` serves the same manifest.
   - Confirm installed Tandem apps show the `UpdateCard` popup (`available` → `downloading` → `installed` → auto-restart).

## Testing the UI Without a Release

Open DevTools in the Tandem workspace window and run:
```js
__tandemUpdateDemo('available', '0.2.16');
__tandemUpdateDemo('downloading', '0.2.16');
__tandemUpdateDemo('ready', '0.2.16');
__tandemUpdateDemo('error', '0.2.16');
__tandemUpdateDemo('none');
```

## Platform Notes

- **macOS**: Self-updates in place from `Tandem.app.tar.gz` after signature verification.
- **Linux**: Only AppImage self-updates. `.deb`/`.rpm` installs emit `page: true` and open the GitHub Releases page instead.
