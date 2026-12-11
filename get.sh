#!/usr/bin/env bash
# Tandem one-line installer for macOS and Linux.
#
#   curl -fsSL https://raw.githubusercontent.com/EricTechPro/jarvis/main/get.sh | bash
#
# macOS: downloads the latest release's DMG for this Mac's chip, puts Tandem.app in /Applications (or
# ~/Applications when /Applications isn't writable) and opens it. Files curl downloads carry no Gatekeeper
# quarantine flag, so the unsigned build opens without the "damaged" warning.
# Linux (beta, x86_64): puts the AppImage in ~/Applications, adds a menu entry and starts it.
#
# Options:
#   --version <tag>   install that release (for example v0.2.0) instead of the latest
#   --no-open         install only, don't start Tandem
#   -h, --help        show this help
#
# Environment:
#   TANDEM_VERSION    same as --version
#   TANDEM_REPO       GitHub owner/repo to download from (default EricTechPro/jarvis)
#   TANDEM_URL        exact file URL to install instead (file:// works; used for testing)
#   TANDEM_APP_DIR    folder to install into (default /Applications on macOS, ~/Applications on Linux)
#   Each also accepts its name from before the rename, JARVIS_<NAME>.
#
# Written for bash 3.2 (stock macOS). The whole script lives in main(), called on the last line, so a
# download cut off halfway through runs nothing.

set -euo pipefail

say()  { printf '%s\n' "$*"; }
warn() { printf 'warning: %s\n' "$*" >&2; }
die()  { printf 'error: %s\n' "$1" >&2; exit "${2:-1}"; }
have() { command -v "$1" >/dev/null 2>&1; }

usage() { sed -n '2,21p' "${BASH_SOURCE[0]:-$0}" 2>/dev/null | sed 's/^# \{0,1\}//' || true; }

# Release asset names. Keep in step with the "Attach to a draft release" step in .github/workflows/release.yml.
asset_for() {
  case "$1" in
    Darwin-arm64) echo "Tandem-macos-arm64.dmg" ;;
    Darwin-x86_64) echo "Tandem-macos-x64.dmg" ;;
    Linux-x86_64) echo "Tandem-linux-x64.AppImage" ;;
    *) return 1 ;;
  esac
}

install_macos() {
  local file="$1" tmp="$2" open="$3" mnt app dest
  mnt="$tmp/mnt"
  mkdir -p "$mnt"
  hdiutil attach -nobrowse -readonly -noautoopen -mountpoint "$mnt" "$file" >/dev/null 2>&1 \
    || die "couldn't open the downloaded disk image."
  app=""
  for app in "$mnt"/*.app; do break; done
  if [ -z "$app" ] || [ ! -d "$app" ]; then
    hdiutil detach -quiet "$mnt" || true
    die "the disk image has no app inside."
  fi

  dest="${TANDEM_APP_DIR:-${JARVIS_APP_DIR:-/Applications}}"
  if [ -z "${TANDEM_APP_DIR:-${JARVIS_APP_DIR:-}}" ] && [ ! -w "$dest" ]; then
    dest="$HOME/Applications"
    mkdir -p "$dest"
    warn "/Applications isn't writable for this user, so Tandem goes in $dest."
  fi

  # Quit a running copy first so the new one replaces it cleanly.
  osascript -e 'tell application id "app.tandem.desktop" to quit' >/dev/null 2>&1 || true
  # The menu bar app keeps running after that quit, so the old version would stay in memory: end it and its helpers
  # (the Node sidecar leads its own process group and outlives it otherwise), waiting up to 5 s.
  pkill -f '/Tandem\.app/Contents/MacOS/' >/dev/null 2>&1 || true
  for _ in 1 2 3 4 5; do pgrep -f '/Tandem\.app/Contents/MacOS/' >/dev/null 2>&1 || break; sleep 1; done

  say "-> installing to $dest/Tandem.app"
  rm -rf "$dest/Tandem.app"
  ditto "$app" "$dest/Tandem.app" || { hdiutil detach -quiet "$mnt" || true; die "couldn't copy Tandem.app to $dest."; }
  hdiutil detach -quiet "$mnt" || true
  # Belt and braces: curl sets no quarantine flag, but clear one if something else did.
  xattr -dr com.apple.quarantine "$dest/Tandem.app" 2>/dev/null || true

  if [ "$open" -eq 1 ]; then open "$dest/Tandem.app"; fi
  say "Tandem is installed in $dest/Tandem.app"
}

install_linux() {
  local file="$1" open="$2" dir bin apps
  dir="${TANDEM_APP_DIR:-${JARVIS_APP_DIR:-$HOME/Applications}}"
  mkdir -p "$dir"
  bin="$dir/Tandem.AppImage"
  apps="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
  mkdir -p "$apps"

  pkill -f "$bin" >/dev/null 2>&1 || true
  say "-> installing to $bin"
  cp "$file" "$bin.new"
  chmod +x "$bin.new"
  mv -f "$bin.new" "$bin"

  cat > "$apps/tandem.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Tandem
Comment=AI desktop companion
Exec="$bin" %U
Terminal=false
Categories=Utility;
EOF

  if ! ldconfig -p 2>/dev/null | grep -q 'libfuse\.so\.2'; then
    warn "AppImages need FUSE 2 (libfuse2 / fuse-libs). If Tandem doesn't start, install it with your package manager."
  fi

  if [ "$open" -eq 1 ]; then
    if [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
      nohup "$bin" >/dev/null 2>&1 &
    else
      say "No desktop session found, so Tandem wasn't started. Start it from your app menu."
    fi
  fi
  say "Tandem is installed in $bin"
}

main() {
  local version="${TANDEM_VERSION:-${JARVIS_VERSION:-}}" open=1
  local repo="${TANDEM_REPO:-${JARVIS_REPO:-EricTechPro/jarvis}}"

  while [ $# -gt 0 ]; do
    case "$1" in
      --version) [ $# -ge 2 ] || die "--version needs a release tag, for example v0.2.0" 64; version="$2"; shift 2 ;;
      --version=*) version="${1#--version=}"; shift ;;
      --no-open) open=0; shift ;;
      -h|--help) usage; exit 0 ;;
      *) die "unknown option: $1 (try --help)" 64 ;;
    esac
  done

  if [ "$(id -u)" -eq 0 ]; then
    die "please don't run this as root (or with sudo). Run it as your normal user."
  fi
  have curl || die "curl is missing. Install it and run this again." 69

  local os arch
  os="$(uname -s)"
  arch="$(uname -m)"
  case "$arch" in aarch64) arch="arm64" ;; amd64) arch="x86_64" ;; esac
  # A shell running under Rosetta reports x86_64 on Apple silicon; install the native build anyway.
  if [ "$os" = Darwin ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = 1 ]; then arch="arm64"; fi

  local name
  name="$(asset_for "$os-$arch")" || die "there's no Tandem build for $os $arch yet. Builds exist for macOS (Apple silicon and Intel) and Linux x86_64; Windows uses get.ps1." 1
  if [ "$os" = Darwin ] && ! { have hdiutil && have ditto; }; then die "hdiutil and ditto are missing; is this really macOS?" 69; fi

  local url="${TANDEM_URL:-${JARVIS_URL:-}}"
  if [ -z "$url" ]; then
    if [ -n "$version" ]; then url="https://github.com/$repo/releases/download/$version/$name"
    else url="https://github.com/$repo/releases/latest/download/$name"
    fi
  fi

  local tmp
  tmp="$(mktemp -d 2>/dev/null || mktemp -d -t tandem)"
  # shellcheck disable=SC2064
  trap "hdiutil detach -quiet '$tmp/mnt' >/dev/null 2>&1 || true; rm -rf '$tmp'" EXIT INT TERM

  say "Tandem installer"
  say "-> downloading $url"
  curl -fL --progress-bar "$url" -o "$tmp/$name" \
    || die "download failed: $url. Check your internet connection, or that the release exists." 1

  if [ "$os" = Darwin ]; then install_macos "$tmp/$name" "$tmp" "$open"
  else install_linux "$tmp/$name" "$open"
  fi
}

main "$@"
