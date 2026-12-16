#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -f rooms/.run/rooms.pid ]; then
  pid="$(cat rooms/.run/rooms.pid)"
  if kill -0 "$pid" 2>/dev/null; then
    kill "$pid"
    echo "Сервис комнат остановлен (pid $pid)."
  else
    echo "Процесс $pid уже не работает."
  fi
  rm -f rooms/.run/rooms.pid
else
  echo "PID-файл не найден: сервис не запущен через rooms/start.sh."
fi
