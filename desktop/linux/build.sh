#!/bin/bash
# Prerequisites: current production dist and server/node_modules from npm ci.
set -euo pipefail
cd "$(dirname "$0")/.."
npm --prefix .. run build:local
mkdir -p release/linux
cd release/linux
curl -fsSL https://github.com/electron/electron/releases/download/v45.7.0/electron-v45.7.0-linux-x64.zip -o electron.zip
curl -fsSL https://registry.npmjs.org/node-linux-x64/22.22.0 -o stable.json
curl -fsSL https://registry.npmjs.org/node-linux-x64/-/node-linux-x64-22.22.0.tgz -o stable.tgz
cd ../..
python3 linux/package.py release/linux
python3 linux/verify.py release/linux/OpenFactory-Sklad-1.0.14-amd64.deb
python3 linux/manual/bundle.py release/linux
