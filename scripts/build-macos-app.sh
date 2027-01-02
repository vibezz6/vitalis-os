#!/bin/bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PACKAGE_DIR="$ROOT/desktop/MalexOS"
DIST_DIR="$ROOT/desktop/dist"
APP_DIR="$DIST_DIR/MalexOS.app"
ICON_PNG="$DIST_DIR/MalexOS-icon-1024.png"
ICONSET_DIR="$DIST_DIR/AppIcon.iconset"
ICNS_PATH="$DIST_DIR/AppIcon.icns"
BUNDLE_ID="app.malexos.desktop"
SIGNING_IDENTITY="${MALEXOS_SIGNING_IDENTITY:-MalexOS Local Signing}"
SIGNING_KEYCHAIN="${MALEXOS_SIGNING_KEYCHAIN:-$HOME/Library/Keychains/login.keychain-db}"

INSTALL=0
for arg in "$@"; do
  case "$arg" in
    --install) INSTALL=1 ;;
  esac
done

LSREGISTER="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
STAGE="$ROOT/desktop/dist/MalexOS.app"
DEST="/Applications/MalexOS.app"

mkdir -p "$DIST_DIR"

echo "Building MalexOS (release)…"
(
  cd "$PACKAGE_DIR"
  swift build -c release
)

BIN_DIR="$(cd "$PACKAGE_DIR" && swift build -c release --show-bin-path)"
BINARY="$BIN_DIR/MalexOS"
if [[ ! -x "$BINARY" ]]; then
  echo "Release binary not found at $BINARY" >&2
  exit 1
fi

echo "Rendering AppIcon…"
swift "$ROOT/scripts/generate-malexos-icon.swift" "$ICON_PNG"

rm -rf "$ICONSET_DIR"
mkdir -p "$ICONSET_DIR"
sips -z 16 16     "$ICON_PNG" --out "$ICONSET_DIR/icon_16x16.png" >/dev/null
sips -z 32 32     "$ICON_PNG" --out "$ICONSET_DIR/icon_16x16@2x.png" >/dev/null
sips -z 32 32     "$ICON_PNG" --out "$ICONSET_DIR/icon_32x32.png" >/dev/null
sips -z 64 64     "$ICON_PNG" --out "$ICONSET_DIR/icon_32x32@2x.png" >/dev/null
sips -z 128 128   "$ICON_PNG" --out "$ICONSET_DIR/icon_128x128.png" >/dev/null
sips -z 256 256   "$ICON_PNG" --out "$ICONSET_DIR/icon_128x128@2x.png" >/dev/null
sips -z 256 256   "$ICON_PNG" --out "$ICONSET_DIR/icon_256x256.png" >/dev/null
sips -z 512 512   "$ICON_PNG" --out "$ICONSET_DIR/icon_256x256@2x.png" >/dev/null
sips -z 512 512   "$ICON_PNG" --out "$ICONSET_DIR/icon_512x512.png" >/dev/null
sips -z 1024 1024 "$ICON_PNG" --out "$ICONSET_DIR/icon_512x512@2x.png" >/dev/null
iconutil -c icns "$ICONSET_DIR" -o "$ICNS_PATH"

echo "Assembling ${APP_DIR}..."
rm -rf "$APP_DIR"
mkdir -p "$APP_DIR/Contents/MacOS" "$APP_DIR/Contents/Resources"
cp "$BINARY" "$APP_DIR/Contents/MacOS/MalexOS"
chmod +x "$APP_DIR/Contents/MacOS/MalexOS"
cp "$PACKAGE_DIR/Resources/Info.plist" "$APP_DIR/Contents/Info.plist"
cp "$ICNS_PATH" "$APP_DIR/Contents/Resources/AppIcon.icns"
printf 'APPL????' > "$APP_DIR/Contents/PkgInfo"
rm -rf "$ICONSET_DIR" "$ICON_PNG" "$ICNS_PATH"

resolve_signing_identity() {
  local line=""
  line="$(security find-identity -v -p codesigning "$SIGNING_KEYCHAIN" 2>/dev/null \
    | grep -F "\"$SIGNING_IDENTITY\"" | head -n 1 || true)"
  if [[ -n "$line" ]]; then
    echo "trusted"
    return 0
  fi
  line="$(security find-identity -p codesigning "$SIGNING_KEYCHAIN" 2>/dev/null \
    | grep -F "\"$SIGNING_IDENTITY\"" | head -n 1 || true)"
  if [[ -n "$line" ]]; then
    echo "untrusted"
    return 0
  fi
  echo "none"
}

SIGN_STATUS="$(resolve_signing_identity)"
DESIGNATED_REQ="=designated => identifier \"$BUNDLE_ID\" and certificate leaf[subject.CN] = \"$SIGNING_IDENTITY\""

if [[ "$SIGN_STATUS" == "trusted" || "$SIGN_STATUS" == "untrusted" ]]; then
  echo "Signing MalexOS.app with \"$SIGNING_IDENTITY\" (stable designated requirement)…"
  if codesign --force --deep --sign "$SIGNING_IDENTITY" --requirements "$DESIGNATED_REQ" "$APP_DIR"; then
    codesign --verify --verbose "$APP_DIR"
    echo "Designated requirement:"
    codesign -dr - "$APP_DIR" 2>&1 | sed 's/^/  /'
    if [[ "$SIGN_STATUS" == "untrusted" ]]; then
      echo "" >&2
      echo "⚠ WARNING: \"$SIGNING_IDENTITY\" is in Keychain but not marked Always Trust for Code Signing." >&2
      echo "  For best macOS TCC stability, trust it in Keychain Access → login → \"$SIGNING_IDENTITY\" → Trust → Code Signing: Always Trust." >&2
      echo "" >&2
    fi
  else
    echo "⚠ WARNING: Signing with \"$SIGNING_IDENTITY\" failed; falling back to ad-hoc signing." >&2
    SIGN_STATUS="none"
  fi
fi

if [[ "$SIGN_STATUS" == "none" ]]; then
  cat >&2 <<EOF

========================================================================
⚠ WARNING: Falling back to ad-hoc codesign ("-").
  Ad-hoc signatures have NO stable designated requirement; every rebuild
  changes the binary cdhash and INVALIDATES macOS Screen Recording,
  Accessibility, Automation TCC grants, and Keychain ACLs.
  Fix permanently by running:
    ./scripts/setup-local-signing.sh
    ./scripts/reset-macos-permissions.sh
    ./scripts/build-macos-app.sh --install
========================================================================

EOF
  codesign --force --deep --sign - "$APP_DIR"
  codesign --verify --verbose "$APP_DIR"
fi

INSTALLER="$DIST_DIR/Install MalexOS.command"
cat > "$INSTALLER" <<'EOF'
#!/bin/bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
SRC="$DIR/MalexOS.app"
DEST="/Applications/MalexOS.app"
LSREGISTER="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"

if [[ ! -d "$SRC" ]]; then
  echo "MalexOS.app was not found next to this installer."
  exit 1
fi

stop_running_malexos() {
  if osascript -e 'application "MalexOS" is running' 2>/dev/null | grep -qi true; then
    osascript -e 'tell application "MalexOS" to quit' >/dev/null 2>&1 || true
  fi
  local i
  for i in $(seq 1 30); do
    if ! pgrep -x MalexOS >/dev/null 2>&1; then
      break
    fi
    sleep 0.1
  done
  if pgrep -x MalexOS >/dev/null 2>&1; then
    pkill -TERM -x MalexOS >/dev/null 2>&1 || true
    for i in $(seq 1 15); do
      if ! pgrep -x MalexOS >/dev/null 2>&1; then
        break
      fi
      sleep 0.1
    done
    if pgrep -x MalexOS >/dev/null 2>&1; then
      pkill -KILL -x MalexOS >/dev/null 2>&1 || true
      sleep 0.2
    fi
  fi
}

echo "Installing MalexOS to /Applications…"
stop_running_malexos
"$LSREGISTER" -u "$SRC" >/dev/null 2>&1 || true
"$LSREGISTER" -u "$DEST" >/dev/null 2>&1 || true
rm -rf "$DEST"
cp -R "$SRC" "$DEST"
"$LSREGISTER" -f "$DEST"
"$LSREGISTER" -u "$SRC" >/dev/null 2>&1 || true
rm -rf "$SRC"
open "$DEST"
EOF
chmod +x "$INSTALLER"

echo "Built $APP_DIR"
echo "Installer: $INSTALLER"

stop_running_malexos() {
  if osascript -e 'application "MalexOS" is running' 2>/dev/null | grep -qi true; then
    osascript -e 'tell application "MalexOS" to quit' >/dev/null 2>&1 || true
  fi
  local i
  for i in $(seq 1 30); do
    if ! pgrep -x MalexOS >/dev/null 2>&1; then
      break
    fi
    sleep 0.1
  done
  if pgrep -x MalexOS >/dev/null 2>&1; then
    pkill -TERM -x MalexOS >/dev/null 2>&1 || true
    for i in $(seq 1 15); do
      if ! pgrep -x MalexOS >/dev/null 2>&1; then
        break
      fi
      sleep 0.1
    done
    if pgrep -x MalexOS >/dev/null 2>&1; then
      pkill -KILL -x MalexOS >/dev/null 2>&1 || true
      sleep 0.2
    fi
  fi
}

install_single_app() {
  stop_running_malexos
  "$LSREGISTER" -u "$STAGE" >/dev/null 2>&1 || true
  "$LSREGISTER" -u "$DEST" >/dev/null 2>&1 || true
  rm -rf "$DEST"
  cp -R "$STAGE" "$DEST"
  "$LSREGISTER" -f "$DEST"
  "$LSREGISTER" -u "$STAGE" >/dev/null 2>&1 || true
  rm -rf "$STAGE"
  open "$DEST"
}

if [[ "$INSTALL" -eq 1 ]]; then
  echo "Installing single MalexOS.app to /Applications…"
  install_single_app
fi
