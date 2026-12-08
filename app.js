'use strict';

// ---------------------------------------------------------------------------
// Client-side C++ playground. v5
// worker.js and serve.json are unchanged from v3/v4.
// Changes in v5: single-owner tabs (sessionStorage tab id + localStorage owner
// key, non-owner reloads on focus), save()/flush gated by ownership.
// Requires: CodeMirror 5 (vendored), theme/material-darker.min.css vendored
// alongside the other CodeMirror css (for the dark editor theme).
// ---------------------------------------------------------------------------

const LS_KEY = 'cpp-playground-v1';
// ------------------------------ defaults ------------------------------------

const DEFAULT_MAIN = [
  '#include <bits/stdc++.h>',
  'using namespace std;',
  '',
  '// press Run',
  '',
  'int main() {',
  '    vector<int> v{42, 7, 13, 99, 1, 56, 23};',
  '',
  '    sort(v.begin(), v.end());',
  '',
  '    for (int x : v) {',
  '        cout << x << \' \';',
  '    }',
  '    cout << "\\n";',
  '',
  '    cout << "sum = " << accumulate(v.begin(), v.end(), 0) << "\\n";',
  '    return 0;',
  '}',
].join('\n');

const DEFAULT_GUESS = [
  '#include <bits/stdc++.h>',
  'using namespace std;',
  '',
  '// Choose "Interactive" before running.',
  '// Type a number and press Enter; Ctrl+D sends EOF.',
  '',
  'int main() {',
  '    srand(time(nullptr));',
  '    int secret = rand() % 10 + 1;',
  '    int tries = 0;',
  '',
  '    cout << "guess the number between 1 and 10\\n";',
  '',
  '    while (true) {',
  '        cout << "> " << flush;',
  '        int guess;',
  '        cin >> guess;',
  '        if (!cin) {',
  '            break; // EOF — quit',
  '        }',
  '        tries++;',
  '        if (guess < secret) {',
  '            cout << "higher\\n";',
  '        } else if (guess > secret) {',
  '            cout << "lower\\n";',
  '        } else {',
  '            cout << "got it in " << tries << " tries!\\n";',
  '            return 0;',
  '        }',
  '    }',
  '',
  '    cout << "bye\\n";',
  '    return 0;',
  '}',
].join('\n');

const DEFAULTS = [
  { name: 'main.cpp',  content: DEFAULT_MAIN  },
  { name: 'guess.cpp', content: DEFAULT_GUESS },
];

let state = null;
try { state = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch {}
if (!state || !Array.isArray(state.files) || !state.files.length) {
  state = {
    files: DEFAULTS.map(f => ({ name: f.name, content: f.content })),
    active: 'main.cpp',
    mode: 'batch',
  };
}

if (!state.files.some(f => f.name === state.active)) state.active = state.files[0].name;
if (state.theme !== 'light' && state.theme !== 'dark') state.theme = 'auto';

// --------------------------- restore examples -------------------------------

// Defaults live in the code (DEFAULTS), so they can always be brought back:
// missing -> added silently, identical -> left alone, edited -> ask first.
function restoreExamples() {
  for (const d of DEFAULTS) {
    const existing = state.files.find(f => f.name === d.name);
    if (existing) {
      if (existing.content === d.content) continue; // untouched, nothing to do
      if (!confirm(`"${d.name}" was edited. Overwrite it with the example?`)) continue;
      existing.content = d.content;
    } else {
      state.files.push({ name: d.name, content: d.content });
    }
  }
  if (!state.files.some(f => f.name === state.active)) state.active = 'main.cpp';
  save(); renderTabs(); syncEditor();
}

// ------------------------------- elements -----------------------------------

const $ = (id) => document.getElementById(id);
const tabsEl = $('tabs'), statusEl = $('status'), runBtn = $('run'), stopBtn = $('stop');
const progressEl = $('progress'), progressFill = progressEl.firstElementChild;
const stdinWrap = $('stdin-wrap'), stdinEl = $('stdin');
const termWrap = $('term-wrap'), termEl = $('term'), termFlow = $('term-flow'), termInput = $('term-input');
const eofBtn = $('eof');
const outWrap = $('out-wrap'), outEl = $('out'), modeHint = $('mode-hint');

const enc = new TextEncoder();

$('examples-btn').onclick = restoreExamples;

// ----------------------------- tab ownership --------------------------------

// Exactly one tab owns the persisted state at a time. Ownership lives in
// localStorage; the tab id lives in sessionStorage (unique per tab, survives
// reload). A non-owner tab that gains focus reloads: first it re-reads the
// state (already done at startup below), then claims ownership — so the
// reload always lands on the freshest state and the loop cannot run forever.

const TAB_ID_KEY = 'cpp-playground:tab-id';
const OWNER_KEY = 'cpp-playground:owner';

let myTabId = null;
try { myTabId = sessionStorage.getItem(TAB_ID_KEY); } catch {}
if (!myTabId) {
  myTabId = (crypto.randomUUID ? crypto.randomUUID()
    : crypto.getRandomValues(new Uint8Array(16)).reduce((s, b) => s + b.toString(16).padStart(2, '0'), ''));
  try { sessionStorage.setItem(TAB_ID_KEY, myTabId); } catch {}
}

function iOwn() {
  try { return localStorage.getItem(OWNER_KEY) === myTabId; } catch { return true; }
}

function claim() {
  try { localStorage.setItem(OWNER_KEY, myTabId); } catch {}
}

// state has just been loaded from LS_KEY above — this tab becomes the owner
claim();

window.addEventListener('focus', () => {
  if (!iOwn()) location.reload();
});

// ------------------------------ persistence ---------------------------------

let saveTimer = null;
function save() {
  if (!iOwn()) return; // only the owner may persist state
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(LS_KEY, JSON.stringify(state)); }
    catch (e) { setStatus('storage error: ' + e.message); }
  }, 400);
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    if (!iOwn()) return; // a stale non-owner must not overwrite the owner's save
    clearTimeout(saveTimer);
    try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch {}
  }
});

// last-chance flush on unload (the debounced save() may not have fired)
window.addEventListener('beforeunload', () => {
  if (!iOwn()) return;
  clearTimeout(saveTimer);
  try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch {}
});

// ----------------------------- CodeMirror editor -----------------------------

const cm = CodeMirror($('code-cm'), {
  value: '',
  mode: 'text/x-c++src',
  lineNumbers: true,
  indentUnit: 4,
  tabSize: 4,
  matchBrackets: true,
  autoCloseBrackets: true,
  hintOptions: { hint: CodeMirror.hint.anyword, completeSingle: false },
  extraKeys: {
    Tab: (ed) => ed.somethingSelected() ? ed.indentSelection('add') : ed.replaceSelection('    '),
    'Shift-Tab': (ed) => ed.indentSelection('subtract'),
    'Ctrl-/': (ed) => ed.toggleComment(),
    'Cmd-/': (ed) => ed.toggleComment(),
    'Ctrl-Space': 'autocomplete',
  },
});

cm.on('change', () => {
  const f = activeFile();
  if (!f) return;
  f.content = cm.getValue();
  save();
});

// identifier completion as you type (delete this block to make it Ctrl+Space only)
cm.on('inputRead', (ed, change) => {
  const t = (change.text || []).join('');
  if (/^[A-Za-z_][A-Za-z0-9_]{2,}$/.test(t)) {
    ed.showHint({ hint: CodeMirror.hint.anyword, completeSingle: false });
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
  cm.setValue(f ? f.content : '');
}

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
  if (state.files.length === 1) return;
  if (!confirm(`Close "${name}"? Its content will be deleted.`)) return;
  state.files = state.files.filter(f => f.name !== name);
  if (state.active === name) state.active = state.files[0].name;
  save(); renderTabs(); syncEditor();
}

// -------------------------------- theme -------------------------------------

// NOTE: 'material-darker' is a CSS theme — theme/material-darker.min.css must
// be vendored next to the rest of CodeMirror, otherwise the class is applied
// with no rules behind it (light colors under a dark UI shell).
const THEMES = ['auto', 'light', 'dark'];
function applyTheme() {
  const effective = state.theme === 'auto'
    ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : state.theme;
  document.documentElement.dataset.theme = effective;
  cm.setOption('theme', effective === 'dark' ? 'material-darker' : 'default');
  $('theme-btn').textContent = 'theme: ' + state.theme;
}

const darkMq = matchMedia('(prefers-color-scheme: dark)');
if (darkMq.addEventListener) {
  darkMq.addEventListener('change', () => { if (state.theme === 'auto') applyTheme(); });
} else if (darkMq.addListener) { // older Safari
  darkMq.addListener(() => { if (state.theme === 'auto') applyTheme(); });
}

$('theme-btn').onclick = () => {
  state.theme = THEMES[(THEMES.indexOf(state.theme) + 1) % THEMES.length];
  save(); applyTheme();
};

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
  // modeHint.textContent = int
  //   ? 'the program reads each line as you type it — Enter sends, EOF closes stdin'
  //   : 'the whole stdin box is fed to the program at once, then EOF';
}

// ------------------------ interactive terminal -------------------------------

// Line-accurate output: chunks are split on '\n', the last partial chunk stays
// in a "current line" div, so a chunk ending in '\n' no longer produces a
// phantom blank line. Echo is appended into the current (prompt) line, like a
// real console.
let pendingLines = [];
let awaitingStdin = false;
let eofQueued = false;
let eofSent = false;
let sab = null;
let curNode = null; // { div, t } — the line still being written

const SAB_HDR = 16; // must match worker.js

function resetSession() {
  pendingLines = [];
  awaitingStdin = false;
  eofQueued = false;
  eofSent = false;
  sab = null;
}

function ensureCur() {
  if (!curNode) {
    const div = document.createElement('div');
    curNode = { div, t: document.createTextNode('') };
    div.append(curNode.t);
    termFlow.append(div);
  }
}

function endLine() { curNode = null; }

function appendTerm(text) {
  const parts = String(text).split('\n');
  for (let i = 0; i < parts.length; i++) {
    if (i > 0) endLine();
    if (parts[i]) { ensureCur(); curNode.t.data += parts[i]; }
  }
  termEl.scrollTop = termEl.scrollHeight;
}

function echoLine(line) {
  if (curNode) {
    const p = document.createElement('span');
    p.className = 'dim'; p.textContent = ' > ' + line;
    curNode.div.append(p);
  } else {
    ensureCur();
    const p = document.createElement('span');
    p.className = 'dim'; p.textContent = '> ' + line;
    curNode.div.append(p);
  }
  endLine();
  termEl.scrollTop = termEl.scrollHeight;
}

function sendLine(line) {
  const bytes = enc.encode(line + '\n');
  const cap = sab.byteLength - SAB_HDR;
  const n = Math.min(bytes.length, cap);
  new Uint8Array(sab, SAB_HDR).set(bytes.subarray(0, n));
  new Int32Array(sab, 4, 1)[0] = n;                  // length first…
  Atomics.store(new Int32Array(sab, 0, 1), 0, 1);    // …then the wake flag
  Atomics.notify(new Int32Array(sab, 0, 1), 0);
}

function sendEof() {
  new Int32Array(sab, 4, 1)[0] = 0;                  // length 0 — unambiguous EOF marker
  Atomics.store(new Int32Array(sab, 0, 1), 0, 2);    // …then the wake flag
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
  if (eofSent) return;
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

// ------------------------------ status / ui ---------------------------------

function setStatus(text) { statusEl.textContent = text; }

function setProgress(v) {
  progressEl.style.display = v == null ? 'none' : 'block';
  if (v != null) progressFill.style.width = Math.round(v * 100) + '%';
}

// -------------------------------- worker ------------------------------------

let worker = new Worker('worker.js');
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
  if (int) {
    if (typeof SharedArrayBuffer === 'undefined') {
      setStatus('interactive needs a secure context (https:// or localhost) — plain http from a LAN IP disables SharedArrayBuffer');
      return;
    }
    if (!self.crossOriginIsolated) {
      setStatus('interactive needs COOP/COEP headers — on Safari COEP must be require-corp');
      return;
    }
  }

  running = true;
  stopBtn.disabled = false;
  termFlow.innerHTML = '';
  curNode = null;
  outEl.textContent = '';
  resetSession();
  if (int) sab = new SharedArrayBuffer(64 * 1024);
  setStatus('compiling…');
  worker.postMessage({ type: int ? 'run-int' : 'run', code: f.content, stdin: stdinEl.value, sab });
};

stopBtn.onclick = () => {
  if (!running) return;
  worker.terminate();
  worker = new Worker('worker.js');
  wireWorker(worker);
  // warm the toolchain only after the page has painted, so the editor and
  // saved files appear immediately even on a slow connection
  const warm = () => {
    (window.requestIdleCallback || ((cb) => setTimeout(cb, 200)))(() => {
      worker.postMessage({ type: 'warm' });
    });
  };
  if (document.readyState === 'complete') warm();
  else window.addEventListener('load', warm, { once: true });

  running = false;
  stopBtn.disabled = true;
  resetSession();
  setStatus('stopped — worker rebuilt from cache');
};

// ------------------------------ startup -------------------------------------

renderTabs();
syncEditor();
syncModeUI();
applyTheme();
