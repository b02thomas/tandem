#!/bin/bash
# Checks or creates a stable local macOS code-signing identity ("Tandem Self-Signed") so macOS
# preserves Microphone, Screen Recording, and Accessibility permissions across local rebuilds (M13b T13b.3).
set -euo pipefail

if [ "$(uname)" != "Darwin" ]; then
  echo "setup-signing.sh is for macOS only."
  exit 0
fi

DEV_ID="$(security find-identity -v -p codesigning 2>/dev/null | sed -n 's/.*"\(Developer ID Application: [^"]*\)".*/\1/p' | head -1 || true)"
if [ -n "$DEV_ID" ]; then
  echo "Found Apple Developer ID certificate: $DEV_ID"
  echo "scripts/build.sh will automatically sign with it."
  exit 0
fi

SELF_ID="$(security find-identity -p codesigning 2>/dev/null | sed -n 's/^ *[0-9]*) \([0-9A-F]\{40\}\) "Tandem Self-Signed".*/\1/p' | head -1 || true)"
if [ -n "$SELF_ID" ]; then
  echo "Found existing local certificate: Tandem Self-Signed ($SELF_ID)"
  echo "scripts/build.sh will automatically sign with it."
  exit 0
fi

echo "No Developer ID or 'Tandem Self-Signed' certificate found. Creating local self-signed Code Signing cert..."
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

cat > "$TMP_DIR/cert.cnf" <<'EOF'
[ req ]
default_bits       = 2048
distinguished_name = req_dn
x509_extensions    = codesign_ext
prompt             = no

[ req_dn ]
CN = Tandem Self-Signed

[ codesign_ext ]
basicConstraints       = critical,CA:false
keyUsage               = critical,digitalSignature
extendedKeyUsage       = critical,codeSigning
subjectKeyIdentifier   = hash
EOF

openssl req -x509 -newkey rsa:2048 -nodes \
  -keyout "$TMP_DIR/key.pem" \
  -out "$TMP_DIR/cert.pem" \
  -days 3650 \
  -config "$TMP_DIR/cert.cnf" 2>/dev/null

openssl pkcs12 -export -legacy \
  -inkey "$TMP_DIR/key.pem" \
  -in "$TMP_DIR/cert.pem" \
  -out "$TMP_DIR/tandem-self-signed.p12" \
  -passout pass:tandem-local 2>/dev/null

KEYCHAIN="${HOME}/Library/Keychains/login.keychain-db"
security import "$TMP_DIR/tandem-self-signed.p12" -k "$KEYCHAIN" -P "tandem-local" -T /usr/bin/codesign -T /usr/bin/security >/dev/null
echo "Imported 'Tandem Self-Signed' into $KEYCHAIN."
security find-identity -p codesigning | grep "Tandem Self-Signed" || true
