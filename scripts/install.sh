#!/usr/bin/env bash
set -euo pipefail

REPO="LovelyYuumi/fleeting"
APP_NAME="Fleeting.app"
VERSION="${VERSION:-latest}"

info()  { printf "\033[1;34m[Fleeting]\033[0m %s\n" "$*"; }
ok()    { printf "\033[1;32m[Fleeting]\033[0m %s\n" "$*"; }
err()   { printf "\033[1;31m[Fleeting]\033[0m %s\n" "$*" >&2; exit 1; }

if [[ "$(uname -s)" != "Darwin" ]]; then
  err "This script is for macOS only. On Windows, run scripts/install.ps1 in PowerShell."
fi

ARCH="$(uname -m)"
case "$ARCH" in
  arm64)  TARGET_ARCH="aarch64" ;;
  x86_64) TARGET_ARCH="x64" ;;
  *)      err "Unsupported macOS architecture: $ARCH" ;;
esac

if [[ "$VERSION" == "latest" ]]; then
  API_URL="https://api.github.com/repos/${REPO}/releases/latest"
else
  [[ "$VERSION" == v* ]] || VERSION="v${VERSION}"
  API_URL="https://api.github.com/repos/${REPO}/releases/tags/${VERSION}"
fi

info "Fetching release metadata (${VERSION}) for macOS ${TARGET_ARCH}..."
RELEASE_JSON="$(curl -fsSL -H "Accept: application/vnd.github+json" "$API_URL")" \
  || err "Failed to fetch release from ${API_URL}. Ensure the release is published."

DOWNLOAD_URL="$(printf '%s' "$RELEASE_JSON" | python3 -c "
import json, sys
data = json.load(sys.stdin)
arch = '${TARGET_ARCH}'
assets = data.get('assets', [])
dmg = next((a['browser_download_url'] for a in assets if a['name'].endswith('.dmg') and arch in a['name']), None)
if not dmg:
    dmg = next((a['browser_download_url'] for a in assets if a['name'].endswith('.dmg') and 'universal' in a['name']), None)
print(dmg or '')
")"

TAG_NAME="$(printf '%s' "$RELEASE_JSON" | python3 -c "import json, sys; print(json.load(sys.stdin).get('tag_name', ''))")"

if [[ -z "$DOWNLOAD_URL" ]]; then
  err "No macOS (${TARGET_ARCH}) .dmg installer found in release ${TAG_NAME:-$VERSION}."
fi

TMP_DIR="$(mktemp -d)"
MOUNT_DIR="${TMP_DIR}/mount"
mkdir -p "$MOUNT_DIR"

cleanup() {
  if mount | grep -q "$MOUNT_DIR"; then
    hdiutil detach "$MOUNT_DIR" -quiet || hdiutil detach "$MOUNT_DIR" -force -quiet || true
  fi
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

DMG_PATH="${TMP_DIR}/Fleeting.dmg"
info "Downloading Fleeting ${TAG_NAME}..."
curl -fL --progress-bar "$DOWNLOAD_URL" -o "$DMG_PATH"

info "Mounting disk image..."
hdiutil attach "$DMG_PATH" -nobrowse -quiet -mountpoint "$MOUNT_DIR"

SRC_APP="$(find "$MOUNT_DIR" -maxdepth 2 -name "$APP_NAME" -print -quit)"
if [[ -z "$SRC_APP" ]]; then
  err "Could not locate ${APP_NAME} inside the downloaded DMG."
fi

# Prefer /Applications if writable, otherwise fall back to ~/Applications
if [[ -w "/Applications" ]]; then
  INSTALL_DIR="/Applications"
else
  INSTALL_DIR="${HOME}/Applications"
  mkdir -p "$INSTALL_DIR"
fi

DEST_APP="${INSTALL_DIR}/${APP_NAME}"
info "Installing to ${DEST_APP}..."
if [[ -d "$DEST_APP" ]]; then
  rm -rf "$DEST_APP"
fi
cp -R "$SRC_APP" "$DEST_APP"

# Clear macOS Gatekeeper quarantine attribute for unsigned open-source builds
xattr -cr "$DEST_APP" 2>/dev/null || true

ok "Fleeting ${TAG_NAME} installed successfully at ${DEST_APP}!"
printf "\n"
printf "  Launch now:    open -a Fleeting\n"
printf "  Quick Capture: Control + Option + N (⌃⌥N)\n"
printf "  Main Window:   Control + Option + M (⌃⌥M)\n\n"
