#!/bin/sh
cd "$(dirname "$0")"
if command -v node >/dev/null 2>&1; then
  if [ ! -f node_modules/babylonjs/babylon.js ] || [ ! -f node_modules/three/build/three.module.js ] || [ ! -f node_modules/ws/index.js ] || [ ! -f node_modules/@silentbot1/nat-api/index.js ]; then
    npm install --no-audit --no-fund || exit 1
  fi
  node server.mjs
else
  printf '%s\n' 'Install Node.js LTS. The local server is required to save game content in assets.'
  exit 1
fi
