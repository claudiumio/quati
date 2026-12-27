#!/usr/bin/env bash
# Installs a build as "Quati Dev.app" in ~/Applications and relaunches it without the window
# blinking (the repo's scripts/mac-app). Pass app arguments after the binary path:
#   apps/desktop/scripts/bundle.sh target/release/quati-desktop --live
#   MAC_APP_FLAGS="--wait-idle 20" apps/desktop/scripts/bundle.sh ...   (unattended rebuilds)
set -euo pipefail
cd "$(dirname "$0")/.."
BIN=${1:-../../target/release/quati-desktop}
shift || true
test -x "$BIN" || { echo "no binary at $BIN (build with: cargo build --release -p quati-desktop)" >&2; exit 1; }
APP_NAME=${QUATI_RUNE_APP_NAME:-Quati Dev}
BUNDLE_ID=${QUATI_RUNE_BUNDLE_ID:-io.github.claudiumio.quati.local}
# shellcheck disable=SC2086
exec ../../scripts/mac-app --name "$APP_NAME" --id "$BUNDLE_ID" --exe quati-desktop \
  --bin "$BIN" --icon assets/icon-dev/icon.icns ${MAC_APP_FLAGS:-} -- "$@"
