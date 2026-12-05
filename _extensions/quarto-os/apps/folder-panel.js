// Quarto OS — a macOS-style "Open" panel for choosing a folder (NSOpenPanel with
// canChooseDirectories): a sheet with a sidebar of places, back/forward, a path pop-up,
// a column browser, "New Folder", Cancel and Open. Folders are chosen; files show greyed out.
//
//   const panel = openFolderPanel(hostEl, { vm, home, start, title, prompt, dark });
//   panel.result  → Promise<string | null>   (null when cancelled)
//   panel.focus(), panel.close()

import { h, ICONS, isMac, join, dirname, basename, isInside, expandHome, tildify, showMenu, errMsg } from './common.js';

const MOD = isMac ? '⌘' : 'Ctrl+';
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
const FILE_IC = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.1" aria-hidden="true"><path d="M4 1.8h5.2L12.5 5v9.2H4z"/><path d="M9 1.8V5.2h3.4"/></svg>';
const DIR_IC = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M1.5 4.2c0-.6.5-1 1-1h3.4l1.4 1.4h6.2c.6 0 1 .5 1 1v6.9c0 .6-.4 1-1 1H2.5c-.5 0-1-.4-1-1z" fill="#5aa9f0"/><path d="M1.5 6.2c0-.6.5-1 1-1h11c.6 0 1 .4 1 1v5.7c0 .6-.4 1-1 1h-11c-.5 0-1-.4-1-1z" fill="#7cc0ff"/></svg>';

export function openFolderPanel(host, { vm, home = '/home/user', start, title = 'Open', prompt = 'Open', dark = true } = {}) {
  let resolve;
  const result = new Promise(r => { resolve = r; });
  const prevFocus = document.activeElement;
  const cache = new Map();          // dir → sorted entries (null: unreadable)
  let showHidden = false;
  let base = home, chain = [home];  // columns: chain[i] is listed in column i; chain[i+1] is selected there
  let hist = [], hi = -1, closed = false, seq = 0;

  // ---------------------------------------------------------------- DOM
  const btn = (cls, label, attrs) => h('button.qfp-btn' + (cls ? '.' + cls : ''), { type: 'button', ...attrs }, label);
  const backBtn = h('button.qfp-tb.qfp-back', { type: 'button', title: 'Back', html: ICONS.back, 'aria-label': 'Back' });
  const fwdBtn = h('button.qfp-tb.qfp-fwd', { type: 'button', title: 'Forward', html: ICONS.fwd, 'aria-label': 'Forward' });
  const popLabel = h('span.qfp-pop-label');
  const popBtn = h('button.qfp-pop', { type: 'button', title: 'Location' }, h('span.qfp-ic', { html: DIR_IC }), popLabel,
    h('span.qfp-pop-arrows', { html: '<svg viewBox="0 0 10 14" width="8" height="12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="m2 5 3-3 3 3M2 9l3 3 3-3"/></svg>' }));
  const gotoInput = h('input.qfp-goto-input', { type: 'text', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Go to the folder' });
  const gotoMsg = h('div.qfp-goto-msg', { hidden: true });
  const gotoBox = h('div.qfp-goto', { hidden: true },
    h('label.qfp-goto-label', { text: 'Go to the folder:' }), gotoInput, gotoMsg);
  const toolbar = h('div.qfp-toolbar', null, backBtn, fwdBtn, popBtn);
  const side = h('div.qfp-side', { role: 'navigation' });
  const cols = h('div.qfp-cols', { tabindex: '0', role: 'tree', 'aria-label': 'Folders' });
  const newBtn = btn('qfp-new', 'New Folder');
  const cancelBtn = btn('qfp-cancel', 'Cancel');
  const okBtn = btn('qfp-ok.primary', prompt);
  const sheet = h('div.qfp-sheet', { role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div.qfp-title', { text: title }),
    h('div.qfp-body', null, side, h('div.qfp-right', null, toolbar, gotoBox, cols)),
    h('div.qfp-foot', null, newBtn, h('span.qfp-flex'), cancelBtn, okBtn));
  const overlay = h('div.qfp-overlay' + (dark ? '.qfp-dark' : ''), null, sheet);

  // ---------------------------------------------------------------- data
  async function list(dir, force) {
    if (!force && cache.has(dir)) return cache.get(dir);
    let ls = null;
    try { ls = (await vm.ls(dir)).slice().sort(byName); } catch (e) { /* missing or unreadable */ }
    cache.set(dir, ls);
    return ls;
  }
  const visible = ls => (ls || []).filter(e => showHidden || !e.name.startsWith('.'));
  const isDirEntry = e => e.type === 'dir' || (e.type === 'link' && e.target === 'dir');
  const target = () => chain[chain.length - 1];

  function chainFor(dir) {
    const b = isInside(dir, base) ? base : (isInside(dir, home) ? home : '/');
    const c = [b];
    if (dir !== b) { const rest = dir.slice(b === '/' ? 1 : b.length + 1).split('/'); for (const s of rest) c.push(join(c[c.length - 1], s)); }
    return [b, c];
  }

  /** Show `dir` (as the deepest column). record: add it to the back/forward history. */
  async function go(dir, { record = true, newBase } = {}) {
    const my = ++seq;
    if (newBase) base = newBase;
    const [b, c] = chainFor(dir);
    await Promise.all(c.map(d => list(d)));
    if (my !== seq || closed) return;
    base = b; chain = c;
    if (record && hist[hi] !== dir) { hist = hist.slice(0, hi + 1); hist.push(dir); hi = hist.length - 1; }
    render();
  }

  // ---------------------------------------------------------------- render
  function render() {
    const t = target();
    popLabel.textContent = t === '/' ? '/' : basename(t);
    popBtn.title = tildify(t, home);
    backBtn.disabled = hi <= 0;
    fwdBtn.disabled = hi >= hist.length - 1;
    okBtn.disabled = cache.get(t) == null;
    markSide();
    const prev = cols.scrollLeft;
    cols.replaceChildren(...chain.map((dir, i) => {
      const ls = cache.get(dir);
      const selName = chain[i + 1] ? basename(chain[i + 1]) : null;
      const col = h('div.qfp-col', { 'data-dir': dir, role: 'group' });
      if (ls == null) col.append(h('div.qfp-col-msg', { text: 'This folder can’t be opened.' }));
      for (const e of visible(ls)) {
        const d = isDirEntry(e);
        col.append(h('div.qfp-item' + (d ? '' : '.file') + (e.name === selName ? '.sel' : '') + (e.name.startsWith('.') ? '.hidden' : ''),
          { role: 'treeitem', 'data-name': e.name, 'data-col': String(i), 'aria-disabled': d ? null : 'true', 'aria-selected': e.name === selName ? 'true' : null },
          h('span.qfp-ic', { html: d ? DIR_IC : FILE_IC }), h('span.qfp-name', { text: e.name }),
          d ? h('span.qfp-chev', { html: ICONS.chevR }) : null));
      }
      return col;
    }));
    cols.scrollLeft = prev;
    const last = cols.lastElementChild;
    if (last) last.scrollIntoView({ block: 'nearest', inline: 'end' });
    const sel = cols.querySelector('.qfp-col:nth-last-child(2) .qfp-item.sel');
    if (sel) sel.scrollIntoView({ block: 'nearest' });
  }

  // ---------------------------------------------------------------- sidebar
  async function buildSidebar() {
    const places = [['Home', home, ICONS.home], ['Desktop', home + '/Desktop', ICONS.folder], ['Documents', home + '/Documents', ICONS.folder], ['Downloads', home + '/Downloads', ICONS.folder]];
    const ok = await Promise.all(places.map(([, p], i) => i === 0 ? true : vm.stat(p).then(s => s && s.type === 'dir', () => false)));
    const item = (label, path, icon) => h('div.qfp-side-item', { 'data-path': path, role: 'link', tabindex: '-1', title: tildify(path, home) },
      h('span.qfp-side-ic', { html: icon }), h('span.qfp-side-label', { text: label }));
    side.replaceChildren(
      h('div.qfp-side-head', { text: 'Favorites' }), ...places.filter((_, i) => ok[i]).map(p => item(...p)),
      h('div.qfp-side-head', { text: 'Locations' }), item('Computer', '/', ICONS.computer));
    markSide();
  }
  function markSide() { for (const it of side.querySelectorAll('.qfp-side-item')) it.classList.toggle('on', it.dataset.path === base); }
  side.addEventListener('click', e => {
    const it = e.target.closest('.qfp-side-item');
    if (it) { const p = it.dataset.path; go(p, { newBase: p }); cols.focus({ preventScroll: true }); }
  });

  // ---------------------------------------------------------------- columns
  function select(col, name) {
    const dir = chain[col];
    const e = visible(cache.get(dir)).find(x => x.name === name);
    if (!e || !isDirEntry(e)) return;
    go(join(dir, name));
  }
  cols.addEventListener('click', e => {
    const it = e.target.closest('.qfp-item');
    if (it && !it.classList.contains('file')) select(+it.dataset.col, it.dataset.name);
  });
  cols.addEventListener('dblclick', e => {
    const it = e.target.closest('.qfp-item');
    if (it && !it.classList.contains('file')) { select(+it.dataset.col, it.dataset.name); }
  });

  // Column of the keyboard "cursor": the one holding the selected folder, else the first.
  const curCol = () => Math.max(0, chain.length - 2);
  function move(delta) {
    const c = chain.length > 1 ? curCol() : 0;
    const dirs = visible(cache.get(chain[c])).filter(isDirEntry);
    if (!dirs.length) return;
    const cur = chain.length > 1 ? dirs.findIndex(e => e.name === basename(chain[c + 1])) : -1;
    const n = cur < 0 ? (delta > 0 ? 0 : dirs.length - 1) : Math.max(0, Math.min(dirs.length - 1, cur + delta));
    select(c, dirs[n].name);
  }
  function enter() {
    const dirs = visible(cache.get(target())).filter(isDirEntry);
    if (dirs.length) select(chain.length - 1, dirs[0].name);
  }
  function leave() { if (chain.length > 1) go(dirname(target())); }
  let typed = '', typedAt = 0;
  function typeSelect(ch) {
    const now = Date.now();
    typed = (now - typedAt > 900 ? '' : typed) + ch.toLowerCase();
    typedAt = now;
    const c = chain.length > 1 ? curCol() : 0;
    const hit = visible(cache.get(chain[c])).filter(isDirEntry).find(e => e.name.toLowerCase().startsWith(typed));
    if (hit) select(c, hit.name);
  }

  // ---------------------------------------------------------------- go to folder (⇧⌘G, or typing / or ~)
  function showGoto(text) {
    gotoBox.hidden = false;
    gotoMsg.hidden = true;
    gotoInput.value = text != null ? text : tildify(target(), home);
    gotoInput.focus();
    if (text == null) gotoInput.select();
  }
  function hideGoto() { gotoBox.hidden = true; cols.focus({ preventScroll: true }); }
  async function acceptGoto() {
    const p = expandHome(gotoInput.value.trim() || '~', home);
    const st = await vm.stat(p).catch(() => null);
    if (closed) return;
    if (!st || st.type !== 'dir') { gotoMsg.textContent = 'The folder can’t be found.'; gotoMsg.hidden = false; return; }
    hideGoto();
    go(p);
  }
  gotoInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); acceptGoto(); }
    else if (e.key === 'Escape') { e.preventDefault(); hideGoto(); }
    else return;
    e.stopPropagation();
  });
  gotoInput.addEventListener('input', () => { gotoMsg.hidden = true; });

  // ---------------------------------------------------------------- toolbar
  backBtn.addEventListener('click', () => { if (hi > 0) go(hist[--hi], { record: false }); });
  fwdBtn.addEventListener('click', () => { if (hi < hist.length - 1) go(hist[++hi], { record: false }); });
  popBtn.addEventListener('click', () => {
    const r = popBtn.getBoundingClientRect();
    const items = [];
    for (let d = target(); ; d = dirname(d)) {
      const p = d;
      items.push({ label: p === '/' ? 'Computer' : basename(p), action: () => go(p, { newBase: isInside(p, base) ? base : p }) });
      if (d === '/') break;
    }
    showMenu(r.left, r.bottom + 2, items, { dark });
  });

  // ---------------------------------------------------------------- new folder
  async function newFolder() {
    const dir = target();
    const names = new Set((cache.get(dir) || []).map(e => e.name));
    let name = 'untitled folder';
    for (let i = 2; names.has(name); i++) name = `untitled folder ${i}`;
    const input = h('input.qfp-goto-input', { type: 'text', spellcheck: 'false', value: name, 'aria-label': 'Name of new folder' });
    const msg = h('div.qfp-goto-msg', { hidden: true });
    const create = btn('primary', 'Create'), cancel = btn('', 'Cancel');
    const box = h('div.qfp-mini', { role: 'dialog', 'aria-label': 'New Folder' },
      h('div.qfp-mini-title', { text: 'New Folder' }), h('label.qfp-goto-label', { text: 'Name of new folder inside “' + (dir === '/' ? '/' : basename(dir)) + '”:' }),
      input, msg, h('div.qfp-mini-btns', null, cancel, create));
    const ov = h('div.qfp-mini-ov', null, box);
    sheet.append(ov);
    input.focus(); input.select();
    const done = () => { ov.remove(); cols.focus({ preventScroll: true }); };
    const ok = async () => {
      const n = input.value.trim();
      if (!n || n.includes('/') || n === '.' || n === '..') { msg.textContent = 'This name can’t be used.'; msg.hidden = false; return; }
      if (names.has(n)) { msg.textContent = `The name “${n}” is already taken.`; msg.hidden = false; return; }
      try { await vm.mkdir(join(dir, n)); } catch (e) { msg.textContent = errMsg(e); msg.hidden = false; return; }
      done();
      await list(dir, true);
      go(join(dir, n));
    };
    create.addEventListener('click', ok);
    cancel.addEventListener('click', done);
    box.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); ok(); }
      else if (e.key === 'Escape') { e.preventDefault(); done(); }
      e.stopPropagation();
    });
  }
  newBtn.addEventListener('click', () => newFolder());

  // ---------------------------------------------------------------- keys & buttons
  function choose() { if (!okBtn.disabled) finish(target()); }
  okBtn.addEventListener('click', choose);
  cancelBtn.addEventListener('click', () => finish(null));
  sheet.addEventListener('keydown', e => {
    if (e.defaultPrevented) return;
    const mod = isMac ? e.metaKey : e.ctrlKey;
    const inGoto = gotoBox.contains(e.target);
    let handled = true;
    if (e.key === 'Escape') finish(null);
    else if (mod && e.shiftKey && (e.key === 'g' || e.key === 'G')) showGoto();
    else if (mod && e.shiftKey && (e.key === '.' || e.key === '>')) { showHidden = !showHidden; render(); }
    else if (mod && e.shiftKey && (e.key === 'n' || e.key === 'N')) newFolder();
    else if (mod && e.key === '[') backBtn.click();
    else if (mod && e.key === ']') fwdBtn.click();
    else if (inGoto || e.target instanceof HTMLButtonElement && (e.key === 'Enter' || e.key === ' ')) handled = false;
    else if (e.key === 'Enter') choose();
    else if (e.key === 'ArrowDown') move(1);
    else if (e.key === 'ArrowUp') move(-1);
    else if (e.key === 'ArrowRight') enter();
    else if (e.key === 'ArrowLeft') leave();
    else if (!mod && !e.altKey && (e.key === '/' || e.key === '~')) showGoto(e.key === '~' ? '~/' : '/');
    else if (!mod && !e.altKey && e.key.length === 1 && e.key !== ' ') typeSelect(e.key);
    else handled = false;
    if (handled) { e.preventDefault(); }
    e.stopPropagation();
  });
  overlay.addEventListener('pointerdown', e => {
    if (e.target !== overlay) return;
    e.preventDefault();
    sheet.classList.remove('shake'); void sheet.offsetWidth; sheet.classList.add('shake');
  });

  function finish(v) {
    if (closed) return;
    closed = true;
    overlay.remove();
    if (prevFocus && prevFocus.focus && host.contains(prevFocus)) prevFocus.focus({ preventScroll: true });
    resolve(v);
  }

  // ---------------------------------------------------------------- open
  host.append(overlay);
  const sizeUp = () => overlay.classList.toggle('qfp-narrow', overlay.clientWidth < 520);
  sizeUp();
  const ro = new ResizeObserver(sizeUp); ro.observe(overlay);
  result.then(() => ro.disconnect());
  popLabel.textContent = '…';
  cols.focus({ preventScroll: true });
  buildSidebar();
  go(expandHome(start || home, home));

  return { result, focus: () => cols.focus({ preventScroll: true }), close: () => finish(null) };
}
