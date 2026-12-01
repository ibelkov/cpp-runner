'use strict';

// Client-side C++ playground.
// All logic runs in the browser: compile + execute happen in worker.js with a
// WebAssembly clang. Files are persisted to localStorage on every change.
//
// v3 interactive stdin: the page owns a SharedArrayBuffer and answers the
// worker's stdin-request by writing the typed line into it and waking the
// worker with Atomics.notify (the worker is parked in Atomics.wait inside the
// synchronous wasm execution). Protocol layout is documented in worker.js.

const LS_KEY = 'cpp-playground-v1';

const DEFAULT_MAIN = [
  '#include <iostream>',
  '',
  'int main() {',
  '    std::string name;',
  '    int n;',
  '',
  '    std::cout << "name: ";',
  '    std::cin >> name;',
  '    std::cout << "how many times: ";',
  '    std::cin >> n;',
  '',
  '    for (int i = 0; i < n; ++i) std::cout << "hello, " << name << "\\n";',
  '}',
].join('\n');

// ------------------------------- state --------------------------------------

let state = null;
try { state = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch {}
if (!state || !Array.isArray(state.files) || !state.files.length) {
  state = { files: [{ name: 'main.cpp', content: DEFAULT_MAIN }], active: 'main.cpp', mode: 'batch' };
}
if (!state.files.some(f => f.name === state.active)) state.active = state.files[0].name;

// ------------------------------- elements -----------------------------------

const $ = (id) => document.getElementById(id);
const tabsEl = $('tabs'), codeEl = $('code'), statusEl = $('status'), runBtn = $('run'), stopBtn = $('stop');
const progressEl = $('progress'), progressFill = progressEl.firstElementChild;
const stdinWrap = $('stdin-wrap'), stdinEl = $('stdin');
const termWrap = $('term-wrap'), termEl = $('term'), termFlow = $('term-flow'), termInput = $('term-input');
const eofBtn = $('eof');
const outWrap = $('out-wrap'), outEl = $('out'), modeHint = $('mode-hint');

const enc = new TextEncoder();

// ------------------------------ persistence ---------------------------------

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(LS_KEY, JSON.stringify(state)); }
    catch (e) { setStatus('storage error: ' + e.message); }
  }, 400);
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    clearTimeout(saveTimer);
    try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch {}
  }
});

// --------------------------------- tabs -------------------------------------

function activeFile() { return state.files.find(f => f.name === state.active); }

function renderTabs() {
  tabsEl.innerHTML = '';
  for (const f of state.files) {
    const tab = document.createElement('div');
    tab.className = 'tab' + (f.name === state.active ? ' active' : '');
    const label = document.createElement('span');
    label.textContent = f.name;
    const x = document.createElement('span');
    x.className = 'x'; x.textContent = '×'; x.title = 'close file';
    x.onclick = (e) => { e.stopPropagation(); closeFile(f.name); };
    tab.append(label, x);
    tab.onclick = () => { state.active = f.name; save(); renderTabs(); syncEditor(); };
    tabsEl.append(tab);
  }
  const add = document.createElement('button');
  add.id = 'add-tab'; add.textContent = '+';
  add.onclick = addFile;
  tabsEl.append(add);
}

function syncEditor() {
  const f = activeFile();
  codeEl.value = f ? f.content : '';
}

codeEl.addEventListener('input', () => {
  const f = activeFile();
  if (!f) return;
  f.content = codeEl.value;
  save();
});

codeEl.addEventListener('keydown', (e) => {
  if (e.key === 'Tab') {
    e.preventDefault();
    codeEl.setRangeText('    ', codeEl.selectionStart, codeEl.selectionEnd, 'end');
  }
});

function addFile() {
  let name = null;
  while (true) {
    name = prompt('New file name (e.g. utils.cpp):', `file${state.files.length}.cpp`);
    if (name === null) return;
    name = name.trim();
    if (!name) continue;
    if (state.files.some(f => f.name === name)) { alert('A file with this name already exists'); continue; }
    break;
  }
  state.files.push({ name, content: '' });
  state.active = name;
  save(); renderTabs(); syncEditor();
}

function closeFile(name) {
  if (state.files.length === 1) return; // keep at least one file
  if (!confirm(`Close "${name}"? Its content will be deleted.`)) return;
  state.files = state.files.filter(f => f.name !== name);
  if (state.active === name) state.active = state.files[0].name;
  save(); renderTabs(); syncEditor();
}

// ----------------------------- mode toggle ----------------------------------

$('mode-batch').onclick = () => setMode('batch');
$('mode-int').onclick = () => setMode('int');

function setMode(m) { state.mode = m; save(); syncModeUI(); }

function syncModeUI() {
  const int = state.mode === 'int';
  $('mode-batch').classList.toggle('active', !int);
  $('mode-int').classList.toggle('active', int);
  stdinWrap.classList.toggle('visible', !int);
  termWrap.classList.toggle('visible', int);
  outWrap.classList.toggle('visible', !int);
  modeHint.textContent = int
    ? 'the program reads each line as you type it — Enter sends, EOF closes stdin'
    : 'the whole stdin box is fed to the program at once, then EOF';
}

// ------------------------ interactive terminal ------------------------------

// Lines typed before the program asks are queued and delivered in order.
let pendingLines = [];
let awaitingStdin = false;
let eofQueued = false;
let eofSent = false;
let sab = null;

const SAB_HDR = 16; // must match worker.js

function resetSession() {
  pendingLines = [];
  awaitingStdin = false;
  eofQueued = false;
  eofSent = false;
  sab = null;
}

function sendLine(line) {
  const bytes = enc.encode(line + '\n');
  const cap = sab.byteLength - SAB_HDR;
  const n = Math.min(bytes.length, cap);
  new Uint8Array(sab, SAB_HDR).set(bytes.subarray(0, n));
  new Int32Array(sab, 4, 1)[0] = n; // length first…
  Atomics.store(new Int32Array(sab, 0, 1), 0, 1); // …then the flag that wakes the worker
  Atomics.notify(new Int32Array(sab, 0, 1), 0);
}

function sendEof() {
  Atomics.store(new Int32Array(sab, 0, 1), 0, 2);
  Atomics.notify(new Int32Array(sab, 0, 1), 0);
}

function deliver() {
  if (!awaitingStdin || !sab) return;
  if (pendingLines.length) {
    awaitingStdin = false;
    sendLine(pendingLines.shift());
  } else if (eofQueued) {
    awaitingStdin = false;
    eofQueued = false;
    eofSent = true;
    sendEof();
  }
}

termInput.addEventListener('keydown', (e) => {
  if (e.key === 'd' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); eofBtn.click(); return; }
  if (e.key !== 'Enter') return;
  const line = termInput.value;
  termInput.value = '';
  if (eofSent) return; // stdin is closed; the program cannot read anymore
  pendingLines.push(line);
  echoLine(line);
  deliver();
});

eofBtn.onclick = () => {
  if (eofSent) return;
  eofQueued = true;
  echoLine('<EOF>');
  deliver();
};

function echoLine(line) {
  const div = document.createElement('div');
  const p = document.createElement('span');
  p.className = 'dim'; p.textContent = '> ';
  const t = document.createElement('span');
  t.textContent = line;
  div.append(p, t);
  termFlow.append(div);
  termEl.scrollTop = termEl.scrollHeight;
}

function appendTerm(text) {
  const div = document.createElement('div');
  div.textContent = text;
  termFlow.append(div);
  termEl.scrollTop = termEl.scrollHeight;
}

// ------------------------------ status / ui ---------------------------------

function setStatus(text) { statusEl.textContent = text; }

function setProgress(v) {
  progressEl.style.display = v == null ? 'none' : 'block';
  if (v != null) progressFill.style.width = Math.round(v * 100) + '%';
}

// -------------------------------- worker ------------------------------------

let worker = new Worker('worker.js');
let runId = 0;
let running = false;

function wireWorker(w) {
  w.onmessage = onWorkerMessage;
  w.onerror = (e) => setStatus('worker error: ' + (e.message || 'see console'));
}
wireWorker(worker);
worker.postMessage({ type: 'warm' });

function onWorkerMessage(e) {
  const m = e.data;
  switch (m.type) {
    case 'progress':
      setProgress(m.value);
      break;
    case 'ready':
      setStatus('ready — toolchain cached');
      break;
    case 'compiling':
      setStatus('compiling…');
      running = true;
      stopBtn.disabled = false;
      break;
    case 'int-started':
      setStatus('running…');
      break;
    case 'stdout':
      if (state.mode === 'int') appendTerm(m.text);
      break;
    case 'stdin-request':
      awaitingStdin = true;
      deliver();
      break;
    case 'done': { // batch
      running = false;
      stopBtn.disabled = true;
      outEl.innerHTML = '';
      if (m.output) {
        const p = document.createElement('div');
        p.textContent = m.output;
        outEl.append(p);
      }
      if (m.errors && m.errors.length) {
        const err = document.createElement('div');
        err.className = 'err';
        err.textContent = m.errors.join('\n');
        outEl.append(err);
      }
      const failed = m.errors && m.errors.length;
      setStatus(failed
        ? 'compile failed'
        : `exit code ${m.exitCode} · compile ${m.compileMs} ms · run ${m.runMs ?? '-'} ms`);
      break;
    }
    case 'int-done':
      running = false;
      stopBtn.disabled = true;
      if (m.compileError) {
        if (m.diags && m.diags.length) {
          const err = document.createElement('div');
          err.className = 'err';
          err.textContent = m.diags.join('\n');
          termFlow.append(err);
          termEl.scrollTop = termEl.scrollHeight;
        }
        setStatus('compile failed — see diagnostics in the terminal');
      } else {
        setStatus(`exit code ${m.exitCode ?? '?'} · run ${m.runMs ?? '?'} ms`);
      }
      awaitingStdin = false;
      break;
    case 'failed':
      running = false;
      stopBtn.disabled = true;
      setStatus('error: ' + m.message);
      break;
  }
}

runBtn.onclick = () => {
  if (running) return;
  const f = activeFile();
  if (!f || !f.content.trim()) { setStatus('the file is empty'); return; }
  const int = state.mode === 'int';
  if (int && (typeof SharedArrayBuffer === 'undefined' || !self.crossOriginIsolated)) {
    setStatus('interactive mode needs COOP/COEP headers — serve the page with the provided serve.json via `npx serve .`');
    return;
  }
  const id = ++runId;
  running = true;
  stopBtn.disabled = false;
  termFlow.innerHTML = '';
  outEl.textContent = '';
  resetSession();
  if (int) sab = new SharedArrayBuffer(64 * 1024);
  setStatus('compiling…');
  worker.postMessage({ type: int ? 'run-int' : 'run', id, code: f.content, stdin: stdinEl.value, sab });
};

stopBtn.onclick = () => {
  if (!running) return;
  worker.terminate(); // the only reliable kill, even while parked in Atomics.wait
  worker = new Worker('worker.js');
  wireWorker(worker);
  worker.postMessage({ type: 'warm' });
  running = false;
  stopBtn.disabled = true;
  resetSession();
  setStatus('stopped — worker rebuilt from cache');
};

// ------------------------------ startup -------------------------------------

renderTabs();
syncEditor();
syncModeUI();
