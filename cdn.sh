#!/bin/sh
# Downloads the pinned toolchain assets. Fails loudly on any mismatch.
set -e
VERSION=0.2.0
BASE="https://unpkg.com/@live-codes/clang-wasm@${VERSION}"
DEST=public/clang

# sha256 of each file — recompute once with `sha256sum` after a trusted
# download, then pin. A changed checksum = supply-chain alarm, deploy stops.
SHA_clang="b1174438d9a67b7ff11e623541b9a0572c024a9e798084b9b021dd9da2da0874  clang.wasm.gz"
SHA_lld="f842a9b5df3c6d326f0260bfd313c11c2e22bc8b8ae0387deede9a4af55779cd  lld.wasm.gz"
SHA_memfs="cbca9e27ceafbca840603a39fc71e4f83bfb085237c8eab84fd0401ac76806c7  memfs.wasm.gz"
SHA_sysroot="195e8083bace1baf86014f134a210db354cd77825988eaac7d262161cf496c4f  sysroot.tar.gz"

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
