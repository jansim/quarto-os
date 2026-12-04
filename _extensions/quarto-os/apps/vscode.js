// Quarto OS — "VS Code, bare minimum": Monaco (CDN) + file tree + tabs + git Source Control
// + integrated terminal, all backed by the shared Linux VM.

import {
  h, ICONS, iconEl, loadAppCSS, mountRoot, listen, errMsg, expandHome, tildify, join, dirname, basename,
  extname, isInside, shq, IMAGE_EXT, looksBinary, showMenu, dialog, copyText, openApp, onResize,
  watchManager, debounce, isMac,
} from './common.js';
import { createTerminal } from './terminal.js';

import { MONACO_VERSION, ASSET_BASE } from './versions.js';
export { MONACO_VERSION };
const EDITOR_FONT = 'Menlo, Monaco, "SF Mono", Consolas, "DejaVu Sans Mono", "Liberation Mono", "Courier New", monospace';
const THEME = 'qos-dark-modern';
const MOD = isMac ? '⌘' : 'Ctrl+';
const HIDE = new Set(['.git', '.DS_Store', 'Thumbs.db', '.svn', '.hg']);   // VS Code's files.exclude defaults

// ------------------------------------------------------------------ Monaco loader (once per page)
let monacoP = null;
// Monaco comes with the VM assets (vm.asset-base) unless cdn.monaco names another copy.
function vsBase(os) {
  const c = (os && os.config) || {};
  const assets = new URL(String((c.vm && c.vm.assetBase) || ASSET_BASE).replace(/\/?$/, '/'), document.baseURI);
  return new URL((c.cdn && c.cdn.monaco) || 'monaco/vs', assets).href.replace(/\/+$/, '');
}
export function loadMonaco(os) {
  if (window.monaco && window.monaco.editor) return Promise.resolve(window.monaco);
  if (monacoP) return monacoP;
  const vs = vsBase(os);
  const workerBase = vs.replace(/\/vs$/, '') + '/';
  if (!window.MonacoEnvironment) {
    window.MonacoEnvironment = {
      // Same-origin blob worker that importScripts the CDN worker: works under COEP
      // (jsDelivr sends CORP: cross-origin). If it fails Monaco falls back to the main thread.
      getWorker(_id, label) {
        const src = `self.MonacoEnvironment={baseUrl:${JSON.stringify(workerBase)}};importScripts(${JSON.stringify(vs + '/base/worker/workerMain.js')});`;
        const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
        const w = new Worker(url, { name: label });
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        return w;
      },
    };
  }
  monacoP = new Promise((resolve, reject) => {
    const boot = () => {
      const req = window.require;
      if (!req || typeof req.config !== 'function') { reject(new Error('Monaco AMD loader unavailable')); return; }
      req.config({ paths: { vs } });
      req(['vs/editor/editor.main'], () => {
        const m = window.monaco;
        if (!m) { reject(new Error('Monaco failed to initialise')); return; }
        // Keep UMD libraries loaded later from registering as anonymous AMD modules.
        try { if (window.define && window.define.amd) delete window.define.amd; } catch (e) { /* ignore */ }
        defineTheme(m);
        resolve(m);
      }, err => reject(new Error('Could not load Monaco: ' + errMsg(err))));
    };
    if (window.require && typeof window.require.config === 'function' && window.define && window.define.amd) { boot(); return; }
    // A foreign AMD define (e.g. require.js) would stop Monaco's loader from initialising.
    if (window.define && window.define.amd) { window.define = undefined; window.require = undefined; }
    const s = document.createElement('script');
    s.src = vs + '/loader.js';
    s.onload = boot;
    s.onerror = () => reject(new Error(`Could not load the Monaco editor from ${vs} (offline or blocked?)`));
    document.head.appendChild(s);
  }).catch(e => { monacoP = null; throw e; });
  return monacoP;
}

function defineTheme(m) {
  m.editor.defineTheme(THEME, {
    base: 'vs-dark', inherit: true,
    rules: [{ token: '', foreground: 'CCCCCC' }],
    colors: {
      'editor.background': '#1F1F1F', 'editor.foreground': '#CCCCCC', 'editorGutter.background': '#1F1F1F',
      'editorLineNumber.foreground': '#6E7681', 'editorLineNumber.activeForeground': '#CCCCCC',
      'editor.lineHighlightBorder': '#282828', 'editor.selectionBackground': '#264F78', 'editor.inactiveSelectionBackground': '#3A3D41',
      'editorCursor.foreground': '#AEAFAD', 'editorIndentGuide.background1': '#404040', 'editorIndentGuide.activeBackground1': '#707070',
      'editorWidget.background': '#202020', 'editorWidget.border': '#313131', 'editorSuggestWidget.background': '#202020',
      'editorSuggestWidget.border': '#454545', 'editorSuggestWidget.selectedBackground': '#04395E', 'editorHoverWidget.background': '#202020',
      'editorHoverWidget.border': '#454545', 'input.background': '#313131', 'input.border': '#3C3C3C', 'focusBorder': '#0078D4',
      'scrollbarSlider.background': '#79797966', 'scrollbarSlider.hoverBackground': '#646464B3', 'scrollbarSlider.activeBackground': '#BFBFBF66',
      'editorOverviewRuler.border': '#00000000', 'minimap.background': '#1F1F1F', 'diffEditor.border': '#2B2B2B', 'widget.border': '#313131',
      'list.hoverBackground': '#2A2D2E', 'list.activeSelectionBackground': '#04395E', 'quickInput.background': '#222222',
      'editorStickyScroll.background': '#1F1F1F', 'menu.background': '#1F1F1F', 'menu.border': '#454545',
    },
  });
}

// ------------------------------------------------------------------ git exec guard (shared by all VS Code windows)
// Our own `vm.exec` calls make the VM emit 'activity'; ignore activity right after them to avoid refresh loops.
let execBusy = 0, execEnd = 0;
const selfInduced = () => execBusy > 0 || Date.now() - execEnd < 1500;
async function vmExec(vm, cmd, cwd) {
  execBusy++;
  try { return await vm.exec(cmd, { cwd }); } finally { execBusy--; execEnd = Date.now(); }
}

// ------------------------------------------------------------------ file icons (Seti-like glyphs)
const GLYPHS = {
  js: ['JS', '#cbcb41'], mjs: ['JS', '#cbcb41'], cjs: ['JS', '#cbcb41'], jsx: ['JSX', '#519aba'], ts: ['TS', '#519aba'], tsx: ['TSX', '#519aba'],
  json: ['{}', '#cbcb41'], md: ['M↓', '#519aba'], qmd: ['Q', '#75aadb'], rmd: ['R', '#519aba'], py: ['py', '#519aba'], ipynb: ['nb', '#e37933'],
  html: ['<>', '#e37933'], htm: ['<>', '#e37933'], xml: ['<>', '#e37933'], css: ['#', '#519aba'], scss: ['#', '#f55385'],
  sh: ['$', '#8dc149'], bash: ['$', '#8dc149'], zsh: ['$', '#8dc149'], c: ['C', '#519aba'], h: ['h', '#a074c4'], cpp: ['C+', '#519aba'],
  java: ['J', '#cc3e44'], rs: ['rs', '#e37933'], go: ['go', '#519aba'], rb: ['rb', '#cc3e44'], r: ['R', '#519aba'], lua: ['lua', '#519aba'],
  yml: ['!', '#a074c4'], yaml: ['!', '#a074c4'], toml: ['⚙', '#6d8086'], ini: ['⚙', '#6d8086'], cfg: ['⚙', '#6d8086'], conf: ['⚙', '#6d8086'],
  txt: ['≡', '#a0a0a0'], log: ['≡', '#6d8086'], csv: ['≡', '#8dc149'], sql: ['db', '#f55385'],
  png: ['▣', '#a074c4'], jpg: ['▣', '#a074c4'], jpeg: ['▣', '#a074c4'], gif: ['▣', '#a074c4'], svg: ['▣', '#cbcb41'], webp: ['▣', '#a074c4'],
};
const NAMED = {
  '.gitignore': ['◆', '#e37933'], '.gitattributes': ['◆', '#e37933'], '.gitmodules': ['◆', '#e37933'], 'Makefile': ['M', '#e37933'],
  'Dockerfile': ['D', '#519aba'], 'LICENSE': ['§', '#cbcb41'], '.bashrc': ['$', '#8dc149'], '.profile': ['$', '#8dc149'], '.bash_profile': ['$', '#8dc149'],
  'package.json': ['{}', '#8dc149'], '_quarto.yml': ['Q', '#75aadb'],
};
function fileGlyph(name) {
  const g = NAMED[name] || GLYPHS[extname(name)];
  const el = h('span.qv-ficon');
  if (g) { el.textContent = g[0]; el.style.color = g[1]; if (g[0].length > 2) el.classList.add('tiny'); else if (g[0].length === 2) el.classList.add('small'); }
  else { el.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.1"><path d="M4 1.8h5.2L12.5 5v9.2H4z"/><path d="M9 1.8V5.2h3.4M6 8h4.5M6 10.3h4.5"/></svg>'; el.style.color = '#8a8a8a'; }
  return el;
}

function unquoteGit(p) {
  if (!p.startsWith('"')) return p;
  const s = p.slice(1, -1), bytes = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c !== '\\') { for (const b of new TextEncoder().encode(c)) bytes.push(b); continue; }
    const n = s[++i];
    if (/[0-7]/.test(n)) { bytes.push(parseInt(s.substr(i, 3), 8)); i += 2; }
    else bytes.push({ n: 10, t: 9, r: 13, '"': 34, '\\': 92, a: 7, b: 8, f: 12, v: 11 }[n] ?? n.charCodeAt(0));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

const STATUS_WORD = { M: 'Modified', A: 'Index Added', D: 'Deleted', R: 'Renamed', C: 'Copied', U: 'Untracked', '!': 'Conflict' };
let uriSeq = 0;

// ------------------------------------------------------------------ git helpers (pure)
const SVG16 = d => `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const GIT_ICONS = {
  sync: SVG16('<path d="M13 8a5 5 0 0 1-8.9 3.1M3 8a5 5 0 0 1 8.9-3.1M12.2 2.4v2.8H9.4M3.8 13.6v-2.8h2.8"/>'),
  publish: SVG16('<path d="M4.5 12.5h-.8a2.7 2.7 0 0 1-.4-5.4 4 4 0 0 1 7.7-1.2A3.3 3.3 0 0 1 12 12.5h-.5M8 14V8.5M5.8 10.6 8 8.4l2.2 2.2"/>'),
  commit: SVG16('<circle cx="8" cy="8" r="2.6"/><path d="M1.5 8h3.9M10.6 8h3.9"/>'),
  tag: SVG16('<path d="M2.5 2.5h5l6 6-5 5-6-6z"/><circle cx="5.5" cy="5.5" r=".8"/>'),
  cloud: SVG16('<path d="M4.5 12.5h-.8a2.7 2.7 0 0 1-.4-5.4 4 4 0 0 1 7.7-1.2A3.3 3.3 0 0 1 12 12.5z"/>'),
};

/** Line changes between two texts: [{ o0, o1, m0, m1 }] (0-based, end-exclusive line ranges). */
export function lineChanges(a, b) {
  const A = a.split('\n'), B = b.split('\n');
  let s = 0, ea = A.length, eb = B.length;
  while (s < ea && s < eb && A[s] === B[s]) s++;
  while (ea > s && eb > s && A[ea - 1] === B[eb - 1]) { ea--; eb--; }
  const n = ea - s, m = eb - s;
  if (!n && !m) return [];
  if (n * m > 4e6) return [{ o0: s, o1: ea, m0: s, m1: eb }];   // too big for LCS: one block
  // LCS table over the differing middle, then walk it to collect the changed blocks.
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    L[i][j] = A[s + i] === B[s + j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [];
  let i = 0, j = 0, cur = null;
  const flush = () => { if (cur) { out.push({ o0: s + cur.i, o1: s + i, m0: s + cur.j, m1: s + j }); cur = null; } };
  while (i < n || j < m) {
    if (i < n && j < m && A[s + i] === B[s + j]) { flush(); i++; j++; continue; }
    if (!cur) cur = { i, j };
    if (j < m && (i >= n || L[i][j + 1] >= L[i + 1][j])) j++; else i++;
  }
  flush();
  return out;
}

/** Conflict blocks in a file: [{ start, sep, end, base }] (1-based line numbers of the markers). */
export function conflictBlocks(text) {
  const out = [];
  let cur = null;
  text.split('\n').forEach((l, i) => {
    const n = i + 1;
    if (l.startsWith('<<<<<<<')) cur = { start: n };
    else if (cur && l.startsWith('|||||||') && !cur.sep) cur.base = n;
    else if (cur && /^=======\s*$/.test(l) && !cur.sep) cur.sep = n;
    else if (cur && cur.sep && l.startsWith('>>>>>>>')) { cur.end = n; out.push(cur); cur = null; }
  });
  return out;
}

/** Lane layout for a commit graph (commits newest first, each { hash, parents }). */
export function graphLayout(commits) {
  let lanes = [];
  return commits.map(c => {
    let col = lanes.indexOf(c.hash);
    const before = lanes.slice();
    if (col < 0) { col = lanes.indexOf(null); if (col < 0) col = lanes.length; }
    const after = lanes.map(x => x === c.hash ? null : x);
    after[col] = c.parents[0] || null;
    const merges = [];
    for (const p of c.parents.slice(1)) {
      let k = after.indexOf(p);
      if (k < 0) { k = after.indexOf(null); if (k < 0 || k === col) k = after.length; after[k] = p; }
      merges.push(k);
    }
    while (after.length && after[after.length - 1] === null) after.pop();
    lanes = after;
    return { col, before, after, merges };
  });
}

// ================================================================== mount
export async function mount(win, opts = {}, os = window.QuartoOS) {
  await loadAppCSS(os);
  const root = mountRoot(win, 'qos-vscode');
  root.tabIndex = -1;   // clicks on non-focusable parts keep keyboard focus inside the window
  const explicitTitle = !!opts.title;
  const uriAuth = 'w' + (++uriSeq);
  const monacoReady = loadMonaco(os);
  monacoReady.catch(() => {});

  let vm = null, wm = null, home = '/home/user', folder = null, disposed = false, monaco = null;
  let folderGen = 0;   // bumped by openFolder(); async results for an older folder are dropped
  let editor = null, diffEditor = null, fallbackTA = null;
  const offs = [];
  const tabs = [];
  let active = null;

  // ---------------------------------------------------------------- skeleton
  const actBtn = (view, icon, title) => h('div.qv-act', { 'data-view': view, title, role: 'tab', html: ICONS[icon] });
  const actExplorer = actBtn('explorer', 'files24', `Explorer (${MOD}Shift+E)`);
  const actScm = actBtn('scm', 'scm24', 'Source Control (Ctrl+Shift+G)');
  const scmBadge = h('span.qv-badge', { hidden: true });
  actScm.append(scmBadge);
  const activity = h('div.qv-activity', null, actExplorer, actScm);

  const viewBtn = (icon, title, onclick) => h('div.qv-vbtn', { title, role: 'button', html: ICONS[icon], onclick: e => { e.stopPropagation(); onclick(e); } });
  const treeEl = h('div.qv-tree', { tabindex: '0', role: 'tree' });
  const folderHead = h('div.qv-sec-head', null,
    h('span.qv-twist', { html: ICONS.chevD }), h('span.qv-sec-title', { text: '…' }),
    h('span.qv-sec-actions', null,
      viewBtn('newFile', 'New File…', () => newItem('file', selectedDir())),
      viewBtn('newFolder', 'New Folder…', () => newItem('dir', selectedDir())),
      viewBtn('refresh', 'Refresh Explorer', () => refreshTree()),
      viewBtn('collapse', 'Collapse Folders in Explorer', () => collapseAll())));
  const viewExplorer = h('div.qv-view.qv-view-explorer', null,
    h('div.qv-view-title', null, h('span', { text: 'Explorer' })), folderHead, treeEl);

  const scmMsg = h('textarea.qv-scm-msg', { rows: '1', spellcheck: 'false', placeholder: 'Message' });
  const scmCommit = h('button.qv-btn.qv-scm-commit', { type: 'button' }, h('span.qa-ic', { html: ICONS.check }), h('span', { text: 'Commit' }));
  const scmList = h('div.qv-scm-list');
  const scmBody = h('div.qv-scm-body', null, h('div.qv-scm-input', null, scmMsg, scmCommit), scmList);
  const viewScm = h('div.qv-view.qv-view-scm', { hidden: true },
    h('div.qv-view-title', null, h('span', { text: 'Source Control' }), h('span.qv-view-actions', null,
      viewBtn('check', `Commit (${MOD}Enter)`, () => commit()),
      viewBtn('refresh', 'Refresh', () => refreshGit(true)),
      viewBtn('more', 'More Actions…', e => { const r = e.currentTarget.getBoundingClientRect(); showMenu(r.left, r.bottom + 2, gitMenu(), { variant: 'vscode' }); }))),
    scmBody);
  const sidebar = h('div.qv-sidebar', null, viewExplorer, viewScm);
  const sash = h('div.qv-sash');

  const tabsEl = h('div.qv-tabs', { role: 'tablist' });
  const crumbsEl = h('div.qv-crumbs');
  const monacoEl = h('div.qv-monaco');
  const diffEl = h('div.qv-diff', { hidden: true });
  const mediaEl = h('div.qv-media', { hidden: true });
  const loadingEl = h('div.qv-loading', { hidden: true }, h('div.qx-spinner'), h('span', { text: 'Loading editor…' }));
  const welcome = h('div.qv-welcome', null,
    h('div.qv-wm-logo', { html: '<svg viewBox="0 0 100 100" width="120" height="120" aria-hidden="true"><path d="M38 28 16 50l22 22M62 28l22 22-22 22" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/></svg>' }),
    h('div.qv-wm-keys', null,
      ...[['Show Explorer', `${MOD}Shift+E`], ['Source Control', isMac ? '⌃⇧G' : 'Ctrl+Shift+G'], ['Toggle Terminal', isMac ? '⌃`' : 'Ctrl+`'], ['Save File', `${MOD}S`], ['Command Palette', 'F1']]
        .map(([a, k]) => h('div.qv-wm-row', null, h('span', { text: a }), h('kbd', { text: k })))));
  const editorsEl = h('div.qv-editors', null, monacoEl, diffEl, mediaEl, welcome, loadingEl);
  const termBody = h('div.qv-term-body');
  const panelSash = h('div.qv-panel-sash');
  const panel = h('div.qv-panel', { hidden: true }, panelSash,
    h('div.qv-panel-head', null, h('div.qv-panel-tab.on', { text: 'Terminal' }), h('span.qv-flex'),
      h('span.qv-split', null,
        viewBtn('plus', 'New Terminal (restart shell)', () => newTerminal()),
        viewBtn('chevD', 'Launch Profile…', e => profileMenu(e.currentTarget))),
      viewBtn('trash', 'Kill Terminal', () => killTerminal()),
      viewBtn('chevU', 'Maximize Panel Size', e => { panel.classList.toggle('max'); e.currentTarget.innerHTML = panel.classList.contains('max') ? ICONS.chevD : ICONS.chevU; }),
      viewBtn('close', 'Hide Panel', () => togglePanel(false))),
    termBody);
  const main = h('div.qv-main', null, tabsEl, crumbsEl, editorsEl, panel);

  const sbItem = (cls, title, onclick) => h('div.qv-sb-item.' + cls, { title, onclick, role: onclick ? 'button' : null });
  const sbBranch = sbItem('qv-sb-branch', 'Checkout Branch/Tag…', () => checkoutPick());
  const sbSync = sbItem('qv-sb-sync', 'Synchronize Changes', () => syncOrPublish());
  sbSync.hidden = true;
  const sbPos = sbItem('qv-sb-pos', 'Go to Line/Column');
  const sbIndent = sbItem('qv-sb-indent', 'Select Indentation');
  const sbEnc = sbItem('qv-sb-enc', 'Select Encoding'); sbEnc.textContent = 'UTF-8';
  const sbEol = sbItem('qv-sb-eol', 'Select End of Line Sequence');
  const sbLang = sbItem('qv-sb-lang', 'Select Language Mode');
  const status = h('div.qv-status', null, sbBranch, sbSync, h('span.qv-flex'), sbPos, sbIndent, sbEnc, sbEol, sbLang);
  const notifs = h('div.qv-notifs');
  root.append(h('div.qv-body', null, activity, sidebar, sash, main), status, notifs);

  // Layout controls in the window's title bar, top right (as in VS Code's custom title bar).
  const layoutBtn = (title, onclick) => h('div.qv-layout-btn', { title, role: 'button', tabindex: '0', 'aria-pressed': 'false',
    onclick: e => { e.stopPropagation(); onclick(); },
    onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onclick(); } } });
  const layoutSide = layoutBtn(`Toggle Primary Side Bar (${MOD}B)`, () => toggleSidebar());
  const layoutPanel = layoutBtn(`Toggle Panel (${isMac ? '⌃`' : 'Ctrl+`'})`, () => togglePanel());
  const layout = h('div.qv-layout', null, layoutSide, layoutPanel);
  // Keep title-bar drags and double-click-to-maximize away from the buttons.
  for (const ev of ['pointerdown', 'dblclick']) layout.addEventListener(ev, e => e.stopPropagation());
  const titleBar = win.bar || (win.el && win.el.querySelector(':scope > .qos-titlebar'));
  if (titleBar) titleBar.append(layout); else status.append(layout);
  updateLayout();
  function updateLayout() {
    const side = !root.classList.contains('qv-side-hidden'), pan = !panel.hidden;
    layoutSide.innerHTML = ICONS[side ? 'layoutSidebar' : 'layoutSidebarOff'];
    layoutPanel.innerHTML = ICONS[pan ? 'layoutPanel' : 'layoutPanelOff'];
    layoutSide.setAttribute('aria-pressed', String(side));
    layoutPanel.setAttribute('aria-pressed', String(pan));
  }
  // ---------------------------------------------------------------- title-bar menus
  // VS Code's custom title bar (Linux / Windows): File, View and Terminal menus after the window
  // controls; a single "hamburger" menu when the window is narrow or has no title bar.
  const MENUS = {
    File: () => [
      { label: 'New File…', disabled: !folder, action: () => newItem('file', selectedDir()) },
      { label: 'New Folder…', disabled: !folder, action: () => newItem('dir', selectedDir()) },
      '-',
      { label: 'Open Folder…', disabled: !folder, action: () => pickFolder() },
      '-',
      { label: 'Save', kbd: `${MOD}S`, disabled: !(active && active.kind === 'file'), action: () => save(active) },
      { label: 'Save All', disabled: !tabs.some(isDirty), action: () => saveAll() },
      '-',
      { label: 'Close Editor', disabled: !active, action: () => closeTab(active) },
      { label: 'Close All Editors', disabled: !tabs.length, action: () => closeAllTabs() },
    ],
    View: () => [
      { label: 'Explorer', kbd: `${MOD}Shift+E`, action: () => { showView('explorer', true); treeEl.focus(); } },
      { label: 'Source Control', kbd: isMac ? '⌃⇧G' : 'Ctrl+Shift+G', action: () => showView('scm', true) },
      { label: 'Terminal', kbd: isMac ? '⌃`' : 'Ctrl+`', action: () => togglePanel(true) },
      '-',
      { label: 'Toggle Primary Side Bar', kbd: `${MOD}B`, action: () => toggleSidebar() },
      { label: 'Toggle Panel', action: () => togglePanel() },
    ],
    Terminal: () => [
      { label: 'New Terminal', action: () => newTerminal() },
      { label: 'Kill Terminal', disabled: !term, action: () => killTerminal() },
    ],
  };
  const menuBtn = (name, attrs) => h('div.qv-menu-btn', { role: 'menuitem', tabindex: '0', 'aria-haspopup': 'menu', 'data-menu': name, ...attrs });
  const menuHamb = menuBtn('*', { title: 'Application Menu', 'aria-label': 'Application Menu', html: ICONS.list, class: 'qv-menu-btn qv-menu-hamb' });
  const menuBtns = Object.keys(MENUS).map(name => menuBtn(name, { text: name }));
  const menubar = h('div.qv-menubar', { role: 'menubar' }, menuHamb, ...menuBtns);
  let menuOpen = null, menuWasOpen = null;
  function openTopMenu(btn) {
    const name = btn.dataset.menu;
    const items = name === '*' ? Object.values(MENUS).flatMap((f, i) => i ? ['-', ...f()] : f()) : MENUS[name]();
    const r = btn.getBoundingClientRect();
    menuOpen = { name, el: showMenu(r.left, r.bottom + 2, items, { variant: 'vscode' }) };
  }
  // showMenu closes on any outside pointerdown (document capture), before the button sees it:
  // remember which menu was open so clicking its button again closes it instead of reopening.
  const onWinDown = () => { menuWasOpen = menuOpen && menuOpen.el.isConnected ? menuOpen.name : null; };
  window.addEventListener('pointerdown', onWinDown, true);
  offs.push(() => window.removeEventListener('pointerdown', onWinDown, true));
  for (const b of [menuHamb, ...menuBtns]) {
    b.addEventListener('click', e => { e.stopPropagation(); if (menuWasOpen === b.dataset.menu) { menuWasOpen = null; return; } openTopMenu(b); });
    b.addEventListener('pointerenter', () => { if (menuOpen && menuOpen.el.isConnected && menuOpen.name !== b.dataset.menu) openTopMenu(b); });
    b.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') { e.preventDefault(); openTopMenu(b); } });
  }
  for (const ev of ['pointerdown', 'dblclick']) menubar.addEventListener(ev, e => e.stopPropagation());
  if (titleBar) { titleBar.classList.add('qv-has-menubar'); titleBar.append(menubar); }
  else { menubar.classList.add('qv-compact'); activity.prepend(menubar); }
  offs.push(onResize(root, w => {
    if (!titleBar) return;
    // Start just after the window controls, wherever the chrome puts them.
    const lights = titleBar.querySelector('.qos-lights');
    if (lights) menubar.style.left = (lights.offsetLeft + lights.offsetWidth + 8) + 'px';
    const compact = w < 640;
    menubar.classList.toggle('qv-compact', compact);
    titleBar.classList.toggle('qv-compact-menubar', compact);
  }));

  function profileMenu(anchor) {
    const r = anchor.getBoundingClientRect();
    showMenu(r.left, r.bottom + 2, [
      { label: 'bash', kbd: 'Default', action: () => newTerminal() },
      '-',
      { label: 'Split Terminal', disabled: true },
      { label: 'Configure Terminal Settings', disabled: true },
      { label: 'Select Default Profile', disabled: true },
    ], { variant: 'vscode' });
  }

  // ---------------------------------------------------------------- layout behaviour
  let sideW = 220, userToggledSide = false;
  const setSideW = w => { sideW = Math.max(140, Math.min(w, root.clientWidth - 200)); sidebar.style.width = sideW + 'px'; };
  setSideW(+opts.sidebarWidth || 220);
  offs.push(onResize(root, (w, hh) => {
    root.classList.toggle('qv-narrow', w < 620);
    root.classList.toggle('qv-tiny', w < 440);
    root.classList.toggle('qv-short', hh < 360);
    if (!userToggledSide) { root.classList.toggle('qv-side-hidden', w < 560); updateLayout(); }
    if (editor) editor.updateOptions({ minimap: { enabled: monacoEl.clientWidth > 760 } });
    if (sideW > w - 200) setSideW(w - 200);
  }));
  dragSash(sash, 'x', d => setSideW(sideW + d));
  let panelH = 0;
  dragSash(panelSash, 'y', d => {
    const total = main.clientHeight - 60;
    panelH = Math.max(80, Math.min(total, (panelH || panel.clientHeight) - d));
    panel.style.height = panelH + 'px';
  });
  function dragSash(el, axis, cb) {
    el.addEventListener('pointerdown', e => {
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      let last = axis === 'x' ? e.clientX : e.clientY;
      const scale = root.getBoundingClientRect().width / (root.offsetWidth || 1) || 1;
      el.classList.add('active');
      const mv = ev => { const cur = axis === 'x' ? ev.clientX : ev.clientY; cb((cur - last) / scale); last = cur; };
      const up = () => { el.classList.remove('active'); el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
      el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    });
  }

  function showView(v, ensure = false) {
    const cur = root.classList.contains('qv-side-hidden') ? null : (viewScm.hidden ? 'explorer' : 'scm');
    if (cur === v) { if (!ensure) toggleSidebar(); return; }
    if (root.classList.contains('qv-side-hidden')) toggleSidebar(true);
    viewExplorer.hidden = v !== 'explorer';
    viewScm.hidden = v !== 'scm';
    actExplorer.classList.toggle('on', v === 'explorer');
    actScm.classList.toggle('on', v === 'scm');
    if (v === 'scm') refreshGit();
  }
  function toggleSidebar(force) {
    userToggledSide = true;
    const hide = force === undefined ? !root.classList.contains('qv-side-hidden') : !force;
    root.classList.toggle('qv-side-hidden', hide);
    updateLayout();
    actExplorer.classList.toggle('on', !hide && !viewExplorer.hidden);
    actScm.classList.toggle('on', !hide && !viewScm.hidden);
  }
  actExplorer.addEventListener('click', () => showView('explorer'));
  actScm.addEventListener('click', () => showView('scm'));
  actExplorer.classList.add('on');

  // ---------------------------------------------------------------- keyboard (capture: before Monaco / xterm)
  root.addEventListener('keydown', e => {
    const mod = isMac ? e.metaKey : e.ctrlKey;
    const k = e.key.toLowerCase();
    if (mod && !e.shiftKey && !e.altKey && k === 's') { e.preventDefault(); e.stopPropagation(); save(active); }
    else if (e.ctrlKey && !e.altKey && !e.metaKey && e.code === 'Backquote') { e.preventDefault(); e.stopPropagation(); togglePanel(); }
    else if (mod && !e.shiftKey && !e.altKey && k === 'b') { e.preventDefault(); e.stopPropagation(); toggleSidebar(); }
    else if (mod && e.shiftKey && k === 'e') { e.preventDefault(); e.stopPropagation(); showView('explorer', true); treeEl.focus(); }
    else if ((e.ctrlKey || e.metaKey) && e.shiftKey && k === 'g') { e.preventDefault(); e.stopPropagation(); showView('scm', true); }
  }, true);

  // ---------------------------------------------------------------- notifications
  function notify(message, type = 'info', ms) {
    const n = h('div.qv-notif.' + type, null, h('span.qv-notif-ic', { html: ICONS[type] || ICONS.info }),
      h('div.qv-notif-msg', { text: message }), h('span.qv-vbtn', { html: ICONS.close, title: 'Clear Notification', onclick: () => n.remove() }));
    notifs.append(n);
    while (notifs.children.length > 3) notifs.firstChild.remove();
    setTimeout(() => n.remove(), ms || (type === 'error' ? 15000 : 6000));
  }

  // ---------------------------------------------------------------- init
  updateStatus();
  const ready = init();
  async function init() {
    loadingEl.hidden = false; welcome.hidden = true;
    loadingEl.lastChild.textContent = 'Starting Linux…';
    try {
      vm = await os.vm();
      offs.push(listen(vm, 'status', s => { if (!folder && s) loadingEl.lastChild.textContent = String(s); }));
      await vm.ready;
    } catch (e) {
      loadingEl.hidden = true;
      treeEl.replaceChildren(h('div.qv-tree-msg', { text: 'The Linux VM could not be started: ' + errMsg(e) }));
      notify('The Linux VM could not be started: ' + errMsg(e), 'error', 60000);
      return;
    }
    if (disposed) return;
    home = vm.home || home;
    wm = watchManager(vm);
    folder = expandHome(opts.folder || '~', home);
    const st = await vm.stat(folder).catch(() => null);
    if (!st || st.type !== 'dir') {
      notify(`The folder ${tildify(folder, home)} does not exist; opened your home folder instead.`, 'warning');
      folder = home;
    }
    folderHead.querySelector('.qv-sec-title').textContent = basename(folder).toUpperCase();
    updateTitle();
    offs.push(listen(vm, 'activity', () => { if (!selfInduced()) scheduleGit(); }));
    loadingEl.lastChild.textContent = 'Loading editor…';
    await refreshTree();
    refreshGit();
    try {
      monaco = await monacoReady;
      if (disposed) return;
      createEditor();
    } catch (e) {
      notify(errMsg(e) + ' — using a plain text editor instead.', 'warning', 12000);
      createFallbackEditor();
    }
    loadingEl.hidden = true;
    const files = String(opts.open || '').split(',').map(s => s.trim()).filter(Boolean);
    for (const f of files) await openFile(f.startsWith('/') || f.startsWith('~') ? expandHome(f, home) : join(folder, f), { preview: false, focus: false });
    if (!files.length) updateEditorArea();
    if (opts.terminal === true || opts.terminal === 'true') togglePanel(true, false);
  }

  // ---------------------------------------------------------------- editor
  function createEditor() {
    editor = monaco.editor.create(monacoEl, {
      model: null, theme: THEME, automaticLayout: true, fontFamily: EDITOR_FONT, fontSize: +opts.fontSize || 13, lineHeight: 19,
      minimap: { enabled: monacoEl.clientWidth > 760 }, scrollBeyondLastLine: false, smoothScrolling: true, padding: { top: 6 },
      renderLineHighlight: 'line', bracketPairColorization: { enabled: true }, stickyScroll: { enabled: false },
      overviewRulerBorder: false, scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
      fixedOverflowWidgets: false, 'semanticHighlighting.enabled': false, tabSize: 4, detectIndentation: true,
    });
    monaco.editor.setTheme(THEME);
    editor.onDidChangeCursorPosition(updateStatus);
    setupEditorGit();
    editor.onDidChangeModelOptions?.(updateStatus);
  }
  function createFallbackEditor() {
    fallbackTA = h('textarea.qv-fallback', { spellcheck: 'false', wrap: 'off' });
    monacoEl.append(fallbackTA);
    fallbackTA.addEventListener('input', () => { if (active && active.kind === 'file') { active.text = fallbackTA.value; active.version++; pin(active); updateDirty(active); } });
    fallbackTA.addEventListener('keydown', e => {
      if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); document.execCommand('insertText', false, '    '); }
    });
    fallbackTA.addEventListener('keyup', updateStatus);
    fallbackTA.addEventListener('click', updateStatus);
  }

  function makeUri(path) { return monaco.Uri.from({ scheme: 'qos', authority: uriAuth, path }); }
  function langOf(path) {
    if (!monaco) return 'plaintext';
    const name = basename(path).toLowerCase(), ext = '.' + extname(name);
    for (const l of monaco.languages.getLanguages()) {
      if ((l.filenames || []).some(f => f.toLowerCase() === name)) return l.id;
      if (ext !== '.' && (l.extensions || []).some(x => x.toLowerCase() === ext)) return l.id;
    }
    return name === 'makefile' ? 'shell' : 'plaintext';
  }
  function langName(id) {
    const l = monaco && monaco.languages.getLanguages().find(x => x.id === id);
    return (l && l.aliases && l.aliases[0]) || (id === 'plaintext' ? 'Plain Text' : id);
  }

  // ---------------------------------------------------------------- tabs
  function tabKey(t) { return t.kind === 'diff' ? t.key : t.path; }
  function findTab(key) { return tabs.find(t => tabKey(t) === key); }
  const isDirty = t => t.kind === 'file' && (t.model ? t.model.getAlternativeVersionId() !== t.savedVersion : t.version !== t.savedVersion);

  async function openFile(path, { preview = true, focus = true, line } = {}) {
    if (!vm) return;
    path = expandHome(path, home);
    let t = findTab(path);
    if (t) { if (!preview) pin(t); activate(t, focus); return t; }
    let bytes, st;
    try { [bytes, st] = await Promise.all([vm.readFile(path), vm.stat(path).catch(() => null)]); }
    catch (e) { notify(`Unable to open '${basename(path)}': ${errMsg(e)}`, 'error'); return null; }
    if (disposed) return null;
    t = findTab(path);
    if (t) { activate(t, focus); return t; }
    const mime = IMAGE_EXT[extname(path)];
    t = { path, title: basename(path), preview, mtime: st && st.mtime, size: st && st.size };
    if (mime) { t.kind = 'image'; t.url = URL.createObjectURL(new Blob([bytes], { type: mime })); t.bytes = bytes.length; }
    else if (looksBinary(bytes)) { t.kind = 'binary'; t.bytes = bytes.length; }
    else {
      t.kind = 'file';
      const text = new TextDecoder().decode(bytes);
      if (monaco) {
        const uri = makeUri(path);
        const old = monaco.editor.getModel(uri);
        if (old) old.dispose();
        t.model = monaco.editor.createModel(text, langOf(path), uri);
        t.savedVersion = t.model.getAlternativeVersionId();
        t.model.onDidChangeContent(() => { pin(t); updateDirty(t); decoLater(t); });
        t.model.onDidChangeOptions?.(() => { if (active === t) updateStatus(); });
      } else { t.text = text; t.version = 0; t.savedVersion = 0; }
    }
    t.unwatch = wm.watch(dirname(path), list => onDirListing(t, list));
    // a preview tab is replaced by the next preview
    const prev = preview && tabs.find(x => x.preview && !isDirty(x));
    if (prev) { const i = tabs.indexOf(prev); disposeTab(prev); tabs.splice(i, 1, t); }
    else { const i = active ? tabs.indexOf(active) + 1 : tabs.length; tabs.splice(i, 0, t); }
    activate(t, focus);
    if (line && editor) { editor.revealLineInCenter(line); editor.setPosition({ lineNumber: line, column: 1 }); }
    return t;
  }

  function pin(t) { if (t.preview) { t.preview = false; renderTabs(); } }

  function activate(t, focus = true) {
    if (active && active !== t && active.kind === 'file' && editor && active.model) active.viewState = editor.saveViewState();
    active = t;
    updateEditorArea();
    if (t && t.kind === 'file') {
      if (editor && t.model) {
        editor.setModel(t.model);
        if (t.viewState) editor.restoreViewState(t.viewState);
        if (focus) editor.focus();
        if (t.base === undefined) refreshQuickDiff(); else applyEditorDeco(t);
      } else if (fallbackTA) { fallbackTA.value = t.text; if (focus) fallbackTA.focus(); }
    } else if (t && t.kind === 'diff') showDiff(t);
    else if (t) showMedia(t);
    renderTabs();
    revealInTree(t && t.kind !== 'diff' ? t.path : null);
    updateStatus();
    updateTitle();
  }

  function updateEditorArea() {
    const k = active && active.kind;
    monacoEl.hidden = k !== 'file';
    diffEl.hidden = k !== 'diff';
    mediaEl.hidden = !(k === 'image' || k === 'binary');
    welcome.hidden = !!active || !loadingEl.hidden;
    crumbsEl.hidden = !active;
    if (editor && k !== 'file') editor.setModel(null);
  }

  function renderTabs() {
    tabsEl.replaceChildren(...tabs.map(t => {
      const dirty = isDirty(t);
      const close = h('span.qv-tab-close', { title: 'Close', html: dirty ? ICONS.dot : ICONS.close });
      close.addEventListener('mouseenter', () => { close.innerHTML = ICONS.close; });
      close.addEventListener('mouseleave', () => { close.innerHTML = isDirty(t) ? ICONS.dot : ICONS.close; });
      close.addEventListener('click', e => { e.stopPropagation(); closeTab(t); });
      const icon = t.kind === 'diff' ? h('span.qv-ficon.qv-diff-ic', { html: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.2"><path d="M5.5 2.5v6M2.5 5.5h6M8 12.5h5.5"/></svg>' }) : fileGlyph(t.title);
      const el = h('div.qv-tab' + (t === active ? '.on' : '') + (dirty ? '.dirty' : '') + (t.preview ? '.preview' : '') + (t.deleted ? '.deleted' : ''),
        { role: 'tab', title: t.kind === 'diff' ? `${tildify(t.path, home)} (${t.label})` : tildify(t.path, home) },
        icon, h('span.qv-tab-label', { text: t.kind === 'diff' ? `${t.title} (${t.label})` : t.title }), close);
      el.addEventListener('mousedown', e => { if (e.button === 1) { e.preventDefault(); closeTab(t); } });
      el.addEventListener('click', () => activate(t));
      el.addEventListener('dblclick', () => pin(t));
      el.addEventListener('contextmenu', e => {
        e.preventDefault();
        showMenu(e.clientX, e.clientY, [
          { label: 'Close', action: () => closeTab(t) },
          { label: 'Close Others', action: async () => { for (const x of tabs.filter(x => x !== t)) if (!(await closeTab(x))) break; } },
          { label: 'Close All', action: async () => { for (const x of [...tabs]) if (!(await closeTab(x))) break; } },
          '-',
          { label: 'Copy Path', action: () => copyText(t.path) },
          { label: 'Reveal in Explorer View', action: () => { showView('explorer', true); revealInTree(t.path); } },
        ], { variant: 'vscode' });
      });
      return el;
    }));
    const on = tabsEl.querySelector('.qv-tab.on');
    if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    renderCrumbs();
  }

  function renderCrumbs() {
    if (!active) { crumbsEl.replaceChildren(); return; }
    const p = active.path;
    const rel = folder && isInside(p, folder) ? [basename(folder), ...p.slice(folder.length + 1).split('/')] : p.split('/').filter(Boolean);
    const parts = [];
    rel.forEach((seg, i) => {
      if (i) parts.push(h('span.qv-crumb-sep', { html: ICONS.chevR }));
      parts.push(h('span.qv-crumb', null, i === rel.length - 1 ? fileGlyph(seg) : null, h('span', { text: seg })));
    });
    crumbsEl.replaceChildren(...parts);
  }

  async function closeTab(t) {
    if (isDirty(t)) {
      const r = await dialog(root, {
        title: `Do you want to save the changes you made to ${t.title}?`, message: 'Your changes will be lost if you don\'t save them.',
        buttons: [{ label: 'Save', value: 'save', primary: true }, { label: 'Don\'t Save', value: 'discard' }, { label: 'Cancel', value: null, cancel: true }],
      });
      if (!r) return false;
      if (r === 'save' && !(await save(t))) return false;
    }
    const i = tabs.indexOf(t);
    if (i < 0) return true;
    tabs.splice(i, 1);
    disposeTab(t);
    if (active === t) { active = null; activate(tabs[Math.min(i, tabs.length - 1)] || null); }
    else renderTabs();
    if (!tabs.length) { active = null; updateEditorArea(); renderTabs(); updateStatus(); updateTitle(); }
    return true;
  }
  function disposeTab(t) {
    if (t.unwatch) t.unwatch();
    if (t.url) URL.revokeObjectURL(t.url);
    if (t.model) { try { t.model.dispose(); } catch (e) { /* ignore */ } }
    if (t.orig) { try { t.orig.dispose(); t.mod.dispose(); } catch (e) { /* ignore */ } }
  }

  function updateDirty(t) {
    const el = tabsEl.children[tabs.indexOf(t)];
    if (!el) return;
    const d = isDirty(t);
    if (el.classList.contains('dirty') !== d) renderTabs();
    if (t === active) updateTitle();
  }

  async function save(t) {
    if (!t || t.kind !== 'file' || !vm) return false;
    const text = t.model ? t.model.getValue() : t.text;
    const ver = t.model ? t.model.getAlternativeVersionId() : t.version;
    try { await vm.writeFile(t.path, text); } catch (e) { notify(`Failed to save '${t.title}': ${errMsg(e)}`, 'error'); return false; }
    t.savedVersion = ver;
    t.deleted = false;
    pin(t);
    updateDirty(t);
    renderTabs();
    const st = await vm.stat(t.path).catch(() => null);
    if (st) { t.mtime = st.mtime; t.size = st.size; }
    scheduleGit();
    return true;
  }

  async function onDirListing(t, list) {
    if (disposed || t.kind !== 'file') return;
    const e = list.find(x => x.name === basename(t.path));
    if (!e) { if (!t.deleted) { t.deleted = true; renderTabs(); } return; }
    if (t.deleted) { t.deleted = false; renderTabs(); }
    if (e.mtime === t.mtime && e.size === t.size) return;
    t.mtime = e.mtime; t.size = e.size;
    if (isDirty(t)) return;
    let text;
    try { text = await vm.readText(t.path); } catch (err) { return; }
    if (disposed || isDirty(t)) return;
    if (t.model) {
      if (text === t.model.getValue()) return;
      const vs = active === t && editor ? editor.saveViewState() : null;
      t.model.pushEditOperations([], [{ range: t.model.getFullModelRange(), text }], () => null);
      t.savedVersion = t.model.getAlternativeVersionId();
      if (vs) editor.restoreViewState(vs);
    } else {
      if (text === t.text) return;
      t.text = text; t.version++; t.savedVersion = t.version;
      if (active === t && fallbackTA) fallbackTA.value = text;
    }
    updateDirty(t);
  }

  function showMedia(t) {
    if (t.kind === 'image') {
      mediaEl.replaceChildren(h('div.qv-media-img', null, h('img.qv-img', { src: t.url, alt: t.title })), h('div.qv-media-info', { text: `${t.title} · ${(t.bytes / 1000).toFixed(1)} KB` }));
    } else {
      mediaEl.replaceChildren(h('div.qv-media-msg', null,
        h('div', { text: 'The file is not displayed in the text editor because it is either binary or uses an unsupported text encoding.' })));
    }
  }

  // ---------------------------------------------------------------- status bar & title
  function updateStatus() {
    const t = active;
    const showEd = t && t.kind === 'file';
    for (const el of [sbPos, sbIndent, sbEnc, sbEol, sbLang]) el.hidden = !showEd;
    if (!showEd) return;
    if (t.model && editor) {
      const p = editor.getPosition();
      const sel = editor.getSelection();
      const selLen = sel && !sel.isEmpty() ? t.model.getValueLengthInRange(sel) : 0;
      sbPos.textContent = p ? `Ln ${p.lineNumber}, Col ${p.column}${selLen ? ` (${selLen} selected)` : ''}` : '';
      const o = t.model.getOptions();
      sbIndent.textContent = `${o.insertSpaces ? 'Spaces' : 'Tab Size'}: ${o.indentSize || o.tabSize}`;
      sbEol.textContent = t.model.getEOL() === '\n' ? 'LF' : 'CRLF';
      sbLang.textContent = langName(t.model.getLanguageId());
    } else if (fallbackTA) {
      const before = fallbackTA.value.slice(0, fallbackTA.selectionStart).split('\n');
      sbPos.textContent = `Ln ${before.length}, Col ${before[before.length - 1].length + 1}`;
      sbIndent.textContent = 'Spaces: 4'; sbEol.textContent = 'LF'; sbLang.textContent = 'Plain Text';
    }
  }
  function updateTitle() {
    if (explicitTitle || !folder) return;
    const t = active;
    const name = t ? (t.kind === 'diff' ? `${t.title} (${t.label})` : t.title) : '';
    win.setTitle(`${t && isDirty(t) ? '● ' : ''}${name ? name + ' — ' : ''}${basename(folder)}`);
  }

  // ================================================================ file tree
  const tree = { expanded: new Set(), children: new Map(), watch: new Map(), sel: null, edit: null };
  const sortEntries = list => list.filter(e => !HIDE.has(e.name))
    .sort((a, b) => ((b.type === 'dir') - (a.type === 'dir')) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));

  async function loadDir(dir) {
    const gen = folderGen;
    let list = [];
    try { list = sortEntries(await vm.ls(dir)); } catch (e) { /* unreadable: show it empty */ }
    if (gen !== folderGen || disposed) return;
    tree.children.set(dir, list);
    if (!tree.watch.has(dir)) tree.watch.set(dir, wm.watch(dir, list => { tree.children.set(dir, sortEntries(list)); renderTree(); }));
  }
  async function refreshTree() {
    tree.expanded.add(folder);
    await Promise.all([...tree.expanded].map(d => loadDir(d)));
    renderTree();
  }
  function collapseAll() {
    for (const d of [...tree.expanded]) if (d !== folder) { tree.expanded.delete(d); unwatchDir(d); }
    renderTree();
  }
  function unwatchDir(d) { const off = tree.watch.get(d); if (off) { off(); tree.watch.delete(d); } }
  async function toggleDir(dir, force) {
    const open = force === undefined ? !tree.expanded.has(dir) : force;
    if (open) { tree.expanded.add(dir); if (!tree.children.has(dir) || !tree.watch.has(dir)) await loadDir(dir); }
    else { tree.expanded.delete(dir); for (const d of [...tree.expanded]) if (isInside(d, dir) && d !== dir) tree.expanded.delete(d); unwatchDir(dir); tree.children.delete(dir); }
    renderTree();
  }

  function renderTree() {
    if (!folder) return;
    const rows = [];
    const deco = git.deco;
    const walk = (dir, depth) => {
      const kids = tree.children.get(dir) || [];
      if (tree.edit && tree.edit.mode === 'new' && tree.edit.dir === dir) rows.push(editRow(depth, tree.edit.type));
      for (const e of kids) {
        const p = join(dir, e.name);
        const isDir = e.type === 'dir';
        const open = isDir && tree.expanded.has(p);
        if (tree.edit && tree.edit.mode === 'rename' && tree.edit.path === p) { rows.push(editRow(depth, e.type, e.name)); if (open) walk(p, depth + 1); continue; }
        const d = deco.get(p) || (isDir ? deco.get(p + '/') : null);
        const row = h('div.qv-row' + (p === tree.sel ? '.sel' : '') + (active && active.path === p && active.kind !== 'diff' ? '.cur' : '') + (d ? '.git-' + d.cls : ''),
          { 'data-path': p, 'data-dir': isDir ? '1' : null, role: 'treeitem', style: { paddingLeft: (depth * 12 + 6) + 'px' }, title: tildify(p, home) },
          h('span.qv-twist', { html: isDir ? (open ? ICONS.chevD : ICONS.chevR) : '' }),
          isDir ? null : fileGlyph(e.name),
          h('span.qv-label', { text: e.name }),
          d ? h('span.qv-deco', { text: isDir ? '●' : d.letter }) : null);
        rows.push(row);
        if (open) walk(p, depth + 1);
      }
    };
    walk(folder, 0);
    if (!rows.length) rows.push(h('div.qv-tree-msg', { text: 'This folder is empty.' }));
    const st = treeEl.scrollTop;
    treeEl.replaceChildren(...rows);
    treeEl.scrollTop = st;
    const inp = treeEl.querySelector('input');
    if (inp && document.activeElement !== inp) {
      inp.focus();
      const dot = inp.value.lastIndexOf('.');
      inp.setSelectionRange(0, dot > 0 && tree.edit.type !== 'dir' ? dot : inp.value.length);
    }
  }
  function editRow(depth, type, value = '') {
    const inp = h('input.qv-tree-input', { type: 'text', spellcheck: 'false', autocomplete: 'off' });
    inp.value = value;
    inp.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); commitEdit(inp.value); }
      else if (e.key === 'Escape') { e.preventDefault(); cancelEdit(); }
    });
    inp.addEventListener('blur', () => setTimeout(() => { if (tree.edit && tree.edit.input === inp) commitEdit(inp.value); }, 0));
    if (tree.edit) tree.edit.input = inp;
    return h('div.qv-row.editing', { style: { paddingLeft: (depth * 12 + 6) + 'px' } },
      h('span.qv-twist', { html: type === 'dir' ? ICONS.chevR : '' }), type === 'dir' ? null : fileGlyph(value || 'x.txt'), inp);
  }
  function cancelEdit() { tree.edit = null; renderTree(); treeEl.focus(); }
  async function commitEdit(name) {
    const ed = tree.edit;
    if (!ed) return;
    tree.edit = null;
    name = name.trim();
    if (!name || (ed.mode === 'rename' && name === basename(ed.path))) { renderTree(); treeEl.focus(); return; }
    if (name.includes('/') && ed.mode === 'rename') { notify('A file or folder name cannot contain "/".', 'error'); renderTree(); return; }
    const dir = ed.mode === 'new' ? ed.dir : dirname(ed.path);
    const target = join(dir, name);
    if (await vm.stat(target).catch(() => null)) { notify(`A file or folder ${name} already exists at this location. Please choose a different name.`, 'error'); renderTree(); return; }
    try {
      if (ed.mode === 'new') {
        if (ed.type === 'dir') await vm.mkdir(target);
        else { if (name.includes('/')) await vm.mkdir(dirname(target)); await vm.writeFile(target, ''); }
      } else {
        await vm.rename(ed.path, target);
        await retargetTabs(ed.path, target);
      }
    } catch (e) { notify(errMsg(e), 'error'); renderTree(); return; }
    await loadDir(dir);
    if (ed.mode === 'new' && name.includes('/')) await toggleDir(dirname(target), true);
    tree.sel = target;
    renderTree();
    if (ed.mode === 'new' && ed.type !== 'dir') openFile(target, { preview: false });
    else treeEl.focus();
    scheduleGit();
  }
  async function retargetTabs(from, to) {
    for (const t of tabs) {
      if (!isInside(t.path, from)) continue;
      const np = to + t.path.slice(from.length);
      if (t.kind === 'file' && t.model) {
        const dirty = isDirty(t), vs = active === t && editor ? editor.saveViewState() : null;
        const m = monaco.editor.createModel(t.model.getValue(), langOf(np), makeUri(np));
        m.onDidChangeContent(() => { pin(t); updateDirty(t); });
        const old = t.model;
        t.model = m; t.savedVersion = dirty ? -1 : m.getAlternativeVersionId();
        if (active === t) { editor.setModel(m); if (vs) editor.restoreViewState(vs); }
        old.dispose();
      }
      t.path = np; t.title = basename(np);
      if (t.unwatch) t.unwatch();
      if (t.kind !== 'diff') t.unwatch = wm.watch(dirname(np), list => onDirListing(t, list));
    }
    renderTabs(); updateTitle(); updateStatus();
  }

  function selectedDir() {
    const s = tree.sel;
    if (!s) return folder;
    const row = treeEl.querySelector(`[data-path="${CSS.escape(s)}"]`);
    return row && row.dataset.dir ? s : dirname(s);
  }
  async function newItem(type, dir) {
    if (!folder) return;
    showView('explorer', true);
    if (dir !== folder) await toggleDir(dir, true);
    tree.edit = { mode: 'new', type, dir };
    renderTree();
  }
  function startRename(path) {
    tree.edit = { mode: 'rename', path, type: treeEl.querySelector(`[data-path="${CSS.escape(path)}"]`)?.dataset.dir ? 'dir' : 'file' };
    renderTree();
  }
  async function deletePath(path) {
    const isDir = !!treeEl.querySelector(`[data-path="${CSS.escape(path)}"]`)?.dataset.dir;
    const ok = await dialog(root, {
      title: `Are you sure you want to delete '${basename(path)}'${isDir ? ' and its contents' : ''}?`,
      message: 'This action is irreversible!',
      buttons: [{ label: 'Delete', value: true, primary: true, danger: true }, { label: 'Cancel', value: false, cancel: true }],
    });
    if (!ok) return;
    try { await vm.remove(path); } catch (e) { notify(errMsg(e), 'error'); return; }
    for (const t of tabs.filter(t => isInside(t.path, path) && t.kind !== 'diff')) { t.savedVersion = t.model ? t.model.getAlternativeVersionId() : t.version; await closeTab(t); }
    await loadDir(dirname(path));
    renderTree();
    scheduleGit();
  }
  function revealInTree(path) {
    tree.sel = path || tree.sel;
    if (!path || !folder || !isInside(path, folder)) { renderTree(); return; }
    const need = [];
    for (let d = dirname(path); d !== folder && isInside(d, folder); d = dirname(d)) if (!tree.expanded.has(d)) need.unshift(d);
    if (!need.length) { renderTree(); scrollTreeToSel(); return; }
    Promise.all(need.map(d => { tree.expanded.add(d); return loadDir(d); })).then(() => { renderTree(); scrollTreeToSel(); });
  }
  function scrollTreeToSel() {
    const r = tree.sel && treeEl.querySelector(`[data-path="${CSS.escape(tree.sel)}"]`);
    if (r) r.scrollIntoView({ block: 'nearest' });
  }

  treeEl.addEventListener('click', e => {
    const row = e.target.closest('.qv-row');
    if (!row || row.classList.contains('editing')) return;
    const p = row.dataset.path;
    tree.sel = p;
    if (row.dataset.dir) toggleDir(p);
    else { renderTree(); openFile(p, { preview: true, focus: false }); }
  });
  treeEl.addEventListener('dblclick', e => {
    const row = e.target.closest('.qv-row');
    if (row && !row.dataset.dir && !row.classList.contains('editing')) openFile(row.dataset.path, { preview: false, focus: true });
  });
  treeEl.addEventListener('contextmenu', e => {
    e.preventDefault();
    const row = e.target.closest('.qv-row');
    const p = row && !row.classList.contains('editing') ? row.dataset.path : null;
    if (p) { tree.sel = p; renderTree(); }
    const isDir = !p || !!(row && row.dataset.dir);
    const dir = p ? (isDir ? p : dirname(p)) : folder;
    showMenu(e.clientX, e.clientY, [
      { label: 'New File…', action: () => newItem('file', dir) },
      { label: 'New Folder…', action: () => newItem('dir', dir) },
      { label: 'Reveal in Files', action: () => openApp(os, win, 'explorer', { path: dir }) },
      { label: 'Open in Integrated Terminal', action: () => openTerminalAt(dir) },
      '-',
      { label: 'Copy Path', action: () => copyText(p || folder) },
      { label: 'Copy Relative Path', action: () => copyText(p ? p.slice(folder.length + 1) || '.' : '.') },
      p && '-',
      p && { label: 'Rename…', kbd: isMac ? '↵' : 'F2', action: () => startRename(p) },
      p && { label: 'Delete', kbd: isMac ? '⌘⌫' : 'Delete', action: () => deletePath(p) },
      !p && '-',
      !p && { label: 'Refresh', action: () => refreshTree() },
    ], { variant: 'vscode' });
  });
  treeEl.addEventListener('keydown', e => {
    if (e.target !== treeEl) return;
    const rows = [...treeEl.querySelectorAll('.qv-row[data-path]')];
    const i = rows.findIndex(r => r.dataset.path === tree.sel);
    const cur = rows[i];
    const sel = r => { if (r) { tree.sel = r.dataset.path; renderTree(); scrollTreeToSel(); } };
    let handled = true;
    if (e.key === 'ArrowDown') sel(rows[i + 1] || rows[0]);
    else if (e.key === 'ArrowUp') sel(rows[i - 1] || rows[rows.length - 1]);
    else if (e.key === 'ArrowRight' && cur && cur.dataset.dir) toggleDir(cur.dataset.path, true);
    else if (e.key === 'ArrowLeft' && cur) { if (cur.dataset.dir && tree.expanded.has(cur.dataset.path)) toggleDir(cur.dataset.path, false); else { const pd = dirname(cur.dataset.path); if (pd !== dirname(folder) && isInside(pd, folder) && pd !== folder) { tree.sel = pd; renderTree(); } } }
    else if (e.key === 'Enter' && cur) { if (isMac) startRename(cur.dataset.path); else if (cur.dataset.dir) toggleDir(cur.dataset.path); else openFile(cur.dataset.path, { preview: false }); }
    else if (e.key === ' ' && cur) { if (cur.dataset.dir) toggleDir(cur.dataset.path); else openFile(cur.dataset.path, { preview: true, focus: false }); }
    else if (e.key === 'F2' && cur) startRename(cur.dataset.path);
    else if ((e.key === 'Delete' || (isMac && e.metaKey && e.key === 'Backspace')) && cur) deletePath(cur.dataset.path);
    else handled = false;
    if (handled) e.preventDefault();
  });
  folderHead.addEventListener('click', () => {
    const coll = treeEl.hidden = !treeEl.hidden;
    folderHead.querySelector('.qv-twist').innerHTML = coll ? ICONS.chevR : ICONS.chevD;
  });

  // ================================================================ git / source control
  const GIT_EMPTY = () => ({ isRepo: null, root: null, gitDir: null, branch: '', unborn: false, upstream: '', ahead: 0, behind: 0, remotes: [],
    merging: false, merge: [], staged: [], changes: [], deco: new Map(), log: [], error: null });
  const git = { ...GIT_EMPTY(), busy: false, again: false, remoteBusy: false };
  const scheduleGit = debounce(() => refreshGit(), 250);
  let gitWatchOff = null;
  // Remote commands never prompt: there is no terminal to answer a password question.
  const NOPROMPT = 'GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND="ssh -oBatchMode=yes"';

  async function refreshGit(force) {
    if (!vm || !folder || disposed) return;
    if (git.busy) { git.again = true; return; }
    git.busy = true;
    try {
      const gen = folderGen;
      // Root and git dir, the remotes (remote.NAME.url lines; none is not an error), then the status.
      const r = await vmExec(vm, 'git rev-parse --show-toplevel --absolute-git-dir && git config --get-regexp \'^remote\\..*\\.url$\'; '
        + 'git -c core.quotepath=false --no-optional-locks status --porcelain -b -uall', folder);
      if (disposed) return;
      if (gen !== folderGen) { git.again = true; return; }
      const out = String(r.output || '').replace(/\r/g, '');
      if (r.code !== 0) {
        git.isRepo = /not a git repository/i.test(out) ? false : git.isRepo;
        git.error = git.isRepo === false ? null : out.trim();
        if (git.isRepo === false) Object.assign(git, GIT_EMPTY(), { isRepo: false });
      } else {
        const lines = out.split('\n');
        git.isRepo = true; git.error = null;
        const newRoot = lines[0].trim();
        git.gitDir = lines[1].trim();
        if (newRoot !== git.root) {
          git.root = newRoot;
          if (gitWatchOff) gitWatchOff();
          gitWatchOff = wm.watch(git.gitDir, () => scheduleGit());
        }
        const staged = [], changes = [], merge = [], remotes = [];
        const merging = !!(await vm.stat(git.gitDir + '/MERGE_HEAD').catch(() => null));
        for (const l of lines.slice(2)) {
          const rm = /^remote\.(.+)\.url /.exec(l);
          if (rm) { remotes.push(rm[1]); continue; }
          if (l.startsWith('## ')) { parseBranch(l.slice(3)); continue; }
          if (l.length < 4) continue;
          const X = l[0], Y = l[1];
          let p = l.slice(3), from = null;
          const arrow = p.indexOf(' -> ');
          if (arrow >= 0 && (X === 'R' || X === 'C')) { from = unquoteGit(p.slice(0, arrow)); p = p.slice(arrow + 4); }
          p = unquoteGit(p);
          if (X === '!') continue;
          const abs = join(git.root, p);
          if (X === '?' && Y === '?') { changes.push({ path: abs, rel: p, st: 'U', untracked: true }); continue; }
          if ('UDA'.includes(X) && 'UDA'.includes(Y) && (X === 'U' || Y === 'U' || (X === Y && X !== ' '))) { merge.push({ path: abs, rel: p, st: '!', conflict: true }); continue; }
          if (X !== ' ') staged.push({ path: abs, rel: p, st: X, from });
          if (Y !== ' ') changes.push({ path: abs, rel: p, st: Y });
        }
        if (merging && !git.merging && !scmMsg.value) {
          scmMsg.value = (await vm.readText(git.gitDir + '/MERGE_MSG').catch(() => '')).split('\n').filter(l => !l.startsWith('#')).join('\n').trim();
          autoGrow();
        }
        Object.assign(git, { staged, changes, merge, remotes, merging });
        if (!scmCollapsed.has('graph')) await loadLog();
      }
      computeDeco();
      renderScm();
      renderTree();
      updateBranch();
      refreshOpenDiff();
      refreshQuickDiff();
    } catch (e) {
      git.error = errMsg(e);
      renderScm();
    } finally {
      git.busy = false;
      if (git.again) { git.again = false; scheduleGit(); }
    }
  }
  function parseBranch(b) {
    let m;
    Object.assign(git, { upstream: '', ahead: 0, behind: 0, unborn: false });
    if ((m = /^(?:No commits yet|Initial commit) on (.+)$/.exec(b))) { git.branch = m[1]; git.unborn = true; return; }
    if (b.startsWith('HEAD (no branch)')) { git.branch = 'HEAD'; return; }
    m = /^(.+?)(?:\.\.\.(\S+))?(?: \[(.*)\])?$/.exec(b);
    git.branch = m[1];
    if (m[2] && !/gone/.test(m[3] || '')) git.upstream = m[2];
    git.ahead = +((/ahead (\d+)/.exec(m[3] || '') || [])[1] || 0);
    git.behind = +((/behind (\d+)/.exec(m[3] || '') || [])[1] || 0);
  }

  function computeDeco() {
    const deco = new Map();
    const cls = { M: 'mod', A: 'add', D: 'del', R: 'add', C: 'add', U: 'untracked', '!': 'conflict' };
    const add = (e, staged) => {
      const letter = e.st === 'U' ? 'U' : e.st;
      if (!deco.has(e.path) || !staged) deco.set(e.path, { letter, cls: cls[e.st] || 'mod' });
      for (let d = dirname(e.path); folder && isInside(d, folder) && d !== folder; d = dirname(d)) if (!deco.has(d + '/')) deco.set(d + '/', { letter: '●', cls: cls[e.st] || 'mod' });
    };
    git.staged.forEach(e => add(e, true));
    git.changes.forEach(e => add(e, false));
    git.merge.forEach(e => add(e, false));
    git.deco = deco;
  }

  function updateBranch() {
    const n = git.staged.length + git.changes.length + git.merge.length;
    scmBadge.hidden = !n; scmBadge.textContent = n > 99 ? '99+' : String(n);
    sbBranch.hidden = !git.isRepo;
    sbSync.hidden = !git.isRepo || git.unborn || !(git.upstream || git.remotes.length);
    if (!git.isRepo) return;
    sbBranch.replaceChildren(h('span.qa-ic', { html: ICONS.branch }), h('span', { text: git.branch + (n ? '*' : '') + (git.merging ? ' (Merging)' : '') }));
    sbSync.classList.toggle('busy', git.remoteBusy);
    if (git.upstream) {
      sbSync.title = `${git.upstream}: ${git.behind} commit(s) to pull, ${git.ahead} to push. Click to synchronize.`;
      sbSync.replaceChildren(h('span.qa-ic', { html: GIT_ICONS.sync }));
      if (git.ahead || git.behind) sbSync.append(h('span', { text: `${git.behind}↓ ${git.ahead}↑` }));
    } else {
      sbSync.title = `Publish ${git.branch} to ${pickRemote()}`;
      sbSync.replaceChildren(h('span.qa-ic', { html: GIT_ICONS.publish }));
    }
    scmMsg.placeholder = `Message (${MOD}Enter to commit on "${git.branch}")`;
    // With nothing to commit, the button offers the next step: sync or publish (as in VS Code).
    const clean = !n, action = !clean || git.unborn ? 'commit' : git.upstream ? (git.ahead || git.behind ? 'sync' : 'commit') : git.remotes.length ? 'publish' : 'commit';
    scmCommit.dataset.action = action;
    scmCommit.replaceChildren(...{
      commit: [h('span.qa-ic', { html: ICONS.check }), h('span', { text: 'Commit' })],
      sync: [h('span.qa-ic', { html: GIT_ICONS.sync }), h('span', { text: `Sync Changes ${git.behind ? git.behind + '↓ ' : ''}${git.ahead ? git.ahead + '↑' : ''}`.trim() })],
      publish: [h('span.qa-ic', { html: GIT_ICONS.publish }), h('span', { text: 'Publish Branch' })],
    }[action]);
  }

  function renderScm() {
    if (git.isRepo === false) {
      scmBody.classList.add('norepo');
      scmList.replaceChildren(h('div.qv-scm-empty', null,
        h('div.qv-p', { text: 'The folder currently open doesn\'t have a git repository. You can initialize a repository which will enable source control features powered by git.' }),
        h('button.qv-btn', { type: 'button', onclick: initRepo }, 'Initialize Repository'),
        h('div.qv-p.qv-dim', { text: 'Tip: you can also run `git init` in the terminal.' })));
      return;
    }
    scmBody.classList.remove('norepo');
    if (git.isRepo === null) { scmList.replaceChildren(h('div.qv-tree-msg', { text: git.error || 'Loading…' })); return; }
    const sections = [];
    const groupHead = (key, title, acts, count) => {
      const collapsed = scmCollapsed.has(key);
      sections.push(h('div.qv-scm-group', { 'data-group': key, onclick: () => { if (collapsed) scmCollapsed.delete(key); else scmCollapsed.add(key); if (key === 'graph' && collapsed) loadLog().then(renderScm); else renderScm(); } },
        h('span.qv-twist', { html: collapsed ? ICONS.chevR : ICONS.chevD }), h('span.qv-scm-gtitle', { text: title }), acts, count === undefined ? null : h('span.qv-count', { text: String(count) })));
      return !collapsed;
    };
    const group = (key, title, items) => {
      const staged = key === 'staged';
      const acts = h('span.qv-sec-actions', null,
        staged ? viewBtn('minus', 'Unstage All Changes', () => unstage(items)) : viewBtn('discard', 'Discard All Changes', () => discard(items)),
        staged ? null : viewBtn('plus', 'Stage All Changes', () => stage(items)));
      if (!groupHead(key, title, acts, items.length)) return;
      for (const it of items) {
        const dir = it.rel.includes('/') ? dirname(it.rel) : '';
        const row = h('div.qv-scm-item.git-' + ({ M: 'mod', A: 'add', D: 'del', R: 'add', U: 'untracked', '!': 'conflict' }[it.st] || 'mod'),
          { title: `${tildify(it.path, home)} • ${staged ? 'Staged ' : ''}${STATUS_WORD[it.st] || it.st}` },
          fileGlyph(basename(it.rel)), h('span.qv-scm-name', { text: basename(it.rel) }), h('span.qv-scm-dir', { text: dir }),
          h('span.qv-sec-actions', null,
            it.st !== 'D' ? viewBtn('openFile', 'Open File', () => openFile(it.path, { preview: false })) : null,
            staged ? null : viewBtn('discard', 'Discard Changes', () => discard([it])),
            staged ? viewBtn('minus', 'Unstage Changes', () => unstage([it])) : viewBtn('plus', it.conflict ? 'Stage Changes (Mark as Resolved)' : 'Stage Changes', () => stage([it]))),
          h('span.qv-scm-st', { text: it.st }));
        // A conflicted file opens as a file (with its conflict markers), not as a diff.
        const open = () => it.conflict ? openFile(it.path, { preview: false }) : openDiff(it, staged);
        row.addEventListener('click', open);
        row.addEventListener('contextmenu', e => {
          e.preventDefault();
          showMenu(e.clientX, e.clientY, [
            !it.conflict && { label: 'Open Changes', action: open },
            it.st !== 'D' && { label: 'Open File', action: () => openFile(it.path, { preview: false }) },
            '-',
            staged ? { label: 'Unstage Changes', action: () => unstage([it]) } : { label: it.conflict ? 'Mark as Resolved' : 'Stage Changes', action: () => stage([it]) },
            !staged && { label: 'Discard Changes', action: () => discard([it]) },
            '-',
            { label: 'Copy Path', action: () => copyText(it.path) },
          ], { variant: 'vscode' });
        });
        sections.push(row);
      }
    };
    if (git.merge.length) group('merge', 'Merge Changes', git.merge);
    if (git.staged.length) group('staged', 'Staged Changes', git.staged);
    if (git.changes.length) group('changes', 'Changes', git.changes);
    if (git.error) sections.push(h('div.qv-tree-msg.err', { text: git.error }));
    if (!git.unborn && groupHead('graph', 'Graph', h('span.qv-sec-actions', null, viewBtn('refresh', 'Refresh', () => loadLog().then(renderScm))))) sections.push(renderGraph());
    scmList.replaceChildren(...sections);
  }
  const scmCollapsed = new Set();

  const relArgs = items => items.map(i => shq(i.rel)).join(' ');
  async function gitRun(cmd, what, { quiet = false } = {}) {
    const r = await vmExec(vm, cmd, git.root || folder);
    if (r.code !== 0 && !quiet) notify(`Git: ${what} failed.\n${String(r.output || '').trim()}`, 'error');
    await refreshGit(true);
    return r.code === 0 ? (r.output || '') || true : false;
  }
  async function stage(items) {
    if (!items.length) return;
    const del = items.filter(i => i.st === 'D'), rest = items.filter(i => i.st !== 'D');
    if (rest.length) await gitRun(`git add -- ${relArgs(rest)}`, 'stage');
    if (del.length) await gitRun(`git rm -q --cached -- ${relArgs(del)}`, 'stage');
  }
  async function unstage(items) {
    if (!items.length) return;
    if (git.unborn) await gitRun(`git rm -q -r --cached -- ${relArgs(items)}`, 'unstage');
    else await gitRun(`git reset -q -- ${relArgs(items)}`, 'unstage');
  }
  async function discard(items) {
    if (!items.length) return;
    const untracked = items.filter(i => i.untracked), tracked = items.filter(i => !i.untracked && !i.conflict);
    const one = items.length === 1;
    const ok = await dialog(root, {
      title: one ? (untracked.length ? `Are you sure you want to DELETE ${basename(items[0].rel)}?` : `Are you sure you want to discard changes in ${basename(items[0].rel)}?`)
        : `Are you sure you want to discard ALL changes in ${items.length} files?`,
      message: untracked.length ? 'This is IRREVERSIBLE! This file will be FOREVER LOST if you proceed.' : 'This is IRREVERSIBLE! Your current working set will be FOREVER LOST if you proceed.',
      buttons: [{ label: untracked.length && one ? 'Delete File' : one ? 'Discard File' : 'Discard All', value: true, primary: true, danger: true }, { label: 'Cancel', value: false, cancel: true }],
    });
    if (!ok) return;
    if (tracked.length) await gitRun(`git checkout -q -- ${relArgs(tracked)}`, 'discard');
    for (const u of untracked) { try { await vm.remove(u.path); } catch (e) { notify(errMsg(e), 'error'); } }
    await refreshGit(true);
  }
  async function commit({ amend = false } = {}) {
    if (!git.isRepo) return;
    if (!amend && scmCommit.dataset.action === 'sync') return sync();
    if (!amend && scmCommit.dataset.action === 'publish') return publish();
    const msg = scmMsg.value.trim();
    if (git.merge.length) { notify('Resolve all merge conflicts and stage the files (+) before committing.', 'warning'); return; }
    if (!msg && !amend) { scmMsg.focus(); scmMsg.classList.add('invalid'); notify('Please provide a commit message.', 'info', 3000); return; }
    let all = false;
    if (!git.staged.length && !amend && !git.merging) {
      if (!git.changes.length) { notify('There are no changes to commit.', 'info'); return; }
      const r = await dialog(root, {
        title: 'There are no staged changes to commit.', message: 'Would you like to stage all your changes and commit them directly?', icon: 'info',
        buttons: [{ label: 'Yes', value: true, primary: true }, { label: 'Cancel', value: false, cancel: true }],
      });
      if (!r) return;
      all = true;
    }
    scmCommit.disabled = true;
    try {
      const cwd = git.root || folder;
      const cmd = `git commit -q ${amend ? '--amend ' : ''}${msg ? '-m ' + shq(msg) : '--no-edit'}`;
      let r = await vmExec(vm, `${all ? 'git add -A && ' : ''}${cmd}`, cwd);
      if (r.code !== 0 && /tell me who you are|empty ident|auto-detect email/i.test(r.output || '')) {
        const ok = await dialog(root, {
          title: 'Git doesn’t know who you are yet', icon: 'info',
          message: 'Every commit records an author. Set yours in the terminal:\n\ngit config --global user.name "Your Name"\ngit config --global user.email "you@example.com"\n\nor continue with a placeholder identity.',
          buttons: [{ label: 'Use a Placeholder Identity', value: true, primary: true }, { label: 'Cancel', value: false, cancel: true }],
        });
        if (ok) {
          await vmExec(vm, 'git config --global user.name "Student" && git config --global user.email "student@example.com"', cwd);
          r = await vmExec(vm, cmd, cwd);
        } else r = null;
      }
      if (r && r.code !== 0) notify(`Git: commit failed.\n${String(r.output || '').trim()}`, 'error');
      else if (r) { scmMsg.value = ''; autoGrow(); }
      await refreshGit(true);
    } finally { scmCommit.disabled = false; }
  }
  async function initRepo() {
    const r = await vmExec(vm, 'git init', folder);
    if (r.code !== 0) notify('Git: init failed.\n' + String(r.output || '').trim(), 'error');
    git.root = null;
    await refreshGit(true);
  }
  function autoGrow() { scmMsg.style.height = 'auto'; scmMsg.style.height = Math.min(scmMsg.scrollHeight, 120) + 'px'; }
  scmMsg.addEventListener('input', () => { scmMsg.classList.remove('invalid'); autoGrow(); });
  scmMsg.addEventListener('keydown', e => { if ((isMac ? e.metaKey : e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); commit(); } });
  scmCommit.addEventListener('click', () => commit());

  // ---------------------------------------------------------------- branches, remotes, stash
  function gitMenu() {
    const ok = git.isRepo, born = ok && !git.unborn, remote = born && (git.upstream || git.remotes.length);
    return [
      { label: 'Pull', disabled: !git.upstream, action: () => remoteRun(`git pull --no-rebase -q`, 'pull') },
      { label: 'Push', disabled: !remote, action: () => (git.upstream ? remoteRun('git push -q', 'push') : publish()) },
      { label: 'Fetch', disabled: !(ok && git.remotes.length), action: () => remoteRun('git fetch -q --all --prune', 'fetch') },
      { label: 'Sync', disabled: !git.upstream, action: () => sync() },
      '-',
      { label: 'Checkout to…', disabled: !ok, action: () => checkoutPick() },
      { label: 'Create Branch…', disabled: !ok, action: () => createBranch() },
      { label: 'Merge Branch…', disabled: !born, action: () => mergeBranch() },
      { label: 'Delete Branch…', disabled: !born, action: () => deleteBranch() },
      git.merging && { label: 'Abort Merge', action: () => gitRun('git merge --abort', 'abort merge') },
      '-',
      { label: 'Commit (Amend)', disabled: !born, action: () => commit({ amend: true }) },
      { label: 'Undo Last Commit', disabled: !born, action: () => undoCommit() },
      '-',
      { label: 'Stage All Changes', disabled: !(git.changes.length || git.merge.length), action: () => stage([...git.merge, ...git.changes]) },
      { label: 'Unstage All Changes', disabled: !git.staged.length, action: () => unstage(git.staged) },
      { label: 'Discard All Changes', disabled: !git.changes.length, action: () => discard(git.changes) },
      '-',
      { label: 'Stash', disabled: !born || !(git.staged.length || git.changes.some(c => !c.untracked)), action: () => stash(false) },
      { label: 'Stash (Include Untracked)', disabled: !born || !(git.staged.length || git.changes.length), action: () => stash(true) },
      { label: 'Pop Latest Stash', disabled: !born, action: () => gitRun('git stash pop -q', 'pop stash') },
      '-',
      { label: 'Add Remote…', disabled: !ok, action: () => addRemote() },
    ];
  }
  async function refs() {
    const r = await vmExec(vm, 'git for-each-ref --sort=-committerdate --format="%(refname)%09%(objectname:short)%09%(subject)" refs/heads refs/remotes refs/tags', git.root);
    return String(r.output || '').split('\n').map(l => l.split('\t')).filter(p => p.length >= 2 && !p[0].endsWith('/HEAD')).map(([ref, hash, subject]) => {
      const kind = ref.startsWith('refs/heads/') ? 'branch' : ref.startsWith('refs/tags/') ? 'tag' : 'remote';
      const name = ref.replace(/^refs\/(heads|tags|remotes)\//, '');
      return { name, kind, label: name, description: `${kind === 'remote' ? 'Remote branch at ' : kind === 'tag' ? 'Tag at ' : ''}${hash} • ${subject || ''}`, icon: kind === 'tag' ? GIT_ICONS.tag : kind === 'remote' ? GIT_ICONS.cloud : ICONS.branch };
    });
  }
  const NEW_BRANCH = { label: '+ Create new branch…', action: 'new' }, NEW_BRANCH_FROM = { label: '+ Create new branch from…', action: 'from' };
  async function checkoutPick() {
    if (!git.isRepo) return;
    const all = await refs();
    const pick = await quickPick({ placeholder: 'Select a branch or tag to checkout', items: [NEW_BRANCH, NEW_BRANCH_FROM, ...all.filter(r => !(r.kind === 'branch' && r.name === git.branch))] });
    if (!pick) return;
    if (pick.action === 'new') return createBranch();
    if (pick.action === 'from') return createBranch(true);
    if (pick.kind === 'remote') {
      const local = pick.name.slice(pick.name.indexOf('/') + 1);
      if (!all.some(r => r.kind === 'branch' && r.name === local)) return gitRun(`git checkout -q --track ${shq(pick.name)}`, 'checkout');
    }
    return gitRun(`git checkout -q ${shq(pick.name)}${pick.kind === 'tag' ? ' --' : ''}`, 'checkout');
  }
  async function createBranch(from = false) {
    let base = '';
    if (from) {
      const pick = await quickPick({ placeholder: 'Select a ref to create the branch from', items: await refs() });
      if (!pick) return;
      base = ' ' + shq(pick.name);
    }
    const name = await quickInput({ placeholder: 'Branch name', prompt: 'Please provide a new branch name', validate: branchNameError });
    if (name) await gitRun(`git checkout -q -b ${shq(name)}${base}`, 'create branch');
  }
  async function branchNameError(name) {
    if (!name) return 'Please provide a branch name';
    const r = await vmExec(vm, `git check-ref-format --branch ${shq(name)}`, git.root);
    return r.code === 0 ? '' : `"${name}" is not a valid branch name`;
  }
  async function mergeBranch() {
    const pick = await quickPick({ placeholder: 'Select a branch to merge from', items: (await refs()).filter(r => r.kind !== 'tag' && r.name !== git.branch) });
    if (!pick) return;
    const r = await vmExec(vm, `git merge --no-edit ${shq(pick.name)}`, git.root);
    const out = String(r.output || '').trim();
    if (r.code !== 0 && /CONFLICT/.test(out)) { showView('scm', true); notify('There are merge conflicts. Resolve them in the editor, stage the files (+) and commit.', 'warning', 12000); }
    else if (r.code !== 0) notify(`Git: merge failed.\n${out}`, 'error');
    else if (/Already up to date/i.test(out)) notify('Already up to date.', 'info', 3000);
    await refreshGit(true);
  }
  async function deleteBranch() {
    const pick = await quickPick({ placeholder: 'Select a branch to delete', items: (await refs()).filter(r => r.kind === 'branch' && r.name !== git.branch) });
    if (!pick) return;
    if (await gitRun(`git branch -d ${shq(pick.name)}`, 'delete branch', { quiet: true })) return;
    const force = await dialog(root, {
      title: `The branch '${pick.name}' is not fully merged. Delete anyway?`, icon: 'warning',
      buttons: [{ label: 'Delete Branch', value: true, primary: true, danger: true }, { label: 'Cancel', value: false, cancel: true }],
    });
    if (force) await gitRun(`git branch -D ${shq(pick.name)}`, 'delete branch');
  }
  async function undoCommit() {
    const r = await vmExec(vm, 'git log -1 --format=%B && git rev-parse -q --verify HEAD~1 >/dev/null && echo "#parent"', git.root);
    const out = String(r.output || '');
    const msg = out.replace(/\n#parent\n?$/, '').trim();
    // The first commit has no parent: un-commit by deleting the branch ref (the files stay staged).
    if (await gitRun(out.includes('#parent') ? 'git reset -q --soft HEAD~1' : 'git update-ref -d HEAD', 'undo last commit') && !scmMsg.value) { scmMsg.value = msg; autoGrow(); }
  }
  async function stash(untracked) {
    const msg = await quickInput({ placeholder: 'Stash message (optional)', prompt: 'Press Enter to stash', allowEmpty: true });
    if (msg === null) return;
    await gitRun(`git stash push -q${untracked ? ' -u' : ''}${msg ? ' -m ' + shq(msg) : ''}`, 'stash');
  }
  async function addRemote() {
    const url = await quickInput({ placeholder: 'Repository URL or path, e.g. ../shared.git', prompt: 'Provide a repository URL or a path on this computer', validate: v => v ? '' : 'Please provide a URL' });
    if (!url) return;
    const name = await quickInput({ value: git.remotes.includes('origin') ? '' : 'origin', placeholder: 'Remote name', prompt: 'Provide a remote name',
      validate: v => !v ? 'Please provide a remote name' : git.remotes.includes(v) ? `Remote '${v}' already exists.` : '' });
    if (name) await gitRun(`git remote add ${shq(name)} ${shq(url)}`, 'add remote');
  }
  const pickRemote = () => git.remotes.includes('origin') ? 'origin' : git.remotes[0];
  async function remoteRun(cmd, what) {
    if (git.remoteBusy) return false;
    git.remoteBusy = true; updateBranch();
    try {
      const r = await vmExec(vm, `${NOPROMPT} ${cmd}`, git.root);
      const out = String(r.output || '').trim();
      const conflict = /CONFLICT/.test(out);
      if (r.code !== 0) notify(conflict ? 'There are merge conflicts. Resolve them in the editor, stage the files (+) and commit.' : `Git: ${what} failed.\n${out}`, conflict ? 'warning' : 'error', 15000);
      return r.code === 0;
    } finally { git.remoteBusy = false; await refreshGit(true); }
  }
  async function sync() { if (git.behind && !(await remoteRun('git pull --no-rebase -q', 'pull'))) return; if (git.ahead) await remoteRun('git push -q', 'push'); }
  async function publish() {
    let remote = pickRemote();
    if (git.remotes.length > 1) {
      const pick = await quickPick({ placeholder: `Pick a remote to publish the branch '${git.branch}' to:`, items: git.remotes.map(r => ({ label: r })) });
      if (!pick) return;
      remote = pick.label;
    }
    if (remote) await remoteRun(`git push -q -u ${shq(remote)} ${shq(git.branch)}`, 'publish');
  }
  function syncOrPublish() { return git.upstream ? sync() : publish(); }

  // ---------------------------------------------------------------- graph (Source Control Graph)
  async function loadLog() {
    if (!git.isRepo || git.unborn) { git.log = []; return; }
    const r = await vmExec(vm, 'git log --topo-order -n 60 --format="%H%x1f%P%x1f%D%x1f%an%x1f%at%x1f%s" HEAD --branches --remotes --tags --', git.root);
    git.log = r.code ? [] : String(r.output || '').split('\n').filter(Boolean).map(l => {
      const [hash, parents, refs, author, at, subject] = l.split('\x1f');
      return { hash, parents: parents ? parents.split(' ') : [], refs: refs ? refs.split(', ') : [], author, at: +at * 1000, subject };
    });
  }
  const LANE_COLORS = ['#ffb000', '#dc267f', '#994f00', '#40b0a6', '#b66dff'];
  const graphOpen = new Map();   // hash -> files of an expanded commit
  function renderGraph() {
    const H = 22, W = 11, x = i => 8 + i * W, color = i => LANE_COLORS[i % LANE_COLORS.length];
    const rows = graphLayout(git.log);
    const width = x(Math.max(1, ...rows.map(r => Math.max(r.before.length, r.after.length, r.col + 1)))) - 2;
    const box = h('div.qv-graph');
    git.log.forEach((c, i) => {
      const { col, before, after, merges } = rows[i];
      const curve = (x1, y1, x2, y2) => x1 === x2 ? `M${x1} ${y1}V${y2}` : `M${x1} ${y1}C${x1} ${(y1 + y2) / 2} ${x2} ${(y1 + y2) / 2} ${x2} ${y2}`;
      const paths = [];
      before.forEach((hsh, k) => {
        if (!hsh) return;
        if (hsh === c.hash) paths.push([curve(x(k), 0, x(col), H / 2), k]);
        else paths.push([`M${x(k)} 0V${H}`, k]);
      });
      if (after[col]) paths.push([`M${x(col)} ${H / 2}V${H}`, col]);
      merges.forEach(k => paths.push([curve(x(col), H / 2, x(k), H), k]));
      const svg = `<svg width="${width}" height="${H}" viewBox="0 0 ${width} ${H}">${paths.map(([d, k]) => `<path d="${d}" stroke="${color(k)}" stroke-width="1.5" fill="none"/>`).join('')}`
        + `<circle cx="${x(col)}" cy="${H / 2}" r="${c.parents.length > 1 ? 4 : 3.5}" fill="${c.parents.length > 1 ? '#181818' : color(col)}" stroke="${color(col)}" stroke-width="${c.parents.length > 1 ? 2 : 0}"/></svg>`;
      const badges = c.refs.map(r => r.replace(/^HEAD -> /, '')).filter(r => r !== 'HEAD').map(r => h('span.qv-graph-ref' + (r.startsWith('tag: ') ? '.tag' : git.remotes.some(m => r.startsWith(m + '/')) ? '.remote' : ''),
        { title: r }, h('span.qa-ic', { html: r.startsWith('tag: ') ? GIT_ICONS.tag : git.remotes.some(m => r.startsWith(m + '/')) ? GIT_ICONS.cloud : ICONS.branch }), h('span', { text: r.replace(/^tag: /, '') })));
      const open = graphOpen.has(c.hash);
      const row = h('div.qv-graph-row' + (c.refs.some(r => r.startsWith('HEAD')) ? '.head' : ''),
        { title: `${c.hash.slice(0, 7)} • ${c.author} • ${new Date(c.at).toLocaleString()}\n\n${c.subject}`, 'data-hash': c.hash },
        h('span.qv-graph-svg', { html: svg }), h('span.qv-graph-msg', { text: c.subject }), h('span.qv-graph-author', { text: c.author }), ...badges);
      row.addEventListener('click', () => toggleCommit(c));
      row.addEventListener('contextmenu', e => {
        e.preventDefault();
        showMenu(e.clientX, e.clientY, [
          { label: 'Checkout (Detached)', action: () => gitRun(`git checkout -q --detach ${c.hash}`, 'checkout') },
          { label: 'Create Branch…', action: async () => { const n = await quickInput({ placeholder: 'Branch name', prompt: `Create a branch at ${c.hash.slice(0, 7)}`, validate: branchNameError }); if (n) gitRun(`git checkout -q -b ${shq(n)} ${c.hash}`, 'create branch'); } },
          '-',
          { label: 'Copy Commit ID', action: () => copyText(c.hash) },
          { label: 'Copy Commit Message', action: () => copyText(c.subject) },
        ], { variant: 'vscode' });
      });
      box.append(row);
      if (open) for (const f of graphOpen.get(c.hash)) {
        const item = h('div.qv-scm-item.qv-graph-file.git-' + ({ M: 'mod', A: 'add', D: 'del', R: 'add' }[f.st] || 'mod'), { title: f.rel, style: { paddingLeft: (width + 10) + 'px' } },
          fileGlyph(basename(f.rel)), h('span.qv-scm-name', { text: basename(f.rel) }), h('span.qv-scm-dir', { text: f.rel.includes('/') ? dirname(f.rel) : '' }), h('span.qv-scm-st', { text: f.st }));
        item.addEventListener('click', () => openCommitDiff(c, f));
        box.append(item);
      }
    });
    if (!git.log.length) box.append(h('div.qv-tree-msg', { text: 'No commits yet.' }));
    return box;
  }
  async function toggleCommit(c) {
    if (graphOpen.has(c.hash)) { graphOpen.delete(c.hash); renderScm(); return; }
    const range = c.parents.length ? `${c.parents[0]} ${c.hash}` : `--root ${c.hash}`;
    const r = await vmExec(vm, `git -c core.quotepath=false diff-tree -r -M --no-commit-id --name-status ${range}`, git.root);
    graphOpen.set(c.hash, String(r.output || '').split('\n').filter(Boolean).map(l => {
      const p = l.split('\t');
      return { st: p[0][0], from: p.length > 2 ? unquoteGit(p[1]) : null, rel: unquoteGit(p[p.length - 1]) };
    }));
    renderScm();
  }
  async function openCommitDiff(c, f) {
    const short = c.hash.slice(0, 7), p0 = c.parents[0];
    const left = p0 && f.st !== 'A' ? await gitShow(`${p0}:${f.from || f.rel}`) : '';
    const right = f.st !== 'D' ? await gitShow(`${c.hash}:${f.rel}`) : '';
    showDiffTab({ key: `diff:${c.hash}:${f.rel}`, path: join(git.root, f.rel), label: short, left, right });
  }

  // ---------------------------------------------------------------- quick input (branch pickers and names)
  // VS Code's quick pick: filter box over a list. Resolves to the chosen item or null.
  function quickPick({ placeholder, items }) { return quickBox({ placeholder, items }); }
  // VS Code's input box: a single line with a prompt and validation. Resolves to the text or null.
  function quickInput(o) { return quickBox({ ...o, input: true }); }
  function quickBox({ placeholder = '', items = [], input: inputMode = false, value = '', prompt = '', validate, allowEmpty = false }) {
    if (picker) picker.close(false);
    return new Promise(resolve => {
      const input = h('input.qv-quick-input', { type: 'text', spellcheck: 'false', autocomplete: 'off', placeholder, 'aria-label': placeholder });
      const msg = h('div.qv-quick-msg', { hidden: true });
      const note = h('div.qv-quick-note', { text: prompt ? `${prompt} (Press 'Enter' to confirm or 'Escape' to cancel)` : '', hidden: !inputMode });
      const list = h('div.qv-quick-list', { role: 'listbox', hidden: inputMode });
      const box = h('div.qv-quick', { role: 'dialog', 'aria-label': placeholder }, h('div.qv-quick-row', null, input), note, msg, list);
      const prevFocus = document.activeElement;
      let shown = [], sel = 0, done = false;
      function render() {
        const f = input.value.toLowerCase();
        shown = items.filter(it => it.label.toLowerCase().includes(f) || (it.description || '').toLowerCase().includes(f));
        sel = Math.min(Math.max(sel, 0), shown.length - 1);
        list.replaceChildren(...shown.map((it, i) => h('div.qv-quick-item' + (i === sel ? '.sel' : ''), { role: 'option', 'data-i': String(i) },
          it.icon ? h('span.qa-ic.plain', { html: it.icon }) : null, h('span.qv-quick-label', { text: it.label }),
          it.description ? h('span.qv-quick-desc', { text: it.description }) : null)));
        if (!shown.length && !inputMode) list.replaceChildren(h('div.qv-quick-empty', { text: 'No matching results' }));
        const cur = list.children[sel];
        if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
      }
      async function accept() {
        if (!inputMode) { if (shown[sel]) finish(shown[sel]); return; }
        const v = input.value.trim();
        if (!v && !allowEmpty) { if (!validate) return; }
        const err = validate ? await validate(v) : '';
        if (done) return;
        if (err) { msg.textContent = err; msg.hidden = false; return; }
        finish(v);
      }
      function finish(v) {
        if (done) return;
        done = true;
        if (picker === self) picker = null;
        box.remove();
        root.removeEventListener('pointerdown', onDown, true);
        if (prevFocus && prevFocus.focus && root.contains(prevFocus)) prevFocus.focus({ preventScroll: true });
        resolve(v);
      }
      const onDown = e => { if (!box.contains(e.target)) finish(null); };
      input.addEventListener('input', () => { sel = 0; msg.hidden = true; render(); });
      input.addEventListener('keydown', e => {
        let handled = true;
        if (e.key === 'ArrowDown' && shown.length) { sel = (sel + 1) % shown.length; render(); }
        else if (e.key === 'ArrowUp' && shown.length) { sel = (sel - 1 + shown.length) % shown.length; render(); }
        else if (e.key === 'Enter') accept();
        else if (e.key === 'Escape') finish(null);
        else handled = false;
        if (handled) { e.preventDefault(); e.stopPropagation(); }
      });
      list.addEventListener('click', e => { const el = e.target.closest('.qv-quick-item'); if (el) finish(shown[+el.dataset.i]); });
      const self = picker = { input, close: () => finish(null) };
      root.append(box);
      root.addEventListener('pointerdown', onDown, true);
      input.value = value;
      render();
      input.focus();
      input.select();
    });
  }

  // ---------------------------------------------------------------- editor: quick diff gutter and merge conflicts
  // As in VS Code: bars in the gutter mark lines changed against the index (green added, blue
  // modified, red triangle deleted); clicking one opens the diff. Conflict blocks get colours and
  // "Accept Current | Accept Incoming | Accept Both" actions above them.
  let conflictCmd = null;
  async function refreshQuickDiff() {
    const t = active;
    if (!t || t.kind !== 'file' || !t.model || !git.root || !isInside(t.path, git.root)) { if (t && t.model) applyEditorDeco(t); return; }
    const it = git.changes.find(c => c.path === t.path), untracked = it && it.untracked;
    const base = untracked ? null : await gitShow(`:${t.path.slice(git.root.length + 1)}`, true);
    if (disposed || !t.model || t.model.isDisposed()) return;
    t.base = base;
    applyEditorDeco(t);
  }
  const decoLater = debounce(t => { if (t.model && !t.model.isDisposed()) applyEditorDeco(t); }, 200);
  function applyEditorDeco(t) {
    if (!monaco || !t.model) return;
    const ds = [];
    const text = t.model.getValue();
    if (typeof t.base === 'string') {
      const opt = (cls, msg) => ({ isWholeLine: true, linesDecorationsClassName: 'qv-qd qv-qd-' + cls, overviewRuler: { color: { add: '#2ea04399', mod: '#0078d499', del: '#f8514999' }[cls], position: 4 }, hoverMessage: msg ? { value: msg } : undefined });
      for (const c of lineChanges(t.base, text)) {
        if (c.m1 === c.m0) { const ln = Math.max(1, c.m0); ds.push({ range: new monaco.Range(ln, 1, ln, 1), options: opt('del') }); }
        else ds.push({ range: new monaco.Range(c.m0 + 1, 1, c.m1, 1), options: opt(c.o1 === c.o0 ? 'add' : 'mod') });
      }
    }
    t.conflicts = conflictBlocks(text);
    for (const b of t.conflicts) {
      const mid = b.base || b.sep;
      ds.push({ range: new monaco.Range(b.start, 1, b.start, 1), options: { isWholeLine: true, className: 'qv-cf-cur-head', afterContentClassName: 'qv-cf-label-cur' } });
      if (mid - 1 > b.start) ds.push({ range: new monaco.Range(b.start + 1, 1, mid - 1, 1), options: { isWholeLine: true, className: 'qv-cf-cur', overviewRuler: { color: '#40c8ae99', position: 7 } } });
      if (b.end - 1 > b.sep) ds.push({ range: new monaco.Range(b.sep + 1, 1, b.end - 1, 1), options: { isWholeLine: true, className: 'qv-cf-inc', overviewRuler: { color: '#40a6ff99', position: 7 } } });
      ds.push({ range: new monaco.Range(b.end, 1, b.end, 1), options: { isWholeLine: true, className: 'qv-cf-inc-head', afterContentClassName: 'qv-cf-label-inc' } });
    }
    t.decos = t.model.deltaDecorations(t.decos || [], ds);
    if (t.hadConflicts !== !!t.conflicts.length) { t.hadConflicts = !!t.conflicts.length; lensChanged.fire(); }
  }
  // One CodeLens provider per window, for this window's models only.
  const lensChanged = { fns: new Set(), fire() { this.fns.forEach(f => f()); }, event(f) { lensChanged.fns.add(f); return { dispose: () => lensChanged.fns.delete(f) }; } };
  function setupEditorGit() {
    conflictCmd = editor.addCommand(0, (_, path, start, choice) => resolveConflict(path, start, choice));
    offs.push(() => lensProvider.dispose());
    const lensProvider = monaco.languages.registerCodeLensProvider('*', {
      onDidChange: f => lensChanged.event(f),
      provideCodeLenses(model) {
        const t = tabs.find(x => x.model === model);
        const lenses = !t || !conflictCmd ? [] : (t.conflicts || []).flatMap(b => [['current', 'Accept Current Change'], ['incoming', 'Accept Incoming Change'], ['both', 'Accept Both Changes']]
          .map(([choice, title]) => ({ range: new monaco.Range(b.start, 1, b.start, 1), command: { id: conflictCmd, title, arguments: [t.path, b.start, choice] } })));
        return { lenses, dispose() {} };
      },
    });
    editor.onMouseDown(e => {
      const el = e.target.element;
      if (!el || !el.classList || !el.classList.contains('qv-qd') || !active || active.kind !== 'file') return;
      const it = git.changes.find(c => c.path === active.path);
      if (it) openDiff(it, false);
    });
  }
  function resolveConflict(path, start, choice) {
    const t = tabs.find(x => x.path === path && x.kind === 'file');
    const b = t && (t.conflicts || []).find(x => x.start === start);
    if (!b) return;
    const m = t.model, lines = (a, z) => a > z ? [] : m.getValueInRange(new monaco.Range(a, 1, z, m.getLineMaxColumn(z))).split(m.getEOL());
    const cur = lines(b.start + 1, (b.base || b.sep) - 1), inc = lines(b.sep + 1, b.end - 1);
    const keep = choice === 'current' ? cur : choice === 'incoming' ? inc : [...cur, ...inc];
    const last = b.end < m.getLineCount();
    const range = last ? new monaco.Range(b.start, 1, b.end + 1, 1) : new monaco.Range(b.start, 1, b.end, m.getLineMaxColumn(b.end));
    const text = keep.length ? keep.join(m.getEOL()) + (last ? m.getEOL() : '') : '';
    m.pushEditOperations([], [{ range, text }], () => null);
  }

  // ---------------------------------------------------------------- diff
  async function gitShow(spec, nullIfMissing = false) {
    const tmp = `/tmp/.qos-show-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const r = await vmExec(vm, `git show ${shq(spec)} > ${tmp} 2>/dev/null`, git.root);
    try { return r.code === 0 ? await vm.readText(tmp) : nullIfMissing ? null : ''; } catch (e) { return nullIfMissing ? null : ''; } finally { vm.remove(tmp).catch(() => {}); }
  }
  async function diffSides(it, staged) {
    if (staged) return [it.st === 'A' || git.unborn ? '' : await gitShow(`HEAD:${it.from || it.rel}`), it.st === 'D' ? '' : await gitShow(`:${it.rel}`)];
    const left = it.untracked ? '' : await gitShow(`:${it.rel}`);
    const right = it.st === 'D' ? '' : await vm.readText(it.path).catch(() => '');
    return [left, right];
  }
  async function openDiff(it, staged) {
    if (!monaco) { openFile(it.path, { preview: false }); return; }
    const [left, right] = await diffSides(it, staged);
    if (disposed) return;
    showDiffTab({ key: `diff:${staged ? 'i' : 'w'}:${it.path}`, path: it.path, label: staged ? 'Index' : 'Working Tree', left, right, item: it, staged });
  }
  function showDiffTab({ key, path, label, left, right, item = null, staged = false }) {
    if (!monaco) return;
    let t = findTab(key);
    if (!t) {
      const lang = langOf(path);
      t = { kind: 'diff', key, path, title: basename(path), label, staged, item, preview: true,
        orig: monaco.editor.createModel(left, lang), mod: monaco.editor.createModel(right, lang) };
      const prev = tabs.find(x => x.preview && !isDirty(x));
      if (prev) { const i = tabs.indexOf(prev); disposeTab(prev); tabs.splice(i, 1, t); }
      else tabs.push(t);
    } else {
      t.item = item;
      if (t.orig.getValue() !== left) t.orig.setValue(left);
      if (t.mod.getValue() !== right) t.mod.setValue(right);
    }
    activate(t);
  }
  function showDiff(t) {
    if (!diffEditor) {
      diffEditor = monaco.editor.createDiffEditor(diffEl, {
        theme: THEME, automaticLayout: true, readOnly: true, originalEditable: false, fontFamily: EDITOR_FONT, fontSize: +opts.fontSize || 13,
        lineHeight: 19, minimap: { enabled: false }, scrollBeyondLastLine: false, renderOverviewRuler: false,
        useInlineViewWhenSpaceIsLimited: true, renderSideBySideInlineBreakpoint: 700, hideUnchangedRegions: { enabled: false },
        scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
      });
    }
    diffEditor.setModel({ original: t.orig, modified: t.mod });
  }
  const refreshOpenDiff = debounce(async () => {
    const t = active;
    if (!t || t.kind !== 'diff' || !t.item || disposed) return;
    const list = t.staged ? git.staged : git.changes;
    const it = list.find(x => x.path === t.path);
    if (!it) return;
    const [l, r] = await diffSides(it, t.staged);
    if (disposed || !t.orig) return;
    if (t.orig.getValue() !== l) t.orig.setValue(l);
    if (t.mod.getValue() !== r) t.mod.setValue(r);
  }, 300);

  // ================================================================ open folder
  async function saveAll() { for (const t of tabs.filter(isDirty)) if (!(await save(t))) return false; return true; }
  async function closeAllTabs() { for (const t of [...tabs]) if (!(await closeTab(t))) return false; return true; }

  /** Switch the window to another folder, as VS Code does when a folder is opened. */
  async function openFolder(path) {
    if (!vm || disposed) return false;
    path = expandHome(path, home);
    const st = await vm.stat(path).catch(() => null);
    if (!st || st.type !== 'dir') { notify(`The folder ${tildify(path, home)} does not exist.`, 'error'); return false; }
    if (path === folder) return true;
    // Editors belong to the old workspace; unsaved changes get the usual save prompt.
    if (!(await closeAllTabs())) return false;
    folderGen++;
    for (const off of tree.watch.values()) off();
    tree.watch.clear(); tree.children.clear(); tree.expanded.clear();
    tree.sel = null; tree.edit = null;
    if (gitWatchOff) { gitWatchOff(); gitWatchOff = null; }
    Object.assign(git, GIT_EMPTY());
    graphOpen.clear();
    scmMsg.value = ''; autoGrow();
    folder = path;
    folderHead.querySelector('.qv-sec-title').textContent = basename(folder).toUpperCase();
    treeEl.hidden = false;
    folderHead.querySelector('.qv-twist').innerHTML = ICONS.chevD;
    updateTitle(); updateBranch(); renderScm(); updateEditorArea();
    // The integrated terminal restarts in the new folder.
    const termShown = !panel.hidden;
    killTerminal();
    if (termShown) togglePanel(true, false);
    await refreshTree();
    refreshGit();
    return true;
  }

  // The simple file dialog VS Code uses on Linux: a path input with the folders of its directory.
  let picker = null;
  function pickFolder() {
    if (!vm || !folder || disposed) return;
    if (picker) { picker.input.focus(); return; }
    const input = h('input.qv-quick-input', { type: 'text', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Folder path' });
    const okBtn = h('button.qv-btn.qv-quick-ok', { type: 'button' }, 'OK');
    const msg = h('div.qv-quick-msg', { hidden: true });
    const list = h('div.qv-quick-list', { role: 'listbox' });
    const box = h('div.qv-quick', { role: 'dialog', 'aria-label': 'Open Folder' },
      h('div.qv-quick-title', { text: 'Open Folder' }), h('div.qv-quick-row', null, input, okBtn), msg, list);
    const prevFocus = document.activeElement;
    let dir = null, entries = [], items = [], sel = -1, seq = 0;
    const split = v => { const i = v.lastIndexOf('/'); return i < 0 ? [null, v] : [expandHome(v.slice(0, i + 1) || '/', home), v.slice(i + 1)]; };
    const say = text => { msg.textContent = text || ''; msg.hidden = !text; };

    async function update() {
      const [d, filter] = split(input.value);
      if (d && d !== dir) {
        const my = ++seq;
        let ls = null;
        try { ls = await vm.ls(d); } catch (e) { /* missing or unreadable */ }
        if (my !== seq || picker !== self) return;
        dir = d;
        entries = ls && ls.filter(e => e.type === 'dir').map(e => e.name)
          .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }));
      }
      render(d ? filter : input.value);
    }
    function render(filter) {
      const f = filter.toLowerCase();
      items = [];
      if (dir && dir !== '/' && '..'.startsWith(f)) items.push({ label: '..', path: dirname(dir) });
      for (const n of entries || []) if (n.toLowerCase().startsWith(f)) items.push({ label: n, path: join(dir, n) });
      if (sel >= items.length) sel = items.length - 1;
      if (sel < 0 && f && items.length) sel = 0;   // typing a name selects the first match
      say(entries ? '' : `The folder ${input.value.replace(/[^/]*$/, '')} does not exist.`);
      list.replaceChildren(...items.map((it, i) => h('div.qv-quick-item' + (i === sel ? '.sel' : ''), { role: 'option', 'data-i': String(i), title: it.path },
        h('span.qa-ic', { html: ICONS.folder }), h('span.qv-quick-label', { text: it.label }))));
      const cur = list.children[sel];
      if (cur) cur.scrollIntoView({ block: 'nearest' });
    }
    function navigate(p) { input.value = p === '/' ? '/' : p + '/'; sel = -1; update(); input.focus(); }
    async function accept() {
      const [d, filter] = split(input.value);
      const target = d ? (filter ? join(d, filter) : d) : expandHome(input.value || '~', home);
      const st = await vm.stat(target).catch(() => null);
      if (picker !== self) return;
      if (!st || st.type !== 'dir') { say(`${input.value} is not a folder.`); return; }
      close(false);
      openFolder(target);
    }
    function close(restoreFocus = true) {
      if (picker !== self) return;
      picker = null;
      box.remove();
      root.removeEventListener('pointerdown', onDown, true);
      if (restoreFocus && prevFocus && prevFocus.focus && root.contains(prevFocus)) prevFocus.focus({ preventScroll: true });
    }
    const onDown = e => { if (!box.contains(e.target)) close(); };
    input.addEventListener('input', () => { sel = -1; update(); });
    input.addEventListener('keydown', e => {
      let handled = true;
      if (e.key === 'ArrowDown') { sel = items.length ? (sel + 1) % items.length : -1; render(split(input.value)[1]); }
      else if (e.key === 'ArrowUp') { sel = items.length ? (sel <= 0 ? items.length - 1 : sel - 1) : -1; render(split(input.value)[1]); }
      else if (e.key === 'Enter') { if (sel >= 0 && items[sel]) navigate(items[sel].path); else accept(); }
      else if (e.key === 'Tab') { const it = items[sel >= 0 ? sel : 0]; if (it && (sel >= 0 || items.length === 1)) navigate(it.path); }
      else if (e.key === 'Escape') close();
      else handled = false;
      if (handled) { e.preventDefault(); e.stopPropagation(); }
    });
    list.addEventListener('click', e => { const it = items[+(e.target.closest('.qv-quick-item') || {}).dataset?.i]; if (it) navigate(it.path); });
    okBtn.addEventListener('click', () => accept());
    const self = picker = { input, close };
    root.append(box);
    root.addEventListener('pointerdown', onDown, true);
    input.value = folder === '/' ? '/' : folder + '/';
    update();
    input.focus();
  }

  // ================================================================ integrated terminal
  let term = null, termP = null;
  function newTerminal() { killTerminal(); togglePanel(true); }
  function killTerminal() { if (term) { term.dispose(); term = null; termP = null; } }
  async function ensureTerminal(cwd) {
    if (term) return term;
    if (!termP) termP = createTerminal(termBody, {
      cwd: cwd || folder || '~', fontSize: 12, xtermTheme: { background: '#181818' },
      onExit: () => {},
    }, os).then(t => { term = t; return t; }).catch(e => { termP = null; notify('Could not start the terminal: ' + errMsg(e), 'error'); throw e; });
    return termP;
  }
  async function togglePanel(force, focus = true) {
    const show = force === undefined ? panel.hidden : force;
    panel.hidden = !show;
    updateLayout();
    if (show) {
      if (!panelH) { panelH = Math.max(110, Math.round(main.clientHeight * 0.38)); panel.style.height = panelH + 'px'; }
      const t = await ensureTerminal().catch(() => null);
      if (t) { t.fit(); if (focus) t.focus(); }
    } else if (focus && editor && active && active.kind === 'file') editor.focus();
  }
  async function openTerminalAt(dir) {
    const fresh = !term && !termP;
    if (fresh) { await ensureTerminal(dir).catch(() => null); }
    await togglePanel(true);
    if (!fresh && term) term.run(`cd ${shq(dir)}`);
  }

  // ---------------------------------------------------------------- instance
  return {
    ready,
    get folder() { return folder; },
    openFile: (path, o) => ready.then(() => openFile(path, { preview: false, ...o })),
    save: () => save(active),
    focus() { if (editor && active && active.kind === 'file') editor.focus(); else treeEl.focus(); },
    toggleTerminal: f => togglePanel(f),
    openFolder: path => ready.then(() => openFolder(path)),
    pickFolder: () => ready.then(() => pickFolder()),
    dispose() {
      disposed = true;
      if (picker) picker.close(false);
      layout.remove();
      menubar.remove();
      if (titleBar) titleBar.classList.remove('qv-has-menubar', 'qv-compact-menubar');
      offs.forEach(f => f());
      if (gitWatchOff) gitWatchOff();
      for (const off of tree.watch.values()) off();
      for (const t of tabs) disposeTab(t);
      tabs.length = 0;
      try { editor && editor.dispose(); } catch (e) { /* ignore */ }
      try { diffEditor && diffEditor.dispose(); } catch (e) { /* ignore */ }
      killTerminal();
      if (wm) wm.dispose();
    },
  };
}
