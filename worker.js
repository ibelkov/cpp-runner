'use strict';

// ---------------------------------------------------------------------------
// Toolchain wiring
//
// This worker uses the browser build of @live-codes/clang-wasm:
// Clang 22 + lld + WASI sysroot, all compiled to WebAssembly (~28 MB compressed,
// unpacked and kept resident between runs — that is what makes warm compiles
// fast). Everything happens on this machine; there is no backend.
//
// The API (documented in the package README):
//   const compiler = await self.clangWasm.createCompiler('cpp', { baseUrl, std });
//   const { output, errors, exitCode, compileMs, runMs } =
//     await compiler.run(code, stdin);   // stdin: string, fed once, then EOF
//
// For production, self-host the assets so you do not depend on the demo host:
//   npx --package @live-codes/clang-wasm clang-wasm-copy-assets public/clang
// and point BASE_URL at your copy. The page must be opened over http(s)
// (any static server: npx serve, python -m http.server), not file://.
// ---------------------------------------------------------------------------

const IIFE_URL = 'https://unpkg.com/@live-codes/clang-wasm@0.2.0/dist/clang-wasm.global.js';
const BASE_URL = 'https://seorii.page/wasm-idle/clang/'; // demo host; replace with /clang/ when self-hosting

importScripts(IIFE_URL);

let compilerPromise = null;

function getCompiler() {
  if (!compilerPromise) {
    compilerPromise = self.clangWasm.createCompiler('cpp', {
      baseUrl: BASE_URL,
      std: 'gnu++20',
      onProgress: (v) => postMessage({ type: 'progress', value: v }),
    }).then((compiler) => {
      postMessage({ type: 'ready' });
      return compiler;
    });
  }
  return compilerPromise;
}

self.onmessage = async (e) => {
  const msg = e.data;
  try {
    if (msg.type === 'warm') {
      await getCompiler();
    } else if (msg.type === 'run') {
      const compiler = await getCompiler();
      postMessage({ type: 'compiling' });
      const res = await compiler.run(msg.code, msg.stdin || '');
      postMessage({ type: 'done', id: msg.id, ...res });
    }
  } catch (err) {
    postMessage({
      type: 'failed',
      id: msg && msg.id,
      message: (err && err.message) || String(err),
    });
    compilerPromise = null; // next run retries on a fresh compiler
  }
};

// ---------------------------------------------------------------------------
// TODO: true mid-run interactivity
//
// The API used above feeds stdin once and collects all output, so Run only
// returns after the program exits. For a terminal where the program blocks on
// `cin >>` while the user types, the low-level entry point is needed:
//
//   importScripts('https://unpkg.com/@live-codes/clang-wasm@0.2.0/dist/clang-wasm-toolchain.global.js');
//   const toolchain = await self.clangWasmToolchain.createToolchain({ baseUrl: BASE_URL });
//   // toolchain.runtime: compile / execute / memfs / getModule ...
//
// Plan:
//   1. page allocates a SharedArrayBuffer (requires COOP/COEP response headers,
//      so the static host needs a small config — see README)
//   2. in the stdin hook, the worker blocks with Atomics.wait until the page
//      writes a line into the buffer and calls Atomics.notify()
//   3. stdout/stderr are streamed to the page as they are written
// The package's own demo shows a worker-driven, streaming implementation to
// copy the exact option names from:
//   https://github.com/live-codes/clang-wasm  (worker.js)
// ---------------------------------------------------------------------------
