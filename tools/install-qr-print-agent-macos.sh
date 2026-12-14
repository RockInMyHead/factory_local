#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
AGENT="$ROOT/tools/qr-print-agent.mjs"
PLIST="$HOME/Library/LaunchAgents/ru.openfactory.qr-print-agent.plist"
NODE_BIN="$(command -v node)"

if [[ -z "$NODE_BIN" ]]; then
  echo "Node.js не найден. Установите Node.js LTS и запустите установку снова." >&2
  exit 1
fi

mkdir -p "$HOME/Library/LaunchAgents"
cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>ru.openfactory.qr-print-agent</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE_BIN</string>
    <string>$AGENT</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>/tmp/openfactory-qr-print-agent.log</string>
  <key>StandardErrorPath</key>
  <string>/tmp/openfactory-qr-print-agent.err</string>
</dict>
</plist>
PLIST

launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"

echo "Open-Factory QR print agent установлен и запущен."
echo "Проверка HTTP:  http://127.0.0.1:37931/health"
echo "Проверка HTTPS: https://127.0.0.1:37932/health"
