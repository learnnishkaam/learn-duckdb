#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

APP_ID="io.github.learnnishkaam.LearnDuckDB"
VERSION="${APP_VERSION:-$(node -p "require('./package.json').version")}"
ARCH="${FLATPAK_ARCH:-x86_64}"
BIN_PATH="${TAURI_BIN_PATH:-src-tauri/target/release/learn-duckdb}"
WORK_TMP="$(mktemp -d)"
STAGE_DIR="$ROOT_DIR/flatpak/stage"
BUILD_DIR="$WORK_TMP/flatpak-build"
REPO_DIR="$WORK_TMP/flatpak-repo"
DIST_DIR="$ROOT_DIR/flatpak/dist"
OUT_BUNDLE="$DIST_DIR/learn-duckdb-v${VERSION}-${ARCH}.flatpak"

if [ ! -f "$BIN_PATH" ]; then
  echo "Error: Tauri release binary not found at $BIN_PATH"
  echo "Build it first with: npm run tauri:build"
  exit 1
fi

# Resolve flatpak-builder (system binary or Flathub org.flatpak.Builder)
if command -v flatpak-builder >/dev/null 2>&1; then
  FP_BUILDER=(flatpak-builder)
elif flatpak info --user org.flatpak.Builder >/dev/null 2>&1; then
  FP_BUILDER=(flatpak run --user org.flatpak.Builder)
elif flatpak info org.flatpak.Builder >/dev/null 2>&1; then
  FP_BUILDER=(flatpak run org.flatpak.Builder)
else
  echo "Error: Neither flatpak-builder nor org.flatpak.Builder Flatpak is installed."
  exit 1
fi

# Stage binary, desktop entry, metainfo, and icons
rm -rf "$STAGE_DIR"
mkdir -p "$STAGE_DIR/icons" "$DIST_DIR"
cp "$BIN_PATH" "$STAGE_DIR/learn-duckdb"
chmod 755 "$STAGE_DIR/learn-duckdb"
cp "$ROOT_DIR/flatpak/${APP_ID}.desktop" "$STAGE_DIR/"
cp "$ROOT_DIR/flatpak/${APP_ID}.metainfo.xml" "$STAGE_DIR/"
cp "$ROOT_DIR/src-tauri/icons/32x32.png" "$STAGE_DIR/icons/32x32.png"
cp "$ROOT_DIR/src-tauri/icons/128x128.png" "$STAGE_DIR/icons/128x128.png"
cp "$ROOT_DIR/src-tauri/icons/128x128@2x.png" "$STAGE_DIR/icons/256x256.png"
cp "$ROOT_DIR/branding/export/learnduckdb-app-icon-512.png" "$STAGE_DIR/icons/512x512.png"
cp "$ROOT_DIR/branding/export/learnduckdb-app-icon.svg" "$STAGE_DIR/icons/${APP_ID}.svg"

# Prepare isolated GPG keyring for non-interactive Flatpak signing
GPG_TMP="$(mktemp -d)"
chmod 700 "$GPG_TMP"
trap 'rm -rf "$GPG_TMP" "$WORK_TMP" "$STAGE_DIR"' EXIT

DEFAULT_KEY_DIR="/home/haider/Documents/Env & Key/LearnNishkaam-Flatpak"
SIGN_ARGS=()
BUNDLE_SIGN_ARGS=()
GPG_FPR=""

if [ -n "${FLATPAK_GPG_PRIVATE_KEY:-}" ]; then
  printf '%s' "$FLATPAK_GPG_PRIVATE_KEY" > "$GPG_TMP/private.asc"
elif [ -f "${FLATPAK_GPG_KEY_FILE:-$DEFAULT_KEY_DIR/flatpak-gpg-private.asc}" ]; then
  cp "${FLATPAK_GPG_KEY_FILE:-$DEFAULT_KEY_DIR/flatpak-gpg-private.asc}" "$GPG_TMP/private.asc"
fi

if [ -f "$GPG_TMP/private.asc" ]; then
  PASS="${FLATPAK_GPG_PASSPHRASE:-}"
  if [ -z "$PASS" ] && [ -f "$DEFAULT_KEY_DIR/flatpak-gpg-info.txt" ]; then
    PASS="$(awk -F': ' '/^[[:space:]]*Passphrase:[[:space:]]*/ { sub(/^[[:space:]]*Passphrase:[[:space:]]*/, ""); print; exit }' "$DEFAULT_KEY_DIR/flatpak-gpg-info.txt")"
    if [ -z "$PASS" ]; then
      PASS="$(grep '^[[:space:]]*FLATPAK_GPG_PASSPHRASE=' "$DEFAULT_KEY_DIR/flatpak-gpg-info.txt" | head -n 1 | cut -d= -f2-)"
    fi
  fi

  cat > "$GPG_TMP/gpg-agent.conf" <<EOF
allow-loopback-pinentry
EOF
  printf '%s' "$PASS" > "$GPG_TMP/pass.txt"
  chmod 600 "$GPG_TMP/pass.txt"
  cat > "$GPG_TMP/gpg.conf" <<EOF
batch
pinentry-mode loopback
passphrase-file $GPG_TMP/pass.txt
EOF

  GNUPGHOME="$GPG_TMP" gpg --yes --import "$GPG_TMP/private.asc" >/dev/null 2>&1
  GPG_FPR="${FLATPAK_GPG_KEY_ID:-$(GNUPGHOME="$GPG_TMP" gpg --with-colons --list-secret-keys | awk -F: '$1=="fpr"{print $10; exit}')}"
  GNUPGHOME="$GPG_TMP" gpg --yes --export "$GPG_FPR" > "$GPG_TMP/pubkey.gpg"
  SIGN_ARGS=(--gpg-sign="$GPG_FPR" --gpg-homedir="$GPG_TMP")
  BUNDLE_SIGN_ARGS=(--gpg-keys="$GPG_TMP/pubkey.gpg" --gpg-sign="$GPG_FPR" --gpg-homedir="$GPG_TMP")
  echo "Signing Flatpak repository and bundle with GPG key: $GPG_FPR"
else
  echo "Warning: No Flatpak GPG key configured; building unsigned Flatpak."
fi

# Build Flatpak OSTree repository
if [ "${FP_BUILDER[0]}" = "flatpak" ]; then
  "${FP_BUILDER[@]:0:${#FP_BUILDER[@]}-1}" --filesystem="$GPG_TMP" --filesystem="$WORK_TMP" "${FP_BUILDER[${#FP_BUILDER[@]}-1]}" --force-clean --user --state-dir="$WORK_TMP/state" --repo="$REPO_DIR" "${SIGN_ARGS[@]}" "$BUILD_DIR" "$ROOT_DIR/flatpak/${APP_ID}.yml"
else
  "${FP_BUILDER[@]}" --force-clean --user --state-dir="$WORK_TMP/state" --repo="$REPO_DIR" "${SIGN_ARGS[@]}" "$BUILD_DIR" "$ROOT_DIR/flatpak/${APP_ID}.yml"
fi

# Export signed standalone .flatpak bundle
flatpak build-bundle "${BUNDLE_SIGN_ARGS[@]}" "$REPO_DIR" "$OUT_BUNDLE" "$APP_ID"

# Create & verify detached ASCII-armored signature when GPG signing is active
if [ -n "$GPG_FPR" ]; then
  GNUPGHOME="$GPG_TMP" gpg --batch --yes --armor --detach-sign --default-key "$GPG_FPR" --output "${OUT_BUNDLE}.asc" "$OUT_BUNDLE"
  GNUPGHOME="$GPG_TMP" gpg --verify "${OUT_BUNDLE}.asc" "$OUT_BUNDLE"
  echo "Detached GPG signature verified: ${OUT_BUNDLE}.asc"
fi

ls -lh "$OUT_BUNDLE"*
