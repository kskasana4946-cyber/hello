#!/usr/bin/env sh
# Harbor Vale: install once, then start the game and open it in your browser.
cd "$(dirname "$0")" || exit 1
if ! command -v npm >/dev/null 2>&1; then
  echo "Node.js is required (version 18 or newer): https://nodejs.org" >&2
  exit 1
fi
[ -d node_modules ] || npm install || exit 1
npm run dev -- --open
