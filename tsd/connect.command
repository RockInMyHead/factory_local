#!/bin/sh
set -eu
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! curl -fsS --max-time 3 http://127.0.0.1:3101/api/health >/dev/null; then
  echo "Сначала запустите локальный сервер склада."
  exit 1
fi
if ! curl -sS --cacert .local/server.pem --max-time 2 https://127.0.0.1:3443/ >/dev/null 2>&1; then
  node gateway.mjs &
  pid=$!
  trap 'kill "$pid" 2>/dev/null || true' EXIT
  sleep 1
  kill -0 "$pid"
fi
adb -d reverse tcp:3443 tcp:3443
adb -d install -r ../outputs/OpenFactory-TSD.apk
adb -d shell am start -n ru.openfactory.terminal/.Terminal
echo "ТСД подключён. После отключения USB запустите этот файл повторно."
if [ -n "${pid:-}" ]; then
  echo "Не закрывайте окно до завершения работы."
  wait "$pid"
fi
