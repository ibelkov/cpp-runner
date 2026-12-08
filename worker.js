'use strict';

// Toolchain wiring — @live-codes/clang-wasm, two entry points:
//
//  1. High-level (batch, "Input only" mode) — verified API:
//       self.clangWasm.createCompiler('cpp', { baseUrl, std })
//       const { output, errors, exitCode, compileMs, runMs } =
//         await compiler.run(code, stdin);       // stdin fed once, then EOF
//
//  2. Low-level toolchain (interactive mode):
//       self.clangWasmToolchain.createToolchain({ baseUrl })
//       const artifact = await toolchain.runtime.compileArtifact(code, { language: 'cpp', fileName: 'main.cpp' });
//       await toolchain.execute(artifact, { args, stdin, stdout, stderr });
//
// v3 — how interactive stdin really works:
// The runtime is SYNCHRONOUS. It blocks the worker thread for the whole
// compile+run (the demo README says so verbatim), and the stdin callback is
// invoked synchronously from inside the wasm execution. A promise-returning
// callback (v2) is never awaited — the program hung on the first `cin >>`.
// The fix: the callback parks the worker thread in Atomics.wait on a real
// SharedArrayBuffer; the page writes the typed line into the buffer and wakes
// the worker with Atomics.notify. That requires the page to be cross-origin
// isolated — serve.json adds COOP/COEP headers.
//
// SAB layout (page and worker agree on this):
//   Int32[0] = status: 0 = waiting, 1 = a line is ready, 2 = EOF
//   Int32[1] = byte length of the payload
//   bytes from offset 16: UTF-8 payload (the line + '\n')

// const TOOLCHAIN_URL = 'https://unpkg.com/@live-codes/clang-wasm@0.2.0/dist/clang-wasm-toolchain.global.js';
// const IIFE_URL = 'https://unpkg.com/@live-codes/clang-wasm@0.2.0/dist/clang-wasm.global.js';

// importScripts(TOOLCHAIN_URL, IIFE_URL);
// const BASE_URL = 'https://seorii.page/wasm-idle/clang/'; // demo host; replace with /clang/ when self-hosting
const BASE_URL = 'public/clang/';
importScripts(`${BASE_URL}clang-wasm-toolchain.global.js`, `${BASE_URL}clang-wasm.global.js`);

const describeKeys = (o) => { try { return Object.keys(o || {}).join(','); } catch { return '?'; } };

// ------------------------------ batch engine --------------------------------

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
    compilerPromise.catch(() => { compilerPromise = null; });
  }
  return compilerPromise;
}

// --------------------------- interactive engine ------------------------------

let toolchainPromise = null;
function getToolchain() {
  if (!toolchainPromise) {
    toolchainPromise = (async () => {
      const toolchain = await self.clangWasmToolchain.createToolchain({ baseUrl: BASE_URL });
      console.log('[clang-wasm] toolchain keys:', describeKeys(toolchain),
                  '| runtime keys:', describeKeys(toolchain.runtime));
      return toolchain;
    })();
    toolchainPromise.catch(() => { toolchainPromise = null; });
  }
  return toolchainPromise;
}

// The single place where the low-level option names live.
function interactiveOptions(stdinFn, stdoutFn) {
  return { args: ['main'], stdin: stdinFn, stdout: stdoutFn, stderr: stdoutFn };
}

// ------------------------------- run state -----------------------------------

let intRun = null;   // set while the program is executing
let sab = null;      // SharedArrayBuffer handed over by the page
const SAB_HDR = 16;  // header size in bytes (status + length + padding)

// If the program still hangs on reads even though bytes are delivered, flip
// this to true — the runtime may want UTF-8 text instead of raw bytes.
const STDIN_RETURN_STRING = false;

let stdinArgsSeen = false;
let eofLatched = false; // рядом с run state

function stdinGet(...cbArgs) {
  if (!stdinArgsSeen) {
    stdinArgsSeen = true;
    console.log('[clang-wasm] stdin callback args:', cbArgs.map(String).slice(0, 4));
  }
  // after the first EOF, never park again — answer EOF immediately,
  // whatever the runtime decides to call us with
  if (eofLatched) return null;

  const flag = new Int32Array(sab, 0, 1);
  Atomics.store(flag, 0, 0);
  postMessage({ type: 'stdin-request', id: intRun.id });
  while (Atomics.load(flag, 0) === 0) {
    Atomics.wait(flag, 0, 0);
  }
  const st = Atomics.load(flag, 0);
  if (st === 2) {
    eofLatched = true;                 // EOF is a one-way door
    return null;                       // EOF for the runtime — not an empty array!
  }
  const len = Atomics.load(new Int32Array(sab, 4, 1), 0);
  const bytes = new Uint8Array(sab, SAB_HDR, len).slice();
  return STDIN_RETURN_STRING ? new TextDecoder().decode(bytes) : bytes;
}


// Compile diagnostics: captureCompilerOutput + compilerDiagnostics are the
// documented toolchain exports for exact file:line:col messages.
async function compileInteractive(toolchain, runtime, code) {
  const request = { language: 'cpp', fileName: 'main.cpp' };
  const canCapture = typeof toolchain.captureCompilerOutput === 'function' &&
    typeof self.clangWasmToolchain.compilerDiagnostics === 'function';
  if (canCapture) {
    try {
      const out = await toolchain.captureCompilerOutput(() => runtime.compileArtifact(code, request));
      let artifact = out.result;
      if (artifact && typeof artifact.then === 'function') artifact = await artifact;
      const diags = self.clangWasmToolchain.compilerDiagnostics(out.raw || []);
      if (out.error || !artifact) {
        return { artifact: null, error: out.error ? String(out.error) : 'compile failed', diags };
      }
      return { artifact, error: null, diags };
    } catch (err) {
      // capture path itself failed — fall through to the bare call
    }
  }
  try {
    return { artifact: await runtime.compileArtifact(code, request), error: null, diags: [] };
  } catch (err) {
    return { artifact: null, error: (err && err.message) || String(err), diags: [] };
  }
}

async function runInteractive(msg) {
  sab = msg.sab;
  if (!sab) throw new Error('interactive run needs a SharedArrayBuffer from the page (cross-origin isolation)');
  const toolchain = await getToolchain();
  const runtime = toolchain.runtime;
  if (!runtime || typeof runtime.compileArtifact !== 'function') {
    throw new Error('toolchain.runtime.compileArtifact is missing — check console output and the package demo worker');
  }

  postMessage({ type: 'compiling', id: msg.id });

  let compiled = null;
  try {
    compiled = await compileInteractive(toolchain, runtime, msg.code);
  } catch (err) {
    compiled = { artifact: null, error: (err && err.message) || String(err), diags: [] };
  }

  if (!compiled.artifact) {
    postMessage({ type: 'int-done', id: msg.id, exitCode: null, compileError: compiled.error, diags: compiled.diags });
    sab = null;
    return;
  }
  if (compiled.diags.length) {
    postMessage({ type: 'stdout', id: msg.id, text: compiled.diags.join('\n') + '\n' }); // warnings etc.
  }

  postMessage({ type: 'int-started', id: msg.id });

  const dec = new TextDecoder();
  const streamOut = (chunk) => {
    const text = chunk instanceof Uint8Array ? dec.decode(chunk, { stream: true }) : String(chunk);
    postMessage({ type: 'stdout', id: msg.id, text });
  };

  const started = Date.now();
  intRun = { id: msg.id };
  let res = null;
  try {
    res = await toolchain.execute(compiled.artifact, interactiveOptions(stdinGet, streamOut));
  } finally {
    intRun = null;
    sab = null;
  }

  const exitCode = res && typeof res === 'object'
    ? (res.exitCode != null ? res.exitCode : (res.code != null ? res.code : null))
    : (typeof res === 'number' ? res : null);

  postMessage({ type: 'int-done', id: msg.id, exitCode, runMs: Date.now() - started });
}

// ------------------------------ message pump ---------------------------------

self.onmessage = async (e) => {
  const msg = e.data;
  try {
    if (msg.type === 'warm') {
      await getCompiler();
    } else if (msg.type === 'run') {
      const compiler = await getCompiler();
      postMessage({ type: 'compiling', id: msg.id });
      const res = await compiler.run(msg.code, msg.stdin || '');
      postMessage({ type: 'done', id: msg.id, ...res });
    } else if (msg.type === 'run-int') {
      eofLatched = false;
      stdinArgsSeen = false;
      await runInteractive(msg);
    }
  } catch (err) {
    postMessage({
      type: 'failed',
      id: msg && msg.id,
      message: (err && err.message) || String(err),
    });
    compilerPromise = null; // batch path retries on a fresh compiler; toolchain stays warm
  }
};
