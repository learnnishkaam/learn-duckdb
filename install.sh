#!/usr/bin/env bash
set -euo pipefail

REPO="learnnishkaam/learn-duckdb"
APP_NAME="Learn DuckDB"
APP_ID="io.github.learnnishkaam.LearnDuckDB"
WEB_URL="https://learnnishkaam.github.io/learn-duckdb/"
RELEASES_URL="https://github.com/${REPO}/releases/latest"
RELEASES_API="https://api.github.com/repos/${REPO}/releases/latest"
FLATHUB_REPO="https://dl.flathub.org/repo/flathub.flatpakrepo"

# --- Terminal styling (respects NO_COLOR and non-TTY) ---
IS_TTY=0
if [ -t 1 ] && [ "${TERM:-}" != "dumb" ]; then
  IS_TTY=1
fi

if [ "$IS_TTY" -eq 1 ] && [ -z "${NO_COLOR:-}" ]; then
  C_RESET='\033[0m'
  C_BOLD='\033[1m'
  C_DIM='\033[2m'
  C_YELLOW='\033[33m'
  C_CYAN='\033[36m'
  C_GREEN='\033[32m'
  C_RED='\033[31m'
else
  C_RESET=''
  C_BOLD=''
  C_DIM=''
  C_YELLOW=''
  C_CYAN=''
  C_GREEN=''
  C_RED=''
fi

SPINNER_PID=""
TMP_DIR=""
INSTALL_SCOPE="${LEARN_DUCKDB_SCOPE:-}"
NON_INTERACTIVE=0

cleanup() {
  if [ -n "${SPINNER_PID}" ] && kill -0 "${SPINNER_PID}" 2>/dev/null; then
    kill "${SPINNER_PID}" 2>/dev/null || true
    wait "${SPINNER_PID}" 2>/dev/null || true
  fi
  if [ "$IS_TTY" -eq 1 ]; then
    printf '\033[?25h' >&2 || true
  fi
  if [ -n "${TMP_DIR}" ] && [ -d "${TMP_DIR}" ]; then
    rm -rf "${TMP_DIR}"
  fi
}
trap cleanup EXIT INT TERM

print_usage() {
  cat <<EOF
${APP_NAME} Linux Flatpak Installer

Usage:
  curl -fsSL https://raw.githubusercontent.com/${REPO}/main/install.sh | bash
  ./install.sh [--user | --system] [--yes] [--help]

Options:
  --user     Install for the current user only (no root password required)
  --system   Install system-wide for all users (requires sudo / root)
  -y, --yes  Skip interactive prompts (defaults to --user unless --system is set)
  -h, --help Show this help message

Environment:
  LEARN_DUCKDB_SCOPE=user|system   Pre-select install scope
  NO_COLOR=1                       Disable ANSI colors
EOF
}

parse_args() {
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --user)
        INSTALL_SCOPE="user"
        ;;
      --system)
        INSTALL_SCOPE="system"
        ;;
      -y|--yes)
        NON_INTERACTIVE=1
        ;;
      -h|--help)
        print_usage
        exit 0
        ;;
      *)
        step_fail "Unknown option: $1 (run with --help for usage)"
        exit 1
        ;;
    esac
    shift
  done
}

print_header() {
  printf '\n'
  printf "  ${C_BOLD}${C_YELLOW}%s${C_RESET} ${C_DIM}Linux Flatpak Installer${C_RESET}\n" "$APP_NAME"
  printf "  ${C_DIM}%s${C_RESET}\n\n" "$WEB_URL"
}

step_ok() {
  printf "  ${C_GREEN}✓${C_RESET} %s\n" "$1"
}

step_warn() {
  printf "  ${C_YELLOW}⚠${C_RESET} %s\n" "$1"
}

step_fail() {
  printf "  ${C_RED}✗${C_RESET} %s\n" "$1" >&2
}

run_with_spinner() {
  local msg="$1"
  shift

  if [ "$IS_TTY" -eq 0 ]; then
    printf "  - %s\n" "$msg"
    "$@"
    return $?
  fi

  local err_file="${TMP_DIR}/step.err"
  : > "$err_file"

  printf '\033[?25l' >&2
  "$@" > /dev/null 2> "$err_file" &
  local cmd_pid=$!

  local frames='⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'
  local i=0
  (
    while kill -0 "$cmd_pid" 2>/dev/null; do
      local ch="${frames:$((i % ${#frames})):1}"
      printf "\r  ${C_YELLOW}%s${C_RESET} %s" "$ch" "$msg"
      i=$((i + 1))
      sleep 0.08
    done
  ) &
  SPINNER_PID=$!

  local rc=0
  wait "$cmd_pid" || rc=$?

  kill "$SPINNER_PID" 2>/dev/null || true
  wait "$SPINNER_PID" 2>/dev/null || true
  SPINNER_PID=""

  printf "\r\033[K"
  printf '\033[?25h' >&2

  if [ "$rc" -eq 0 ]; then
    step_ok "$msg"
  else
    step_fail "$msg"
    if [ -s "$err_file" ]; then
      printf '\n' >&2
      sed 's/^/    /' "$err_file" >&2
    fi
  fi
  return "$rc"
}

format_bytes() {
  local bytes="${1:-0}"
  if [ "$bytes" -ge 1048576 ]; then
    awk -v b="$bytes" 'BEGIN { printf "%.1f MB", b / 1048576 }'
  elif [ "$bytes" -ge 1024 ]; then
    awk -v b="$bytes" 'BEGIN { printf "%.0f KB", b / 1024 }'
  else
    printf "%d B" "$bytes"
  fi
}

download_with_progress() {
  local msg="$1"
  local url="$2"
  local out="$3"

  if [ "$IS_TTY" -eq 0 ]; then
    printf "  - %s\n" "$msg"
    curl -fsSL "$url" -o "$out"
    return $?
  fi

  local total=0
  total="$(curl -fsSLI "$url" 2>/dev/null | tr -d '\r' | awk 'tolower($1)=="content-length:" { v=$2 } END { print v+0 }')"

  local err_file="${TMP_DIR}/download.err"
  : > "$err_file"

  printf '\033[?25l' >&2
  curl -fsSL "$url" -o "$out" 2> "$err_file" &
  local dl_pid=$!

  local frames='⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'
  local bar_width=22
  local i=0
  local start_ts
  start_ts="$(date +%s)"

  while kill -0 "$dl_pid" 2>/dev/null; do
    local ch="${frames:$((i % ${#frames})):1}"
    local cur=0
    if [ -f "$out" ]; then
      cur="$(wc -c < "$out" 2>/dev/null || echo 0)"
    fi

    local now_ts
    now_ts="$(date +%s)"
    local elapsed=$((now_ts - start_ts))
    if [ "$elapsed" -lt 1 ]; then elapsed=1; fi
    local speed=$((cur / elapsed))
    local speed_str
    speed_str="$(format_bytes "$speed")/s"

    if [ "$total" -gt 0 ]; then
      local pct=$((cur * 100 / total))
      if [ "$pct" -gt 100 ]; then pct=100; fi
      local filled=$((pct * bar_width / 100))
      local empty=$((bar_width - filled))
      local bar_fill=""
      local bar_empty=""
      if [ "$filled" -gt 0 ]; then
        bar_fill="$(printf '%*s' "$filled" '' | tr ' ' '#')"
      fi
      if [ "$empty" -gt 0 ]; then
        bar_empty="$(printf '%*s' "$empty" '' | tr ' ' '-')"
      fi
      printf "\r\033[K  ${C_YELLOW}%s${C_RESET} %s  ${C_YELLOW}[%s%s]${C_RESET} %3d%%  ${C_DIM}%s${C_RESET}" \
        "$ch" "$msg" "$bar_fill" "$bar_empty" "$pct" "$speed_str"
    else
      local cur_str
      cur_str="$(format_bytes "$cur")"
      printf "\r\033[K  ${C_YELLOW}%s${C_RESET} %s  ${C_DIM}%s  %s${C_RESET}" \
        "$ch" "$msg" "$cur_str" "$speed_str"
    fi

    i=$((i + 1))
    sleep 0.1
  done

  local rc=0
  wait "$dl_pid" || rc=$?
  printf "\r\033[K"
  printf '\033[?25h' >&2

  if [ "$rc" -eq 0 ]; then
    step_ok "$msg"
  else
    step_fail "$msg"
    if [ -s "$err_file" ]; then
      printf '\n' >&2
      sed 's/^/    /' "$err_file" >&2
    fi
  fi
  return "$rc"
}

detect_platform() {
  if [ -n "${TERMUX_VERSION:-}" ] || [[ "${PREFIX:-}" == *"com.termux"* ]] || [ "$(uname -o 2>/dev/null || true)" = "Android" ]; then
    echo "android"
    return
  fi

  local sys
  sys="$(uname -s 2>/dev/null || echo unknown)"
  case "$sys" in
    Linux)
      if grep -qiE '(microsoft|wsl)' /proc/version 2>/dev/null; then
        echo "wsl"
      else
        echo "linux"
      fi
      ;;
    Darwin)
      echo "macos"
      ;;
    MINGW*|MSYS*|CYGWIN*)
      echo "windows"
      ;;
    *)
      echo "unsupported"
      ;;
  esac
}

unsupported_exit() {
  local platform="$1"
  step_warn "Unsupported environment for Flatpak desktop installer: ${platform}"
  printf '\n'
  printf "  %s is available across platforms:\n" "$APP_NAME"
  printf "    ${C_YELLOW}•${C_RESET} Linux x86_64 Desktop (Flatpak): run this script on Linux\n"
  printf "    ${C_YELLOW}•${C_RESET} Android APK: ${C_CYAN}%s${C_RESET}\n" "$RELEASES_URL"
  printf "    ${C_YELLOW}•${C_RESET} Browser (macOS / Windows / Mobile): ${C_BOLD}%s${C_RESET}\n\n" "$WEB_URL"
  exit 0
}

check_flatpak() {
  if command -v flatpak >/dev/null 2>&1; then
    step_ok "Flatpak detected ($(flatpak --version 2>/dev/null | head -n 1))"
    return 0
  fi

  step_fail "Flatpak is not installed on this system."
  printf '\n'
  printf "  Install Flatpak first, then re-run this script:\n"
  printf "    ${C_DIM}Ubuntu / Debian:${C_RESET}  sudo apt install flatpak\n"
  printf "    ${C_DIM}Fedora:${C_RESET}           sudo dnf install flatpak\n"
  printf "    ${C_DIM}Arch Linux:${C_RESET}       sudo pacman -S flatpak\n"
  printf "    ${C_DIM}openSUSE:${C_RESET}         sudo zypper install flatpak\n\n"
  exit 1
}

choose_install_scope() {
  if [ -n "$INSTALL_SCOPE" ]; then
    case "$INSTALL_SCOPE" in
      user|system)
        step_ok "Install scope: --${INSTALL_SCOPE}"
        return 0
        ;;
      *)
        step_fail "Invalid install scope '${INSTALL_SCOPE}'. Use 'user' or 'system'."
        exit 1
        ;;
    esac
  fi

  # Default cleanly to user in non-interactive sessions
  if [ "$NON_INTERACTIVE" -eq 1 ] || [ ! -r /dev/tty ]; then
    INSTALL_SCOPE="user"
    step_ok "Install scope: --user (default)"
    return 0
  fi

  printf "  ${C_BOLD}Choose Flatpak installation scope:${C_RESET}\n"
  printf "    ${C_YELLOW}[1]${C_RESET} Current user only (${C_CYAN}--user${C_RESET})   ${C_DIM}Recommended — no password required${C_RESET}\n"
  printf "    ${C_YELLOW}[2]${C_RESET} System-wide (${C_CYAN}--system${C_RESET})       ${C_DIM}Available to all users — requires password${C_RESET}\n"
  printf "  Select scope [1]: "

  local choice=""
  read -r choice < /dev/tty || choice="1"

  case "$choice" in
    2|system|System|SYSTEM)
      INSTALL_SCOPE="system"
      ;;
    *)
      INSTALL_SCOPE="user"
      ;;
  esac

  step_ok "Selected install scope: --${INSTALL_SCOPE}"
}

ensure_system_auth() {
  if [ "$INSTALL_SCOPE" != "system" ] || [ "$(id -u)" -eq 0 ]; then
    return 0
  fi

  if ! command -v sudo >/dev/null 2>&1; then
    step_fail "System-wide installation requires 'sudo' or running as root (or use --user)."
    exit 1
  fi

  printf '\n'
  printf "  ${C_DIM}Administrator password required for system-wide Flatpak install:${C_RESET}\n"
  if ! sudo -v; then
    step_fail "Authentication cancelled or failed."
    exit 1
  fi
  step_ok "Administrator access granted"
}

run_flatpak() {
  if [ "$INSTALL_SCOPE" = "system" ] && [ "$(id -u)" -ne 0 ]; then
    sudo flatpak "$@"
  else
    flatpak "$@"
  fi
}

ensure_flathub_remote() {
  if flatpak remotes "--${INSTALL_SCOPE}" --columns=name 2>/dev/null | grep -qx 'flathub'; then
    step_ok "Flathub remote configured (--${INSTALL_SCOPE})"
    return 0
  fi

  run_with_spinner "Adding Flathub remote (--${INSTALL_SCOPE}) for GNOME runtime" \
    run_flatpak remote-add "--${INSTALL_SCOPE}" --if-not-exists flathub "$FLATHUB_REPO"
}

extract_flatpak_url() {
  local json="$1"
  printf '%s' "$json" \
    | grep -oE '"browser_download_url"[[:space:]]*:[[:space:]]*"[^"]+"' \
    | sed -E 's/.*"([^"]+)"$/\1/' \
    | grep -E '\.flatpak$' \
    | grep -vE '\.asc$' \
    | head -n 1 || true
}

extract_tag_name() {
  local json="$1"
  printf '%s' "$json" \
    | grep -oE '"tag_name"[[:space:]]*:[[:space:]]*"[^"]+"' \
    | head -n 1 \
    | sed -E 's/.*"([^"]+)"$/\1/' || true
}

main() {
  parse_args "$@"
  print_header

  if ! command -v curl >/dev/null 2>&1; then
    step_fail "curl is required to download ${APP_NAME}."
    exit 1
  fi

  local platform
  platform="$(detect_platform)"
  if [ "$platform" != "linux" ]; then
    unsupported_exit "$platform"
  fi

  local arch
  arch="$(uname -m)"
  if [ "$arch" != "x86_64" ] && [ "$arch" != "amd64" ]; then
    unsupported_exit "Linux (${arch})"
  fi

  TMP_DIR="$(mktemp -d)"

  check_flatpak
  choose_install_scope
  ensure_system_auth
  ensure_flathub_remote

  local release_json=""
  local release_err="${TMP_DIR}/release.err"
  if ! release_json="$(curl -fsSL -H 'Accept: application/vnd.github+json' "$RELEASES_API" 2>"$release_err")"; then
    step_fail "Could not reach GitHub Releases API."
    if [ -s "$release_err" ]; then
      sed 's/^/    /' "$release_err" >&2
    fi
    exit 1
  fi

  local tag_name=""
  local download_url=""
  tag_name="$(extract_tag_name "$release_json")"
  download_url="$(extract_flatpak_url "$release_json")"

  if [ -z "$download_url" ]; then
    step_fail "No stable Linux Flatpak (.flatpak) asset found in the latest GitHub Release (${tag_name:-unknown})."
    printf "  Check releases manually at: ${C_CYAN}%s${C_RESET}\n\n" "$RELEASES_URL" >&2
    exit 1
  fi

  step_ok "Found latest stable release: ${tag_name:-latest}"

  local bundle_path="${TMP_DIR}/learn-duckdb.flatpak"
  download_with_progress "Downloading ${APP_NAME} ${tag_name:-} Flatpak" "$download_url" "$bundle_path"

  run_with_spinner "Installing ${APP_NAME} (--${INSTALL_SCOPE}) and resolving Flatpak runtime" \
    run_flatpak install "--${INSTALL_SCOPE}" -y --noninteractive --bundle --reinstall "$bundle_path"

  printf '\n'
  printf "  ${C_GREEN}${C_BOLD}Installed!${C_RESET} ${C_BOLD}%s %s${C_RESET} is ready (${INSTALL_SCOPE} install).\n" "$APP_NAME" "${tag_name:-}"
  printf "    ${C_DIM}Launch:${C_RESET}     App menu or ${C_CYAN}flatpak run %s${C_RESET}\n" "$APP_ID"
  printf "    ${C_DIM}Uninstall:${C_RESET}  ${C_CYAN}flatpak uninstall --%s %s${C_RESET}\n\n" "$INSTALL_SCOPE" "$APP_ID"
}

main "$@"
