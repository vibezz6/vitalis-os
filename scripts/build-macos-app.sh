#!/bin/bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PACKAGE_DIR="$ROOT/desktop/MalexOS"
DIST_DIR="$ROOT/desktop/dist"
APP_DIR="$DIST_DIR/MalexOS.app"
ICON_PNG="$DIST_DIR/MalexOS-icon-1024.png"
ICONSET_DIR="$DIST_DIR/AppIcon.iconset"
ICNS_PATH="$DIST_DIR/AppIcon.icns"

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

echo "Ad-hoc signing (no hardened runtime)…"
codesign --force --deep --sign - "$APP_DIR"
codesign --verify --verbose "$APP_DIR"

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
