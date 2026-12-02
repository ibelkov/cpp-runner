#!/bin/sh
# Downloads the pinned toolchain assets. Fails loudly on any mismatch.
set -e
VERSION=0.2.0
BASE="https://unpkg.com/@live-codes/clang-wasm@${VERSION}"
DEST=public/clang

# sha256 of each file — recompute once with `sha256sum` after a trusted
# download, then pin. A changed checksum = supply-chain alarm, deploy stops.
SHA_clang="REPLACE_WITH_SHA256"
SHA_lld="REPLACE_WITH_SHA256"
SHA_memfs="REPLACE_WITH_SHA256"
SHA_sysroot="REPLACE_WITH_SHA256"

mkdir -p "$DEST/bin" "$DEST/js"

fetch() { # url, dest, expected-sha
  tmp=$(mktemp)
  curl -fsSL -o "$tmp" "$1"
  echo "$3  $tmp" | sha256sum -c - >/dev/null \
    || { echo "CHECKSUM MISMATCH for $1"; rm -f "$tmp"; exit 1; }
  mv "$tmp" "$2"
}

fetch "$BASE/dist/clang-wasm-toolchain.global.js" "$DEST/clang-wasm-toolchain.global.js" "$SHA_toolchain"
fetch "$BASE/dist/clang-wasm.global.js"           "$DEST/clang-wasm.global.js"           "$SHA_iife"

npx --package @live-codes/clang-wasm@$VERSION clang-wasm-copy-assets "$DEST"
# checksums for the copied bins are in $DEST/asset-receipts.json — verify:
(cd "$DEST" && node -e '
  const r = require("./asset-receipts.json");
  const crypto = require("crypto"), fs = require("fs");
  for (const [f, h] of Object.entries(r)) {
    const got = crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
    if (got !== h) { console.error("MISMATCH " + f); process.exit(1); }
  }
  console.log("receipts ok");
')
echo "toolchain assets ready ($VERSION)"
