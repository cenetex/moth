#!/bin/bash
# Uploads Moth to Blazium with the key on the clipboard. The key is never shown or saved.
set -u
cd "$(dirname "$0")/.."
node blazium/build.js || exit 1
cd dist/blazium/phaser
words=$(pbpaste | tr -s '[:space:]' '\n' | grep -E '^[A-Za-z0-9_-]{24,}$' | grep -vE '^(BLAZIUM_|X-)')
BLAZIUM_ACCESS_TOKEN=$(echo "$words" | sed -n 1p)
BLAZIUM_SECRET_KEY=$(echo "$words" | sed -n 2p)
if [ -z "$BLAZIUM_ACCESS_TOKEN" ] || [ -z "$BLAZIUM_SECRET_KEY" ]; then
  echo "The clipboard does not hold both parts of the key. Copy the whole key box, then run this again."
  exit 1
fi
export BLAZIUM_ACCESS_TOKEN BLAZIUM_SECRET_KEY
c() { npx --yes @blazium-games/cli@0.1.35 "$@"; }
c info > /dev/null || { echo "That key did not work. Nothing was uploaded."; exit 1; }
echo "The key works. Uploading Moth."
c addfiles --asset addfiles.yml 2>&1 | tee ../upload.log
[ "${PIPESTATUS[0]}" = 0 ] || { echo "The upload failed. Tell Claude."; exit 1; }
pbcopy < /dev/null
echo "Done."
