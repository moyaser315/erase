#!/bin/sh
# Builds dist/deleter-browser-<target-triple>: the bundle as a Node single executable.
# Needs the official nodejs.org Node >= 25.5 (Homebrew's cannot build a SEA): NODE_OFFICIAL=/path/to/node sh scripts/build-sea.sh
set -e
cd "$(dirname "$0")/.."
NODE_BIN="${NODE_OFFICIAL:-node}"
TRIPLE="$(node scripts/triple.mjs)"
OUT="dist/deleter-browser-$TRIPLE"
node scripts/build.mjs
printf '{\n  "main": "dist/bundle.cjs",\n  "output": "%s",\n  "disableExperimentalSEAWarning": true,\n  "useCodeCache": false\n}\n' "$OUT" > dist/sea-config.json
"$NODE_BIN" --build-sea dist/sea-config.json
case "$TRIPLE" in
  *apple-darwin) codesign -s - --force --options runtime --entitlements entitlements.plist "$OUT" ;;
esac
echo "built $OUT"
