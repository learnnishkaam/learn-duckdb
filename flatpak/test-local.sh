#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_ID="io.github.learnnishkaam.LearnDuckDB"
BUNDLE_PATH="${1:-$(ls -t "$ROOT_DIR"/flatpak/dist/*.flatpak 2>/dev/null | head -n 1 || true)}"

if [ -z "$BUNDLE_PATH" ] || [ ! -f "$BUNDLE_PATH" ]; then
  echo "No .flatpak bundle found in flatpak/dist/."
  exit 1
fi

TMP_FP="$(mktemp -d)"
trap 'rm -rf "$TMP_FP"' EXIT INT TERM

echo "Installing $(basename "$BUNDLE_PATH") into isolated temp sandbox..."
FLATPAK_USER_DIR="$TMP_FP" flatpak install --user -y "$BUNDLE_PATH"

echo "Launching $APP_ID (close window or press Ctrl+C to stop and clean up)..."
FLATPAK_USER_DIR="$TMP_FP" flatpak run --user "$APP_ID"
