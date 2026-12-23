#!/bin/bash
# For the release workflow: puts Tandem's signing certificate into a keychain of its own and prints the identity's SHA-1
# for APPLE_SIGNING_IDENTITY. Every release has to be signed with the same certificate: macOS ties Accessibility and
# Screen Recording to it, and an ad-hoc signed update silently loses both.
# MAC_SIGNING_P12 is the certificate with its key (base64 of a .p12), MAC_SIGNING_PASSWORD that file's password.
set -euo pipefail

if [ -z "${MAC_SIGNING_P12:-}" ] || [ -z "${MAC_SIGNING_PASSWORD:-}" ]; then
  echo "MAC_SIGNING_P12 or MAC_SIGNING_PASSWORD is missing. Without them the update would lose the user's macOS permissions." >&2
  exit 1
fi
DIR="${RUNNER_TEMP:-$(mktemp -d)}"
KEYCHAIN="$DIR/tandem-signing.keychain-db"
P12="$DIR/tandem-signing.p12"
trap 'rm -f "$P12"' EXIT
KEYCHAIN_PASSWORD="$(openssl rand -hex 24)"
(umask 077 && printf '%s' "$MAC_SIGNING_P12" | base64 --decode > "$P12")

security create-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
security set-keychain-settings "$KEYCHAIN" # stays unlocked for the whole build
security unlock-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
security import "$P12" -k "$KEYCHAIN" -P "$MAC_SIGNING_PASSWORD" -T /usr/bin/codesign >/dev/null
security set-key-partition-list -S apple-tool:,apple: -s -k "$KEYCHAIN_PASSWORD" "$KEYCHAIN" >/dev/null
# codesign only looks in the listed keychains. The ones already listed stay.
security list-keychains -d user | sed 's/^ *"//; s/"$//' | tr '\n' '\0' | xargs -0 security list-keychains -d user -s "$KEYCHAIN"

# Not `find-identity -v`: it hides a certificate that doesn't come from Apple.
IDENTITY="$(security find-identity -p codesigning "$KEYCHAIN" | sed -n 's/^ *[0-9]*) \([0-9A-F]\{40\}\) .*/\1/p' | head -1)"
[ -n "$IDENTITY" ] || { echo "The certificate in MAC_SIGNING_P12 can't sign code." >&2; exit 1; }
echo "$IDENTITY"
