# C++ Playground — fully client-side

One page, one worker, no backend. Clang 22 + lld + a WASI sysroot, all compiled
to WebAssembly, run inside the browser: the page downloads the toolchain once
(~30 MB compressed, cached afterwards), then compiles and executes C++ locally.
Files live in `localStorage`; nothing leaves the machine.

## Quick start

    npx serve .        # or: python -m http.server 3000

Open http://localhost:3000 — the first Run triggers a one-time ~30 MB toolchain
download (progress is shown in the header). Later runs are fast.

## What works now

- Multiple files as tabs; the active file is what gets compiled. Add with `+`,
  close with the `×` on the tab, rename via a new file + copy (v1 keeps it simple).
- Everything autosaves to `localStorage` (debounced ~400 ms, flushed when the
  tab is hidden). Schema is versioned: `{ version, files: [{name, content}], active, mode }`.
- **Input only**: the stdin textarea is handed to the program once, then EOF —
  the classic competitive-programming flow.
- **Interactive**: type lines in the terminal pane (`Enter` collects a line,
  they are echoed); `Run` sends all collected lines as stdin followed by EOF.
  This is a batch engine with a terminal UX — see the roadmap below.
- Diagnostics: compiler/linker errors are shown red; successful runs show
  `exit code`, compile time and run time.

## Current limitations (know before relying on it)

- **No exceptions**: `try/catch/throw` fail to compile — a limit of this
  wasm toolchain build, not of C++. Plan problem-solving code accordingly.
- **Infinite loops freeze the worker.** A runaway `while(true)` blocks the
  worker thread; there is no timeout until you reload the page (v1 keeps the
  toolchain across reloads in cache, so recovery is cheap).
- **No filesystem, no sockets, no real threads.** `<thread>` compiles but
  `hardware_concurrency() == 0`.
- First compile of an `<iostream>`-heavy program takes ~3–8 s; warm recompiles
  ~0.1–3.5 s depending on header weight. `<ranges>/<span>` are the slow ones.
- `localStorage` is capped (~5 MB/origin) — plenty for sources; move to
  IndexedDB before you ever store more.
- Memory: budget a few hundred MB with the toolchain resident.

## Self-hosting the toolchain (recommended before real use)

The worker currently points `BASE_URL` at the demo's public asset host.
For independence from any third party:

    npx --package @live-codes/clang-wasm clang-wasm-copy-assets public/clang

This writes `runtime-manifest.v1.json`, `bin/{memfs,clang,lld}.wasm.gz`,
`bin/sysroot.tar.gz` (~28 MB) next to your page. Then in `worker.js` set:

    const BASE_URL = '/clang/';

## Roadmap: true mid-run interactivity

The engine change is contained in `worker.js` (see the TODO block there):
switch to the low-level `@live-codes/clang-wasm/toolchain` entry point, run the
artifact in the worker, and block its stdin on `Atomics.wait` against a
`SharedArrayBuffer` fed line-by-line from the page. Requirements: COOP/COEP
response headers (a one-line config on Netlify/Cloudflare Pages; plain GitHub
Pages does not support them), and verify the exact `execute()` option names
against the package's demo worker. After that the UI already speaks the right
protocol: `stdin-line` / `stdin-eof` events can be added without touching
`index.html`.

## Files

- `index.html` — UI: tabs, editor, mode toggle, stdin/terminal, output.
- `app.js` — state, persistence, tabs, worker messaging, rendering.
- `worker.js` — toolchain loading, compile+run, message protocol.
- Uses `@live-codes/clang-wasm` (MIT / Apache-2.0-with-LLVM-exception for the
  clang, lld, memfs and sysroot parts). Attributions ship in the package.
