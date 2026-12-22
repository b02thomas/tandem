#!/bin/bash
# Syncs the shared web files into dist/, then bundles with the Tauri CLI.
# ./scripts/build.sh        release bundle (Tandem.app on macOS, the installer on Windows, .AppImage/.deb/.rpm on Linux)
# ./scripts/build.sh dev    debug binary only, faster
set -euo pipefail
cd "$(dirname "$0")/.."
# dist/ keeps the layout the app loads (desktop.html, jarvis/, panel/, onboarding/), assembled from ui/.
rm -rf dist && mkdir -p dist/jarvis
cp ui/overlay/desktop.html dist/
for f in ui/overlay/*; do
  case "${f##*/}" in panel|desktop.html) ;; *) cp -R "$f" dist/jarvis/ ;; esac
done
cp -R ui/overlay/panel dist/panel
# The workspace window: ui/index.html and its modules (dist/workspace/); tests and packages stay out.
mkdir -p dist/workspace
for f in ui/*; do
  case "${f##*/}" in overlay|test|test-results|node_modules|package.json|package-lock.json|playwright.config.mjs) ;; *) cp -R "$f" dist/workspace/ ;; esac
done
# Release builds ship no fake brain (T4.5): main.js then sends every command to the brain.
[ "${1:-}" = dev ] || rm -f dist/workspace/adapters/fake*.js
if [ "${SKIP_SENSES:-0}" != "1" ]; then
  if [ "${1:-}" = dev ] && [ -f senses/dist/sidekick.mjs ] && [ -z "$(find senses -maxdepth 2 -name '*.mjs' -newer senses/dist/sidekick.mjs -print -quit 2>/dev/null)" ]; then
    echo "build.sh: senses/dist/sidekick.mjs is up to date (skipping bundle)"
  else
    senses/bundle.sh
  fi
fi
# Ship a Node.js runtime with the app, for the target being built (--target <triple>, else this machine).
TARGET=""; prev=""; for a in "$@"; do [ "$prev" = "--target" ] && TARGET="$a"; prev="$a"; done
TRIPLE="${TARGET:-$(rustc -vV | sed -n 's/^host: //p')}"
if [ "${SKIP_NODE:-0}" != "1" ]; then
  if [ "${1:-}" = dev ] && ls desktop/binaries/tandem-node-"$TRIPLE"* >/dev/null 2>&1; then
    echo "build.sh: tandem-node already present for $TRIPLE (skipping fetch)"
  else
    senses/fetch-node.sh ${TARGET:+"$TARGET"}
  fi
fi
# Windows helpers: voice (Parakeet speech on the PC) and hands (windows, capture, UI Automation, OCR); macOS
# builds its Swift twins in build.rs. Linux has the voice helper only (the same Rust one as Windows).
# Always optimised: a debug voice build is far too slow at reading speech.
case "$TRIPLE" in
  *-windows-*)
    mkdir -p desktop/binaries
    # ONNX Runtime in the voice helper needs the Visual C++ runtime, which a fresh Windows can lack (#121): it's
    # installed beside the helpers (app-local, as Microsoft allows), copied from this build machine.
    mkdir -p desktop/vcruntime
    sys32="$(cygpath -u "${SYSTEMROOT:-C:\\Windows}")/System32"
    for dll in msvcp140.dll msvcp140_1.dll vcruntime140.dll vcruntime140_1.dll; do cp "$sys32/$dll" desktop/vcruntime/; done
    for h in voice hands; do
      cargo build --release --locked --manifest-path "desktop/$h-win/Cargo.toml" --target "$TRIPLE"
      cp "desktop/$h-win/target/$TRIPLE/release/tandem-$h.exe" "desktop/binaries/tandem-$h-$TRIPLE.exe"
    done ;;
  *-linux-*)
    mkdir -p desktop/binaries
    cargo build --release --locked --manifest-path desktop/voice-win/Cargo.toml --target "$TRIPLE"
    cp "desktop/voice-win/target/$TRIPLE/release/tandem-voice" "desktop/binaries/tandem-voice-$TRIPLE" ;;
esac
cd desktop
# macOS signing: APPLE_SIGNING_IDENTITY if set, else the first Developer ID Application certificate in
# the keychain, else the "Tandem Self-Signed" certificate (or the older "Jarvis Self-Signed" one; by its SHA-1, so a
# duplicate import isn't ambiguous), else
# ad-hoc. A stable identity keeps macOS permissions across rebuilds: the designated requirement names the certificate,
# not the build's cdhash. The self-signed one isn't trusted, so `find-identity -v` hides it; it's looked up without -v.
# Tauri signs the app and every externalBin helper with this identity, the hardened runtime and Tandem.entitlements.
if [ "$(uname)" = "Darwin" ] && [ -z "${APPLE_SIGNING_IDENTITY:-}" ]; then
  APPLE_SIGNING_IDENTITY="$(security find-identity -v -p codesigning 2>/dev/null | sed -n 's/.*"\(Developer ID Application: [^"]*\)".*/\1/p' | head -1)"
  for cert in "Tandem Self-Signed" "Jarvis Self-Signed"; do
    [ -n "$APPLE_SIGNING_IDENTITY" ] || APPLE_SIGNING_IDENTITY="$(security find-identity -p codesigning 2>/dev/null | sed -n "s/^ *[0-9]*) \([0-9A-F]\{40\}\) \"$cert\".*/\1/p" | head -1 || true)"
  done
  export APPLE_SIGNING_IDENTITY="${APPLE_SIGNING_IDENTITY:--}"
fi
# ./scripts/build.sh release --target <triple> builds for one target (used by the release workflow).
MODE="${1:-}"; [ $# -gt 0 ] && shift
if [ "$MODE" = "dev" ]; then
  cargo build
else
  if [[ "$TRIPLE" == *-apple-darwin ]]; then
    [[ "$TRIPLE" == "$(rustc -vV | sed -n 's/^host: //p')" ]] || { echo "Build the brain on the target architecture" >&2; exit 1; }
    bash ../scripts/bundle-brain.sh
    # Sign bundled Python runtime BEFORE cargo tauri build so both Tandem.app and the generated .dmg contain valid signatures.
    find "$PWD/dist/brain-runtime" \( -name "*.dylib" -o -name "*.so" \) -type f -print0 | \
      xargs -0 -n 1 codesign --force --options runtime --sign "$APPLE_SIGNING_IDENTITY" 2>/dev/null || true
    find "$PWD/dist/brain-runtime" -name "python3*" -type f -print0 | \
      xargs -0 -n 1 codesign --force --options runtime --entitlements Tandem.entitlements --sign "$APPLE_SIGNING_IDENTITY" 2>/dev/null || true
    trap 'rm -rf "$PWD/dist/brain-runtime"' EXIT
    set -- --config '{"bundle":{"resources":{"dist/brain-runtime/":"brain/","../dist/workspace/":"ui/"}}}' "$@"
  fi
  cargo tauri build ${TAURI_BUNDLES:+--bundles $TAURI_BUNDLES} "$@"
  if [[ "$TRIPLE" == *-apple-darwin ]] && [ -d "target/release/bundle/macos/Tandem.app/Contents/Resources/brain" ]; then
    # Sign bundled Python runtime with the same identity so macOS TCC preserves the responsible-process chain to tandem-hands.
    # Pass Tandem.entitlements (disable-library-validation) so self-signed builds can load bundled libpython and .so extensions.
    find "target/release/bundle/macos/Tandem.app/Contents/Resources/brain" \( -name "*.dylib" -o -name "*.so" \) -type f -print0 | \
      xargs -0 -n 1 codesign --force --options runtime --sign "$APPLE_SIGNING_IDENTITY" 2>/dev/null || true
    find "target/release/bundle/macos/Tandem.app/Contents/Resources/brain" -name "python3*" -type f -print0 | \
      xargs -0 -n 1 codesign --force --options runtime --entitlements Tandem.entitlements --sign "$APPLE_SIGNING_IDENTITY" 2>/dev/null || true
    codesign --force --options runtime --entitlements Tandem.entitlements --sign "$APPLE_SIGNING_IDENTITY" "target/release/bundle/macos/Tandem.app" || true
  fi
  rm -rf "$PWD/dist/brain-runtime"
fi
