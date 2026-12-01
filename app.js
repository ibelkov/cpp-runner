'use strict';

// ---------------------------------------------------------------------------
// Client-side C++ playground.
// All logic runs in the browser: compile + execute happen in worker.js with a
// WebAssembly clang. Files are persisted to localStorage on every change.
// ---------------------------------------------------------------------------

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

// ------------------------------- state -------------------------------------

let state = null;
try { state = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch {}
if (!state || !Array.isArray(state.files) || !state.files.length) {
  state = { files: [{ name: 'main.cpp', content: DEFAULT_MAIN }], active: 'main.cpp', mode: 'batch' };
}
if (!state.files.some(f => f.name === state.active)) state.active = state.files[0].name;

// ------------------------------- elements ----------------------------------

const $ = (id) => document.getElementById(id);
const tabsEl = $('tabs'), codeEl = $('code'), statusEl = $('status'), runBtn = $('run');
const progressEl = $('progress'), progressFill = progressEl.firstElementChild;
const stdinWrap = $('stdin-wrap'), stdinEl = $('stdin');
const termWrap = $('term-wrap'), termEl = $('term'), termInput = $('term-input');
const outEl = $('out'), modeHint = $('mode-hint');

// ------------------------------ persistence --------------------------------

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(LS_KEY, JSON.stringify(state)); }
    catch (e) { setStatus('storage error: ' + e.message); }
  }, 400);
}
// belt and braces: flush immediately when the tab goes away
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    clearTimeout(saveTimer);
    try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch {}
  }
});

// --------------------------------- tabs ------------------------------------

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

// ----------------------------- mode toggle ---------------------------------

$('mode-batch').onclick = () => setMode('batch');
$('mode-int').onclick = () => setMode('int');

function setMode(m) { state.mode = m; save(); syncModeUI(); }

function syncModeUI() {
  const int = state.mode === 'int';
  $('mode-batch').classList.toggle('active', !int);
  $('mode-int').classList.toggle('active', int);
  stdinWrap.classList.toggle('hidden', int);
  termWrap.classList.toggle('hidden', !int);
  modeHint.textContent = int
    ? 'Enter collects a line; Run sends all collected lines as stdin, then EOF'
    : 'the whole stdin box is fed to the program at once, then EOF';
}

// -------------------------- interactive terminal ---------------------------

let intLines = [];
termInput.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const line = termInput.value;
  termInput.value = '';
  intLines.push(line);
  echoLine(line);
});

function echoLine(line) {
  const div = document.createElement('div');
  const p = document.createElement('span');
  p.className = 'dim'; p.textContent = '> ';
  const t = document.createElement('span');
  t.textContent = line;
  div.append(p, t);
  termEl.append(div);
  termEl.scrollTop = termEl.scrollHeight;
}

// ------------------------------ status / ui --------------------------------

function setStatus(text) { statusEl.textContent = text; }

function setProgress(v) {
  progressEl.style.display = v == null ? 'none' : 'block';
  if (v != null) progressFill.style.width = Math.round(v * 100) + '%';
}

// -------------------------------- worker -----------------------------------

const worker = new Worker('worker.js');
let runId = 0;
let running = false;

worker.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'progress') {
    setProgress(m.value);
    setStatus(`loading toolchain ${Math.round(m.value * 100)}% (~30 MB, once)`);
  } else if (m.type === 'ready') {
    setProgress(null);
    setStatus('toolchain ready');
  } else if (m.type === 'compiling') {
    setStatus('compiling…');
  } else if (m.type === 'done') {
    onDone(m);
  } else if (m.type === 'failed') {
    running = false; runBtn.disabled = false;
    setStatus('error: ' + m.message);
  }
};

worker.onerror = (e) => setStatus('worker error: ' + e.message);

function onDone(m) {
  running = false; runBtn.disabled = false;
  setProgress(null);
  setStatus(m.exitCode === null
    ? 'compile/link failed'
    : `exit ${m.exitCode} · compile ${m.compileMs} ms · run ${m.runMs} ms`);
  outEl.textContent = '';
  if (m.errors && m.errors.length) {
    const pre = document.createElement('div');
    pre.className = 'err';
    pre.textContent = m.errors.join('\n');
    outEl.append(pre);
  }
  if (m.output) {
    const pre = document.createElement('div');
    pre.textContent = m.output;
    outEl.append(pre);
  }
  if (m.exitCode === null && !(m.errors && m.errors.length)) {
    const pre = document.createElement('div');
    pre.className = 'dim';
    pre.textContent = 'the program did not run (compile or link failed)';
    outEl.append(pre);
  }
  outEl.scrollTop = outEl.scrollHeight;
}

runBtn.onclick = () => {
  const f = activeFile();
  if (!f || running) return;
  running = true; runBtn.disabled = true;
  setStatus('compiling…');

  const stdin = state.mode === 'int'
    ? (intLines.length ? intLines.join('\n') + '\n' : '')
    : stdinEl.value;
  if (state.mode === 'int') intLines = []; // fresh lines for the next session

  worker.postMessage({ type: 'run', id: ++runId, code: f.content, stdin });
};

// --------------------------------- init ------------------------------------

renderTabs();
syncEditor();
syncModeUI();
setStatus('loading toolchain… (first visit: ~30 MB, then cached)');
worker.postMessage({ type: 'warm' });
