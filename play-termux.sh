#!/data/data/com.termux/files/usr/bin/sh
# Harbor Vale on Android, through Termux. The zip already holds the built game (dist/), so all
# this needs is a small web server; the game itself runs in the phone's browser (Chrome).
cd "$(dirname "$0")" || exit 1
PORT=${PORT:-8080}
if [ ! -f dist/index.html ]; then
  # No prebuilt copy (e.g. a git checkout): build it once with Node.
  command -v npm >/dev/null 2>&1 || pkg install -y nodejs || exit 1
  [ -d node_modules ] || npm install || exit 1
  npx vite build || exit 1
fi
command -v python >/dev/null 2>&1 || pkg install -y python || exit 1
echo ""
echo "  Harbor Vale is running. Open this in Chrome on the phone:"
echo "      http://localhost:$PORT"
echo "  (Settings > Graphics > Low is best on phones. Ctrl+C here to stop.)"
echo ""
command -v termux-open-url >/dev/null 2>&1 && (sleep 2; termux-open-url "http://localhost:$PORT") &
cd dist && exec python -m http.server "$PORT" --bind 127.0.0.1
