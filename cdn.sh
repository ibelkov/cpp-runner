#!/bin/sh
# Toolchain assets from the npm tarball (pinned version). No CDN in the path.
# Works on macOS (BSD tools) and in GitHub Actions CI.
set -e
VERSION=0.2.0
DEST=public/clang

# clean slate: no stale assets, no leftovers from previous versions
rm -rf "$DEST" package live-codes-clang-wasm-$VERSION.tgz
mkdir -p "$DEST/bin"

# one immutable tarball → JS bundles + bins, all from one source
npm pack @live-codes/clang-wasm@$VERSION
tar xzf live-codes-clang-wasm-$VERSION.tgz
cp package/dist/clang-wasm-toolchain.global.js \
   package/dist/clang-wasm.global.js "$DEST/"
rm -rf package live-codes-clang-wasm-$VERSION.tgz

# bins via the package's own copy tool
npx --yes --package @live-codes/clang-wasm@$VERSION clang-wasm-copy-assets "$DEST"

# sanity checks: the two entry points the worker imports must exist
test -f "$DEST/clang-wasm-toolchain.global.js"
test -f "$DEST/clang-warm.global.js" 2>/dev/null || test -f "$DEST/clang-wasm.global.js"

echo "toolchain assets ready ($VERSION)"

