#!/bin/bash
# Saves the Blazium deploy key on the clipboard as GitHub secrets. The key is never shown.
set -eu
words=$(pbpaste | tr -s '[:space:]' '\n' | grep -E '^[A-Za-z0-9_-]{24,}$' | grep -vE '^(BLAZIUM_|X-)' || true)
token=$(echo "$words" | sed -n 1p)
secret=$(echo "$words" | sed -n 2p)
if [ -z "$token" ] || [ -z "$secret" ]; then
  echo "The clipboard does not hold both parts of the key. Copy the whole key box, then run this again."
  exit 1
fi
BLAZIUM_ACCESS_TOKEN=$token BLAZIUM_SECRET_KEY=$secret npx --yes @blazium-games/cli@0.1.35 info > /dev/null ||
  { echo "That key did not work. Nothing was saved."; exit 1; }
printf %s "$token" | gh secret set BLAZIUM_ACCESS_TOKEN -R cenetex/moth
printf %s "$secret" | gh secret set BLAZIUM_SECRET_KEY -R cenetex/moth
pbcopy < /dev/null
echo "Done."
