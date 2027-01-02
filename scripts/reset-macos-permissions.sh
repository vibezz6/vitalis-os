#!/bin/bash
set -euo pipefail

BUNDLE_ID="${MALEXOS_BUNDLE_ID:-app.malexos.desktop}"
RESET_SCREEN=0
RESET_ACCESSIBILITY=0
RESET_AUTOMATION=0

if [[ $# -eq 0 ]]; then
  RESET_SCREEN=1
  RESET_ACCESSIBILITY=1
  RESET_AUTOMATION=1
else
  for arg in "$@"; do
    case "$arg" in
      --all)
        RESET_SCREEN=1
        RESET_ACCESSIBILITY=1
        RESET_AUTOMATION=1
        ;;
      --screen) RESET_SCREEN=1 ;;
      --accessibility) RESET_ACCESSIBILITY=1 ;;
      --automation) RESET_AUTOMATION=1 ;;
      -h|--help)
        cat <<EOF
Usage: $(basename "$0") [--all | --screen | --accessibility | --automation]

Clears stale ad-hoc cdhash TCC entries for $BUNDLE_ID using Apple's documented
tccutil CLI so macOS can store fresh grants bound to the stable code-signing
designated requirement.
EOF
        exit 0
        ;;
      *)
        echo "Unknown argument: $arg" >&2
        exit 2
        ;;
    esac
  done
fi

echo "Resetting macOS TCC entries for ${BUNDLE_ID}…"

if [[ "$RESET_SCREEN" -eq 1 ]]; then
  echo "  • tccutil reset ScreenCapture $BUNDLE_ID"
  tccutil reset ScreenCapture "$BUNDLE_ID"
fi

if [[ "$RESET_ACCESSIBILITY" -eq 1 ]]; then
  echo "  • tccutil reset Accessibility $BUNDLE_ID"
  tccutil reset Accessibility "$BUNDLE_ID"
fi

if [[ "$RESET_AUTOMATION" -eq 1 ]]; then
  echo "  • tccutil reset AppleEvents $BUNDLE_ID"
  tccutil reset AppleEvents "$BUNDLE_ID"
fi

cat <<EOF

✓ TCC entries cleared for $BUNDLE_ID.

Next one-time approval steps:
  1. Ensure /Applications/MalexOS.app was built with "MalexOS Local Signing":
       ./scripts/setup-local-signing.sh
       ./scripts/build-macos-app.sh --install
  2. Open MalexOS → Permissions Checklist (⌘, → Permissions Checklist…).
  3. Open System Settings → Privacy & Security → Screen & System Audio Recording:
       • Toggle MalexOS ON (if not listed, click + and select /Applications/MalexOS.app).
  4. Open System Settings → Privacy & Security → Accessibility:
       • Toggle MalexOS ON (if not listed, click + and select /Applications/MalexOS.app).
  5. Click "Quit & Relaunch MalexOS" so macOS refreshes CGPreflightScreenCaptureAccess().
EOF
