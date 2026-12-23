#!/bin/bash
# ./scripts/check-signature.sh <Tandem.app>: the app and its helpers have to be signed with a certificate. An ad-hoc
# signature only names this one build (cdhash), so macOS would drop the user's permissions with the next update.
set -euo pipefail

APP="$1"
codesign --verify --deep --strict "$APP"
for part in "$APP" "$APP/Contents/MacOS/tandem-hands" "$APP/Contents/MacOS/tandem-voice"; do
  rule="$(codesign -d -r- "$part" 2>/dev/null)"
  case "$rule" in
    *"certificate leaf"*) echo "ok  $(basename "$part")" ;;
    *) echo "$(basename "$part") isn't signed with a certificate: ${rule:-no signature}" >&2; exit 1 ;;
  esac
done
