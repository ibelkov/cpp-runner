#!/bin/sh
set -e
[ -f public/clang/runtime-manifest.v1.json ] || ./cdn.sh
DEST=/var/www/cpp-playground
SRC=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$DEST"
rsync -a --delete \
  --include='index.html' --include='style.css' \
  --include='app.js' --include='worker.js' \
  --include='vendor/***' \
  --include='public/***' \
  --exclude='*' \
  "$SRC/" "$DEST/"
chmod -R o+rX "$DEST"
echo "deployed to $DEST"
