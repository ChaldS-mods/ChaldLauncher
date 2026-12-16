#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p rooms/.run
if [ -f rooms/.run/rooms.pid ] && kill -0 "$(cat rooms/.run/rooms.pid)" 2>/dev/null; then
  echo "Сервис комнат уже запущен (pid $(cat rooms/.run/rooms.pid))."
  exit 0
fi
nohup node rooms/src/index.js > rooms/.run/rooms.log 2>&1 &
echo $! > rooms/.run/rooms.pid
sleep 2
if ! kill -0 "$(cat rooms/.run/rooms.pid)" 2>/dev/null; then
  echo "Сервис не запустился:"
  cat rooms/.run/rooms.log
  rm -f rooms/.run/rooms.pid
  exit 1
fi
cat rooms/.run/rooms.log
