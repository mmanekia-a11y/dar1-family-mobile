#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

# ── Config ──────────────────────────────────────────────
MIN_SIM_OS="${IOS_MIN_SIM_OS:-26.5}"
SCHEME="${IOS_SCHEME:-Mantle}"
WORKSPACE="$PROJECT_ROOT/ios/Mantle.xcworkspace"

# ── Resolve pod binary ──────────────────────────────────
# 'pod' may not be on PATH when run outside a login shell
POD_BIN="$(command -v pod 2>/dev/null || \
           find /opt/homebrew/lib/ruby/gems -name pod -type f 2>/dev/null | head -1 || \
           find /usr/local/lib/ruby/gems  -name pod -type f 2>/dev/null | head -1)"
[[ -n "$POD_BIN" ]] || { echo "CocoaPods not found. Run: gem install cocoapods" >&2; exit 1; }

# ── Colours ─────────────────────────────────────────────
GREEN='\033[0;32m'; YELLOW='\033[1;33m'; RED='\033[0;31m'; NC='\033[0m'
info()  { echo -e "${GREEN}▶ $*${NC}"; }
warn()  { echo -e "${YELLOW}⚠ $*${NC}"; }
error() { echo -e "${RED}✖ $*${NC}" >&2; exit 1; }

cd "$PROJECT_ROOT"

# ── Parse flags ──────────────────────────────────────────
SKIP_PODS=0
RESET_CACHE=0
SIMULATORS=()

for arg in "$@"; do
  case $arg in
    --skip-pods)     SKIP_PODS=1 ;;
    --reset-cache)   RESET_CACHE=1 ;;
    --simulator=*)   SIMULATORS+=("${arg#--simulator=}") ;;
    --help)
      echo "Usage: $0 [--skip-pods] [--reset-cache] [--simulator=NAME ...]"
      echo "  --simulator=NAME  Target simulator (repeat for multiple instances)"
      echo "  --skip-pods       Skip pod install (faster when deps haven't changed)"
      echo "  --reset-cache     Clear Metro bundler cache before starting"
      echo ""
      echo "Examples:"
      echo "  $0"
      echo "  $0 --simulator='iPhone 17 Pro' --simulator='iPhone 15'"
      echo ""
      echo "Override SDK minimum via env vars:"
      echo "  IOS_SIMULATOR='iPhone 17' $0"
      echo "  IOS_MIN_SIM_OS='26.4' $0"
      exit 0 ;;
  esac
done

# Fall back to env var / default if no --simulator flags given
if [[ ${#SIMULATORS[@]} -eq 0 ]]; then
  SIMULATORS=("${IOS_SIMULATOR:-iPhone 17 Pro}")
fi

# ── Verify workspace exists ──────────────────────────────
[[ -d "$WORKSPACE" ]] || error "Workspace not found at $WORKSPACE. Run 'pod install' first."

# ── Pod install (once) ───────────────────────────────────
if [[ $SKIP_PODS -eq 0 ]]; then
  info "Installing CocoaPods..."
  (cd ios && "$POD_BIN" install --silent) || error "pod install failed."
  info "Pods installed."
else
  warn "Skipping pod install (--skip-pods)"
fi

# ── Resolve UDID for a simulator name, skipping already-used UDIDs ──────────
# $1 = simulator name, $2 = space-separated list of UDIDs to exclude
resolve_udid() {
  local name="$1"
  local exclude="${2:-}"
  local udid

  # Collect all matching UDIDs sorted by OS version descending
  local candidates
  candidates=$(xcrun simctl list devices available | \
    awk "/-- iOS /{runtime=\$0} /$name/{print runtime\" \"\$0}" | \
    awk -v min="$MIN_SIM_OS" '
      {
        ver = ""; uid = ""
        if (match($0, /iOS [0-9]+\.[0-9]+/)) {
          ver = substr($0, RSTART + 4, RLENGTH - 4)
        }
        if (match($0, /[A-F0-9-]{36}/)) {
          uid = substr($0, RSTART, RLENGTH)
        }
        if (ver != "" && uid != "" && ver+0 >= min+0) {
          print ver, uid
        }
      }
    ' | sort -rn | awk '{print $2}')

  # Fall back to any matching simulator if none meets MIN_SIM_OS
  if [[ -z "$candidates" ]]; then
    candidates=$(xcrun simctl list devices available | grep "$name" | grep -oE '[A-F0-9-]{36}')
  fi

  # Pick the first candidate not in the exclude list
  while IFS= read -r candidate; do
    if [[ -z "$candidate" ]]; then continue; fi
    if [[ " $exclude " != *" $candidate "* ]]; then
      udid="$candidate"
      break
    fi
  done <<< "$candidates"

  if [[ -z "${udid:-}" ]]; then
    # No unused UDID found — create a clone
    warn "No unused '$name' simulator available — creating a new one..."
    local runtime
    runtime=$(xcrun simctl list runtimes available | grep -oE 'iOS [0-9]+\.[0-9]+' | tail -1)
    local device_type
    device_type=$(xcrun simctl list devicetypes | grep "$name" | grep -oE 'com\.apple\.CoreSimulator\.SimDeviceType\.[^ ]+' | head -1)
    [[ -n "$runtime" && -n "$device_type" ]] || { echo "Cannot create simulator '$name': runtime or device type not found." >&2; return 1; }
    local rt_id
    rt_id=$(xcrun simctl list runtimes available | grep "$runtime" | grep -oE 'com\.apple\.CoreSimulator\.SimRuntime\.[^ ]+' | head -1)
    udid=$(xcrun simctl create "$name (clone)" "$device_type" "$rt_id")
    info "Created simulator '$name (clone)' with UDID $udid"
  fi

  echo "$udid"
}

# ── Boot all simulators ──────────────────────────────────
declare -a UDIDS=()
USED_UDIDS=""
for sim in "${SIMULATORS[@]}"; do
  udid=$(resolve_udid "$sim" "$USED_UDIDS") || exit 1
  USED_UDIDS="$USED_UDIDS $udid"
  UDIDS+=("$udid")
  status=$(xcrun simctl list devices | grep "$udid" | grep -oE 'Booted|Shutdown' || echo "Shutdown")
  if [[ "$status" != "Booted" ]]; then
    info "Booting $sim ($udid)..."
    xcrun simctl boot "$udid"
  else
    info "$sim already booted."
  fi
done

info "Opening Simulator app..."
open -a Simulator --args -CurrentDeviceUDID "${UDIDS[0]}"

# ── Clear Metro cache (optional) ─────────────────────────
if [[ $RESET_CACHE -eq 1 ]]; then
  info "Clearing Metro cache..."
  rm -rf "$TMPDIR/metro-*" "$TMPDIR/haste-*" 2>/dev/null || true
fi

# ── Start Metro once ─────────────────────────────────────
if lsof -ti :8081 &>/dev/null; then
  warn "Port 8081 already in use — reusing existing Metro process."
  METRO_PID=""
else
  info "Starting Metro bundler..."
  npx react-native start ${RESET_CACHE:+--reset-cache} &
  METRO_PID=$!
  sleep 3
fi

# ── Build and install on each simulator (parallel) ───────
declare -a BUILD_PIDS=()
for i in "${!SIMULATORS[@]}"; do
  sim="${SIMULATORS[$i]}"
  udid="${UDIDS[$i]}"
  info "Building $SCHEME for $sim (UDID $udid)..."
  npx react-native run-ios \
    --udid="$udid" \
    --scheme="$SCHEME" \
    --no-packager &
  BUILD_PIDS+=($!)
done

# Wait for all builds, report failures
FAILED=0
for i in "${!BUILD_PIDS[@]}"; do
  if wait "${BUILD_PIDS[$i]}"; then
    info "Done. App launched on ${SIMULATORS[$i]}."
  else
    warn "Build failed for ${SIMULATORS[$i]}."
    FAILED=1
  fi
done

[[ $FAILED -eq 0 ]] || error "One or more builds failed."

[[ -n "${METRO_PID:-}" ]] && wait "$METRO_PID"
