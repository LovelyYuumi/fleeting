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

# Resolve latest release tag via GitHub redirect (avoids GitHub API 60 req/hr IP rate limits)
if [[ "$VERSION" == "latest" ]]; then
  info "Resolving latest Fleeting release..."
  EFFECTIVE_URL="$(curl -fsSL -o /dev/null -w '%{url_effective}' "https://github.com/${REPO}/releases/latest")" \
    || err "Failed to resolve latest release from GitHub."
  TAG_NAME="${EFFECTIVE_URL##*/}"
  if [[ -z "$TAG_NAME" || "$TAG_NAME" == "latest" || "$TAG_NAME" == "releases" ]]; then
    err "No published release found yet for ${REPO}."
  fi
else
  [[ "$VERSION" == v* ]] && TAG_NAME="$VERSION" || TAG_NAME="v${VERSION}"
fi

VER_NUM="${TAG_NAME#v}"
DMG_NAME="Fleeting_${VER_NUM}_${TARGET_ARCH}.dmg"
DOWNLOAD_URL="https://github.com/${REPO}/releases/download/${TAG_NAME}/${DMG_NAME}"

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

DMG_PATH="${TMP_DIR}/${DMG_NAME}"
info "Downloading ${DMG_NAME} (${TAG_NAME})..."
curl -fL --progress-bar "$DOWNLOAD_URL" -o "$DMG_PATH" \
  || err "Download failed: ${DOWNLOAD_URL}"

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
