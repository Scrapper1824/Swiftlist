#!/usr/bin/env bash
# Sets up the hidden Chromium Swiftlist uses for stores that turn away plain requests.
# Safe to run again. Run from the Swiftlist folder:  sudo bash scripts/install-browser.sh
set -euo pipefail

APP_DIR="${APP_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
SVC_USER="${SVC_USER:-$(stat -c %U "$APP_DIR")}"
SVC_HOME="$(getent passwd "$SVC_USER" | cut -d: -f6)"
CLI="$APP_DIR/node_modules/playwright-core/cli.js"

[ "$(id -u)" -eq 0 ] || { echo "Run with sudo: sudo bash scripts/install-browser.sh" >&2; exit 1; }
[ -f "$CLI" ] || { echo "Swiftlist's packages aren't installed yet (missing $CLI). Update Swiftlist first." >&2; exit 1; }
NODE_BIN="$(command -v node)"

echo "🦊 Installing the libraries Chromium needs (apt)…"
(cd "$APP_DIR" && "$NODE_BIN" "$CLI" install-deps chromium)

echo "🦊 Downloading Chromium for the ${SVC_USER} user…"
(cd "$APP_DIR" && runuser -u "$SVC_USER" -- env HOME="$SVC_HOME" PATH="$PATH" "$NODE_BIN" "$CLI" install --no-shell chromium)

if [ -z "${NO_RESTART:-}" ] && systemctl list-unit-files swiftlist.service >/dev/null 2>&1 && systemctl is-active --quiet swiftlist; then
  systemctl restart swiftlist
  echo "🦊 Restarted Swiftlist. Items that failed recently get another try in about 20 seconds."
fi
echo "🦊 Done. Admin → Store reader should now say the hidden browser is ready."
