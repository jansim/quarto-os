// Quarto OS — Finder-ish "Open" panel for choosing a folder on the shared Linux VM.
// A sheet inside an app's root: sidebar, back/forward, path pop-up, a list of the folder's
// contents (files dimmed, as in an open panel that only chooses folders), New Folder,
// Cancel / Open. ⇧⌘G (or typing "/" or "~") goes to a typed path.

import {
  h, ICONS, FOLDER, docIcon, join, dirname, basename, expandHome, tildify, fmtDate,
  uniqueName, errMsg, showMenu, isMac,
} from './common.js';

const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });

/**
 * Show the panel inside `root` (an app's .qa-root). Resolves with the chosen folder's
 * absolute path, or null when cancelled. The returned promise has a `close()` to cancel it.
 * opts: { home, start, title, prompt, dark }
 */
export function pickFolder(root, vm, opts = {}) {
  const home = opts.home || '/home/user';
  const dark = !!opts.dark;
  let cwd = null, entries = [], hist = [], hi = -1, sel = null, showHidden = false, favs = [], seq = 0;
  let finished = false, resolveP;
  const prevFocus = document.activeElement;

  // ---------------------------------------------------------------- DOM
  const tb = (icon, title, onclick) => h('button.qfp-tb-btn', { type: 'button', title, 'aria-label': title, onclick, html: ICONS[icon] });
  const bBack = tb('back', 'Back', () => goHist(-1));
  const bFwd = tb('fwd', 'Forward', () => goHist(1));
  const pathBtn = h('button.qfp-path', { type: 'button', title: 'Enclosing folders', onclick: () => pathMenu() });
  const bHidden = tb('eye', 'Show hidden files', () => { showHidden = !showHidden; render(); list.focus({ preventScroll: true }); });
  const toolbar = h('div.qfp-toolbar', null, h('div.qfp-nav', null, bBack, bFwd), pathBtn, h('div.qfp-spacer'), bHidden);
  const sidebar = h('div.qfp-sidebar');
  const list = h('div.qfp-list', { tabindex: '0', role: 'listbox', 'aria-label': 'Folder contents' });
  const gotoInput = h('input.qfp-goto-input', { type: 'text', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Go to the folder' });
  const gotoMsg = h('div.qfp-goto-msg', { hidden: true });
  const gotoBox = h('div.qfp-goto', { hidden: true },
    h('div.qfp-goto-title', { text: 'Go to the folder:' }), gotoInput, gotoMsg,
    h('div.qfp-goto-btns', null,
      h('button.qfp-btn', { type: 'button', onclick: () => hideGoto() }, 'Cancel'),
      h('button.qfp-btn.primary', { type: 'button', onclick: () => submitGoto() }, 'Go')));
  const bNew = h('button.qfp-btn', { type: 'button', onclick: () => newFolder() }, 'New Folder');
  const bCancel = h('button.qfp-btn', { type: 'button', onclick: () => finish(null) }, 'Cancel');
  const bOpen = h('button.qfp-btn.primary', { type: 'button', onclick: () => accept() }, opts.prompt || 'Open');
  const footer = h('div.qfp-footer', null, bNew, h('div.qfp-spacer'), bCancel, bOpen);
  const sheet = h('div.qfp-sheet' + (dark ? '.qfp-dark' : ''), { role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.title || 'Open Folder', tabindex: '-1' },
    h('div.qfp-title', { text: opts.title || 'Open Folder' }),
    toolbar, h('div.qfp-body', null, sidebar, list), footer, gotoBox);
  const scrim = h('div.qfp-scrim', null, sheet);

  // ---------------------------------------------------------------- sidebar
  function sideItem(icon, label, path) {
    return h('div.qfp-side-item', { 'data-path': path, title: tildify(path, home), onclick: () => go(path) },
      h('span.qfp-side-ic', { html: ICONS[icon] }), h('span.qfp-side-label', { text: label }));
  }
  function renderSidebar() {
    sidebar.replaceChildren(
      h('div.qfp-side-head', { text: 'Favorites' }),
      sideItem('home', basename(home), home),
      ...favs.map(n => sideItem('folder', n, join(home, n))),
      h('div.qfp-side-head', { text: 'Locations' }),
      sideItem('computer', 'quarto-os', '/'),
      sideItem('folder', 'tmp', '/tmp'));
    for (const it of sidebar.querySelectorAll('.qfp-side-item')) it.classList.toggle('active', it.dataset.path === cwd);
  }

  // ---------------------------------------------------------------- navigation
  async function go(path, push = true) {
    path = expandHome(path, home);
    const my = ++seq;
    let ls;
    try { ls = await vm.ls(path); } catch (e) { return false; }
    // Symlinks to folders can be chosen too: find out where they point.
    await Promise.all(ls.filter(e => e.type === 'link').map(async e => {
      if (e.linkType !== undefined) { e.target = e.linkType; return; }
      const st = await vm.stat(join(path, e.name)).catch(() => null);
      e.target = st ? st.type : null;
    }));
    if (my !== seq || finished) return false;
    // Coming back up selects the folder we came from, as Finder does.
    const from = cwd;
    cwd = path; entries = ls;
    sel = from && dirname(from) === path ? basename(from) : null;
    if (push) { hist = hist.slice(0, hi + 1); hist.push(path); hi = hist.length - 1; }
    render();
    scrollToSel();
    if (!sheet.contains(document.activeElement) || document.activeElement === sheet) list.focus({ preventScroll: true });
    return true;
  }
  function goHist(d) { const i = hi + d; if (i < 0 || i >= hist.length) return; hi = i; go(hist[i], false); }

  const isDirEntry = e => e.type === 'dir' || (e.type === 'link' && e.target === 'dir');
  const visible = () => entries.filter(e => showHidden || !e.name.startsWith('.'))
    .sort((a, b) => (isDirEntry(b) - isDirEntry(a)) || byName(a, b));

  function render() {
    if (!cwd) return;
    const items = visible();
    if (sel && !items.some(e => e.name === sel && isDirEntry(e))) sel = null;
    bBack.disabled = hi <= 0;
    bFwd.disabled = hi >= hist.length - 1;
    bHidden.classList.toggle('on', showHidden);
    bHidden.innerHTML = showHidden ? ICONS.eye : ICONS.eyeOff;
    bHidden.title = showHidden ? 'Hide hidden files' : 'Show hidden files';
    pathBtn.replaceChildren(
      h('span.qfp-path-ic', { html: cwd === '/' ? ICONS.computer : cwd === home ? ICONS.home : FOLDER }),
      h('span.qfp-path-label', { text: cwd === '/' ? 'quarto-os' : basename(cwd) }),
      h('span.qfp-path-chev', { html: ICONS.chevD }));
    renderSidebar();
    const rows = items.map((e, i) => {
      const dir = isDirEntry(e);
      return h('div.qfp-row' + (i % 2 ? '.odd' : '') + (dir ? '' : '.disabled') + (e.name === sel ? '.sel' : ''),
        { 'data-name': e.name, role: 'option', 'aria-selected': String(e.name === sel), 'aria-disabled': String(!dir) },
        h('span.qfp-ic', { html: dir ? FOLDER : docIcon(e.name, false) }),
        h('span.qfp-name', { text: e.name }),
        h('span.qfp-date', { text: fmtDate(e.mtime) }));
    });
    const head = h('div.qfp-head', null, h('span.qfp-hc-name', { text: 'Name' }), h('span.qfp-hc-date', { text: 'Date Modified' }));
    list.replaceChildren(head, ...rows, rows.length ? h('div.qfp-filler', { 'data-odd': items.length % 2 ? '1' : '0' })
      : h('div.qfp-empty', { text: entries.length ? 'Only hidden items' : 'Folder is empty' }));
    bOpen.title = `Open ${tildify(target(), home)}`;
  }
  function scrollToSel() {
    const el = sel && list.querySelector(`.qfp-row[data-name="${CSS.escape(sel)}"]`);
    if (el) el.scrollIntoView({ block: 'nearest' });
  }
  // Selection changes only touch classes, so a double-click lands on the same row element.
  function select(name) {
    sel = name;
    for (const r of list.querySelectorAll('.qfp-row:not(.qfp-new)')) {
      const on = r.dataset.name === name;
      r.classList.toggle('sel', on);
      r.setAttribute('aria-selected', String(on));
    }
    bOpen.title = `Open ${tildify(target(), home)}`;
    scrollToSel();
  }

  function pathMenu() {
    const r = pathBtn.getBoundingClientRect();
    const items = [];
    for (let p = cwd; ; p = dirname(p)) {
      const q = p;
      items.push({ label: p === '/' ? 'quarto-os' : basename(p), action: () => go(q) });
      if (p === '/') break;
    }
    showMenu(r.left, r.bottom + 4, items, { dark });
  }

  // ---------------------------------------------------------------- actions
  const target = () => (sel ? join(cwd, sel) : cwd);
  function accept() { if (cwd) finish(target()); }
  function finish(v) {
    if (finished) return;
    finished = true;
    seq++;
    scrim.remove();
    if (prevFocus && prevFocus.focus && root.contains(prevFocus)) prevFocus.focus({ preventScroll: true });
    resolveP(v);
  }

  async function newFolder() {
    if (!cwd) return;
    const name = uniqueName(entries.map(e => e.name), 'untitled folder');
    const row = h('div.qfp-row.sel.qfp-new', null, h('span.qfp-ic', { html: FOLDER }));
    const input = h('input.qfp-rename', { type: 'text', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Name of the new folder' });
    input.value = name;
    row.append(input);
    list.querySelector('.qfp-head').after(row);
    for (const r of list.querySelectorAll('.qfp-row.sel:not(.qfp-new)')) r.classList.remove('sel');
    input.focus(); input.select();
    let done = false;
    const end = async commit => {
      if (done) return;
      done = true;
      const to = input.value.trim();
      if (!commit || !to) { render(); list.focus({ preventScroll: true }); return; }
      let err = null;
      if (to.includes('/') || to === '.' || to === '..') err = `The name “${to}” can’t be used.`;
      else if (entries.some(e => e.name === to)) err = `The name “${to}” is already taken.`;
      else { try { await vm.mkdir(join(cwd, to)); } catch (e) { err = `Couldn’t create “${to}”: ${errMsg(e)}`; } }
      if (finished) return;
      if (err) { flash(err); render(); list.focus({ preventScroll: true }); return; }
      try { entries = await vm.ls(cwd); } catch (e) { /* keep the old listing */ }
      sel = to;
      render();
      scrollToSel();
      list.focus({ preventScroll: true });
    };
    input.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); end(true); }
      else if (e.key === 'Escape') { e.preventDefault(); end(false); }
    });
    input.addEventListener('blur', () => end(true));
  }
  let flashT = 0;
  function flash(text) {
    let el = sheet.querySelector('.qfp-flash');
    if (!el) { el = h('div.qfp-flash', { role: 'alert' }); footer.before(el); }
    el.textContent = text;
    clearTimeout(flashT);
    flashT = setTimeout(() => el.remove(), 3500);
  }

  // ---------------------------------------------------------------- go to folder (⇧⌘G)
  function showGoto(initial) {
    gotoBox.hidden = false;
    gotoMsg.hidden = true;
    gotoInput.value = initial != null ? initial : tildify(cwd, home);
    gotoInput.focus();
    const n = gotoInput.value.length;
    gotoInput.setSelectionRange(initial != null ? n : 0, n);
  }
  function hideGoto() { gotoBox.hidden = true; list.focus({ preventScroll: true }); }
  async function submitGoto() {
    const v = gotoInput.value.trim();
    if (!v) return;
    const p = expandHome(v.startsWith('/') || v.startsWith('~') ? v : join(cwd, v), home).replace(/(.)\/+$/, '$1');
    const st = await vm.stat(p).catch(() => null);
    if (finished) return;
    if (!st || st.type !== 'dir') { gotoMsg.textContent = `The folder ${v} can’t be found.`; gotoMsg.hidden = false; return; }
    gotoBox.hidden = true;
    await go(p);
    list.focus({ preventScroll: true });
  }
  gotoInput.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); submitGoto(); }
    else if (e.key === 'Escape') { e.preventDefault(); hideGoto(); }
  });
  gotoInput.addEventListener('input', () => { gotoMsg.hidden = true; });

  // ---------------------------------------------------------------- input
  list.addEventListener('click', e => {
    const row = e.target.closest('.qfp-row');
    if (!row || row.classList.contains('qfp-new')) { if (e.target === list || e.target.closest('.qfp-filler')) select(null); return; }
    if (!row.classList.contains('disabled')) select(row.dataset.name);
  });
  list.addEventListener('dblclick', e => {
    const row = e.target.closest('.qfp-row');
    if (row && !row.classList.contains('disabled') && !row.classList.contains('qfp-new')) go(join(cwd, row.dataset.name));
  });
  let typed = '', typedT = 0;
  sheet.addEventListener('keydown', e => {
    if (e.target === gotoInput || e.target.classList.contains('qfp-rename')) return;
    const mod = isMac ? e.metaKey : e.ctrlKey;
    const dirs = visible().filter(isDirEntry);
    const i = dirs.findIndex(d => d.name === sel);
    let handled = true;
    if (e.key === 'Escape') finish(null);
    else if (mod && e.shiftKey && (e.key === 'g' || e.key === 'G')) showGoto();
    else if (mod && e.shiftKey && (e.key === '.' || e.key === '>')) { showHidden = !showHidden; render(); }
    else if (mod && e.shiftKey && (e.key === 'n' || e.key === 'N')) newFolder();
    else if (mod && e.key === 'ArrowUp') { if (cwd !== '/') go(dirname(cwd)); }
    else if (mod && e.key === 'ArrowDown') { if (sel) go(join(cwd, sel)); }
    else if (mod && e.key === '[') goHist(-1);
    else if (mod && e.key === ']') goHist(1);
    else if (e.key === 'ArrowDown') { if (dirs.length) select(dirs[Math.min(dirs.length - 1, i + 1)].name); }
    else if (e.key === 'ArrowUp') { if (dirs.length) select(dirs[Math.max(0, i < 0 ? 0 : i - 1)].name); }
    else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) accept();
    else if (!mod && !e.altKey && (e.key === '/' || e.key === '~')) showGoto(e.key === '~' ? '~/' : '/');
    else if (!mod && !e.altKey && e.key.length === 1 && e.key !== ' ' && e.target === list) {
      // type-to-select, as in Finder
      clearTimeout(typedT);
      typed += e.key.toLowerCase();
      typedT = setTimeout(() => { typed = ''; }, 900);
      const hit = dirs.find(d => d.name.toLowerCase().startsWith(typed));
      if (hit) select(hit.name);
    } else handled = false;
    if (handled) e.preventDefault();
    e.stopPropagation();   // keep keys away from the editor and the page (reveal.js)
  });
  // Clicks outside the sheet do nothing but draw attention to it, as with a modal sheet.
  scrim.addEventListener('pointerdown', e => {
    if (e.target !== scrim) return;
    e.preventDefault();
    sheet.classList.remove('shake'); void sheet.offsetWidth; sheet.classList.add('shake');
  });

  // ---------------------------------------------------------------- start
  const p = new Promise(r => { resolveP = r; });
  p.close = () => finish(null);
  root.append(scrim);
  list.focus({ preventScroll: true });
  renderSidebar();
  vm.ls(home).then(ls => {
    favs = ls.filter(e => e.type === 'dir' && !e.name.startsWith('.')).map(e => e.name)
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })).slice(0, 8);
    if (!finished) renderSidebar();
  }).catch(() => {});
  (async () => {
    const start = expandHome(opts.start || home, home);
    if (!(await go(start)) && !finished && start !== home) await go(home);
  })();
  return p;
}
