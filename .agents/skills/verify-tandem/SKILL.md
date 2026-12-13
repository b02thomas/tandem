---
name: verify-tandem
description: Verify Tandem macOS desktop workspace changes through the native Tauri app. Use for agent folder refresh, workspace regressions and Phase 1 acceptance checks.
---

# Verify Tandem

Run from the Tandem repository. Select the affected paths in [the feature map](features/README.md).

## Launch

Build with `./scripts/build.sh dev` after source changes. In an unlocked macOS session with Screen Recording and Accessibility available, run the doctor below, then the drive command. The drive launches desktop/target/debug/tandem with a new TANDEM_DATA_DIR, template files and a new Store. Only the agents check preconfigures a completed owner and disables voice. Readiness requires a scratch Store and a visible workspace belonging to that process.

## Doctor

Run `.agents/skills/verify-tandem/scripts/native.py doctor`. It checks for a dev binary, required utilities, an existing instance, Accessibility and copied workspace assets. Rebuild stale assets. Leave other people's processes alone. Screen capture permission and the global shortcut are exercised during the drive.

## Drive

Run `.agents/skills/verify-tandem/scripts/native.py onboarding` for first launch. Inspect welcome.png and result.json. Then run `(cd ui && npm run test:live)` for the resume and persistence checks with a real brain, simulated shell and fixture Senses.

Run `.agents/skills/verify-tandem/scripts/native.py agents`. It sends Control-Option-J and captures the native sidebar before, during and after a Fitness Coach folder change. Use a display that fits the default 1440 × 900 window. Keep the desktop idle during capture.

## Evidence

For agents inspect before.png, added.png, removed.png and result.json in the printed .code-guardian-evidence/verify-tandem/native-* directory. Confirm the label appears only in the middle image and both elapsed times through capture are within two seconds. Report revision, dirty state, UTC, command and artifact path. Inspect OCR failures manually and retain the failing result. Record other features separately with user input, visible outcome and persisted effects. Browser fixtures only prove UI behavior. Keep provider data out of captures and use synthetic accounts for connector exercises.

## Cleanup

The drive terminates and waits for its own process and deletes its temporary directory even on assertion failures. Rerun doctor and confirm the evidence files remain. Never terminate by name. No production workspace, provider login or outbound action is needed for this proof.
