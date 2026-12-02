#!/bin/sh
# Downloads the pinned toolchain assets. Fails loudly on any mismatch.
set -e
VERSION=0.2.0
BASE="https://unpkg.com/@live-codes/clang-wasm@${VERSION}"
DEST=public/clang

mkdir -p "$DEST/bin"

# sha256 (hex only) of the two JS entry bundles
SHA_TOOLCHAIN="693df0c68ed2863e86eb6055fedc907760e3f18f1bc6408a9960b4bd46116446"
SHA_IIFE="830144bee26fc9191d572e9fb010e4e171e1bbafaacd79250317b1a4d24c63f2"

# sha256sum-style lines (hash␣␣filename) for the copied bins
SHA_clang="b1174438d9a67b7ff11e623541b9a0572c024a9e798084b9b021dd9da2da0874  ${DEST}/bin/clang.wasm.gz"
SHA_lld="f842a9b5df3c6d326f0260bfd313c11c2e22bc8b8ae0387deede9a4af55779cd  ${DEST}/bin/lld.wasm.gz"
SHA_memfs="cbca9e27ceafbca840603a39fc71e4f83bfb085237c8eab84fd0401ac76806c7  ${DEST}/bin/memfs.wasm.gz"
SHA_sysroot="195e8083bace1baf86014f134a210db354cd77825988eaac7d262161cf496c4f  ${DEST}/bin/sysroot.tar.gz"

fetch() { # url, dest, hex-hash
  tmp=$(mktemp)
  echo "↓ $(basename "$1")"
  curl -fL --progress-bar -o "$tmp" "$1" \
    || { echo "DOWNLOAD FAILED: $1"; rm -f "$tmp"; exit 1; }
  printf '%s  %s\n' "$3" "$tmp" | sha256sum -c - >/dev/null \
    || { echo "CHECKSUM MISMATCH for $1"; rm -f "$tmp"; exit 1; }
  mv "$tmp" "$2"
}


fetch "$BASE/dist/clang-wasm-toolchain.global.js" "$DEST/clang-wasm-toolchain.global.js" "$SHA_TOOLCHAIN"
fetch "$BASE/dist/clang-wasm.global.js"           "$DEST/clang-wasm.global.js"           "$SHA_IIFE"

npx --package @live-codes/clang-wasm@$VERSION clang-wasm-copy-assets "$DEST"

# verify the copied bins against the pinned hashes (two-field format is
# exactly what sha256sum -c expects)
# cd "$DEST"
printf '%s\n' "$SHA_clang" "$SHA_lld" "$SHA_memfs" "$SHA_sysroot" | sha256sum -c -

echo "toolchain assets ready ($VERSION)"
