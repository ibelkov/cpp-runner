# C++ Playground — fully client-side

One page, one worker, no backend. Clang 22 + lld + a WASI sysroot, all compiled
to WebAssembly, run inside the browser: the page downloads the toolchain once
(~30 MB compressed, cached afterwards), then compiles and executes C++ locally.
Files live in `localStorage`; nothing leaves the machine.

## Quick start

  local:
    BASE_URL='/public/clang/'
    npx --package @live-codes/clang-wasm clang-wasm-copy-assets public/clang

    npx serve .        # or: python -m http.server 3000

Open http://localhost:3000 — the first Run triggers a one-time ~30 MB toolchain
download (progress is shown in the header). Later runs are fast.

## Deploy

```
git clone <repo> ~/apps/cpp-playground
cd ~/apps/cpp-playground && ./deploy.sh
ln -s /var/www/cpp-playground /srv/www/example.com/run
```

Проверка синтаксиса и перезапуск:

`nginx -t && systemctl reload nginx.`

4. Чек-лист проверки

```bash

curl -sI https://example.com/run/ | grep -Ei 'HTTP|cross-origin|cache-control'
# → 200, COOP same-origin, COEP require-corp, no-cache

curl -sI https://example.com/run/public/clang/bin/clang.wasm.gz | grep -Ei 'HTTP|cache-control|content-encoding|cross-origin'
# → 200, immutable, БЕЗ Content-Encoding (иначеloader получает распакованное дважды), изоляция

curl -sI https://example.com/run/worker.js | grep -Ei 'HTTP|cross-origin|cache-control'
# → 200, изоляция, no-cache
```

## What works now

- Multiple files as tabs; the active file is what gets compiled. Add with `+`,
  close with the `×` on the tab. Everything autosaves to `localStorage`
  (debounced ~400 ms, flushed when the tab is hidden; versioned schema).
- **Input only**: the stdin textarea is handed to the program once, then EOF —
  the classic competitive-programming flow.
- **Interactive**: a live terminal. The program runs as it compiles; whenever
  it reaches `cin >>` it blocks until you type a line and press Enter. Its
  output streams into the terminal as it is produced. The `EOF (Ctrl+D)` button
  closes stdin so programs that read to end-of-input finish.
- **Stop**: terminates the worker (the only reliable kill for a runaway
  program) and recreates it warm from the browser cache. Works in both modes.
- Diagnostics: batch mode shows exact compiler/linker errors; interactive mode
  reports a compile failure as a message (see limitations) — switch to
  Input only to see the exact error lines.

## Current limitations (know before relying on it)

- **No exceptions**: `try/catch/throw` fail to compile — a limit of this
  wasm toolchain build, not of C++.
- **No filesystem, no sockets, no real threads.** `<thread>` compiles but
  `hardware_concurrency() == 0`.
- First compile of an `<iostream>`-heavy program takes ~3–8 s; warm recompiles
  ~0.1–3.5 s depending on header weight. `<ranges>/<span>` are the slow ones.
- **Interactive diagnostics are less detailed**: the low-level compile path
  reports failure as an error message; exact `file:line:col` diagnostics come
  from the batch path. A later step is to capture the runtime's stdout during
  compile and route it to the same red pane.
- `localStorage` is capped (~5 MB/origin) — plenty for sources; move to
  IndexedDB before you ever store more.

## The one seam to check

`worker.js` drives the low-level toolchain (`toolchain.runtime.compileArtifact`
→ `toolchain.execute(artifact, {args, stdin, stdout, stderr})`) with `stdin` as
an **async callback** — that is what makes the program block on `cin >>` while
you type. The shapes are taken from the demo's README; if the first interactive
run throws with an option/shape error, open the console: the worker logs the
real API surface at init (`api-probe`), and the option names live in one place,
`interactiveOptions()` in worker.js. Fallback plan (same call sites, one diff):
SharedArrayBuffer + `Atomics.wait`, which additionally requires COOP/COEP
response headers on the static host.

## Self-hosting the toolchain (recommended before real use)

The worker currently points `BASE_URL` at the demo's public asset host.
For independence from any third party:

    npx --package @live-codes/clang-wasm clang-wasm-copy-assets public/clang

This writes `runtime-manifest.v1.json`, `bin/{memfs,clang,lld}.wasm.gz`,
`bin/sysroot.tar.gz` (~28 MB) next to your page. Then in `worker.js` set:

    const BASE_URL = '/clang/';

## Files

- `index.html` — UI: tabs, editor, mode toggle, stdin/terminal, output.
- `app.js` — state, persistence, tabs, worker messaging, terminal handling.
- `worker.js` — toolchain loading, batch + interactive pipelines, message protocol.
- Uses `@live-codes/clang-wasm` (MIT / Apache-2.0-with-LLVM-exception for the
  clang, lld, memfs and sysroot parts). Attributions ship in the package.
