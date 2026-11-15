#!/bin/sh
cd "$(dirname "$0")" || exit 1
export ROOM_PORT="${ROOM_PORT:-30000}"
export ROOM_HOST="${ROOM_HOST:-::}"
printf '%s\n' "PerspectiveVTT: direct hosting on TCP $ROOM_PORT. Stop Foundry if it uses this port."
exec sh ./start-linux-macos.sh
