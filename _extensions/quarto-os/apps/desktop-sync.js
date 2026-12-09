// Quarto OS — a desktop that mirrors a folder of the VM (`.os-desktop folder="~/Desktop"`).
//
// The page's shortcuts work before the VM exists. Once something boots the VM, this
// module writes them into the folder and from then on keeps both sides in step:
//   page → VM   a link or app shortcut becomes NAME.desktop (a freedesktop entry, with
//               the exact options in X-QuartoOS), a `file` or `path` shortcut a symlink
//               NAME → its target, an `.os-folder` a directory of the same.
//               Deleting an icon (context menu or Delete) deletes its file.
//   VM → page   files, folders, symlinks, .desktop and .url files that appear in the
//               folder become icons; ones that go away lose theirs; an edited .desktop
//               file updates its icon.

import { shq, join, dirname, expandHome, showMenu, loadAppCSS } from './common.js';

const ENTRY = /\.(desktop|url)$/i;
const EXEC = { terminal: 'bash', r: 'R', python: 'python3', vscode: 'code', explorer: 'files', browser: 'xdg-open', plot: 'true', content: 'true' };
const fname = s => String(s).replace(/[/\0\n\r]/g, '-').trim() || 'Untitled';
const oneLine = s => String(s).replace(/[\r\n]+/g, ' ');
const hash = s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); return (h >>> 0).toString(16); };

/** A .desktop (or Windows .url) file → {label, opts} for a shortcut, or null. */
export function parseEntry(text) {
  const kv = {};
  let sec = '';
  for (const raw of String(text).split(/\r?\n/)) {
    const l = raw.trim();
    if (!l || l[0] === '#') continue;
    const m = /^\[(.+)\]$/.exec(l);
    if (m) { sec = m[1]; continue; }
    const i = l.indexOf('=');
    if (i < 0 || (sec !== 'Desktop Entry' && sec !== 'InternetShortcut')) continue;
    const k = l.slice(0, i).trim();
    if (!(k in kv)) kv[k] = l.slice(i + 1).trim();
  }
  let opts = null;
  if (kv['X-QuartoOS']) { try { opts = JSON.parse(kv['X-QuartoOS']); } catch (e) { /* not ours */ } }
  if (!opts || typeof opts !== 'object') {
    if (kv.URL) opts = { app: 'browser' };
    else if (kv.Exec) opts = { app: 'terminal', run: kv.Exec.replace(/\s+%[a-zA-Z]/g, '') };
    else return null;
  }
  if (kv.URL && opts.url == null) opts.url = kv.URL;
  return { label: kv.Name || '', opts };
}

/** A shortcut's options → the text of a .desktop file. */
export function formatEntry(label, opts) {
  const lines = ['[Desktop Entry]', 'Name=' + oneLine(label)];
  if (opts.app === 'browser' && opts.url) lines.push('Type=Link', 'URL=' + oneLine(opts.url));
  else lines.push('Type=Application', 'Exec=' + oneLine(opts.run || EXEC[opts.app] || opts.app || 'bash'));
  lines.push('X-QuartoOS=' + JSON.stringify(opts));
  return lines.join('\n') + '\n';
}

export async function sync(desk, vm, os) {
  const ui = os._ui;
  const home = vm.home || '/home/user';
  const root = expandHome(String(desk.opts.folder), home);
  const ex = p => expandHome(String(p), home);
  const labelOf = el => { const l = el.querySelector(':scope > .qos-sc-label'); return (l ? l.textContent : el.textContent).trim(); };
  const items = box => Array.from(box.children).filter(el => el.classList.contains('qos-shortcut'));

  // the page's own shortcuts: their file name in the VM, and what to write there
  const views = [{ dir: root, box: desk.scBox }];
  const plan = el => {
    if (el.qosFolder) return { name: fname(el.qosFolder.title), dir: true };
    const o = ui.launchOpts(el), label = labelOf(el);
    if (o.file != null && o.app === 'vscode') {
      const f = String(o.open || o.file);
      return { name: fname(label), target: /^[~/]/.test(f) ? ex(f) : join(ex(o.folder || '~'), f) };
    }
    if (o.path != null && o.app === 'explorer') return { name: fname(label), target: ex(o.path) };
    return { name: fname(label) + '.desktop', text: formatEntry(label, o) };
  };
  for (const el of items(desk.scBox)) {
    const p = el.qosPlan = plan(el);
    el.qosFile = p.name;
    el.qosPage = true;
    if (p.dir) {
      views.push({ dir: join(root, p.name), box: el.qosFolder.items, folder: el });
      for (const it of items(el.qosFolder.items)) { it.qosPlan = plan(it); it.qosFile = it.qosPlan.name; it.qosPage = true; }
    }
  }

  // page → VM in one shell call, once per set of shortcuts (with `persist`, what was
  // deleted stays deleted)
  const marker = `${home}/.cache/quarto-os/desktop-${hash(JSON.stringify(views.map(v => [v.dir, items(v.box).map(el => el.qosPlan)])))}`;
  const sh = [`[ -e ${shq(marker)} ] && { echo seeded; exit 0; }`];
  for (const v of views) {
    sh.push(`mkdir -p -- ${shq(v.dir)}`);
    for (const el of items(v.box)) {
      const p = el.qosPlan, path = shq(join(v.dir, p.name));
      if (p.dir) sh.push(`mkdir -p -- ${path}`);
      else if (p.target) sh.push(`[ -e ${path} ] || [ -L ${path} ] || ln -s -- ${shq(p.target)} ${path}`);
      else sh.push(`[ -e ${path} ] || printf '%s' ${shq(p.text)} > ${path}`);
    }
  }
  sh.push(`mkdir -p -- ${shq(dirname(marker))} && : > ${shq(marker)}`);
  const r = await vm.exec(sh.join('\n')).catch(e => ({ output: '', error: e }));
  if (r.error || r.code) console.warn('[quarto-os] desktop: could not write the shortcuts', r.error || r.output);
  if (/^seeded/.test(r.output || '')) views.forEach(v => items(v.box).forEach(el => { el.qosSeen = true; }));

  // VM → page
  const fromEntry = async (dir, e) => {
    const path = join(dir, e.name), type = e.type === 'link' ? e.linkType : e.type;
    if (type === 'file' && ENTRY.test(e.name)) {
      const p = parseEntry(await vm.readText(path).catch(() => ''));
      return p && ui.makeShortcut(p.opts, p.label || e.name.replace(ENTRY, ''));
    }
    let target = path;
    if (e.type === 'link') target = ((await vm.exec(`readlink -f -- ${shq(path)}`).catch(() => null)) || {}).output?.trim() || path;
    if (type === 'dir') return ui.makeShortcut({ app: 'explorer', path: target }, e.name);
    if (type === 'file') return ui.makeShortcut({ app: 'vscode', file: target }, e.name);
    return null;
  };
  const apply = async (v, entries) => {
    const shown = entries.filter(e => !e.name.startsWith('.'));
    const names = new Set(shown.map(e => e.name));
    for (const el of items(v.box)) {
      if (names.has(el.qosFile) || (!el.qosSeen && el.qosPage)) continue;
      el.remove();
      const sub = el.qosFolder && views.find(x => x.folder === el);
      if (sub) unwatch(sub);
    }
    for (const e of shown) {
      const el = items(v.box).find(x => x.qosFile === e.name), sig = `${e.type}/${e.size}/${e.mtime}`;
      if (el) {
        const first = !el.qosSeen;
        el.qosSeen = true;
        // the page's own shortcut stays as written, until its .desktop file is edited
        if (first || el.qosSig === sig || el.qosFolder || (el.qosPage && !ENTRY.test(e.name))) { el.qosSig = sig; continue; }
      }
      const made = await fromEntry(v.dir, e).catch(() => null);
      if (!made) continue;
      Object.assign(made, { qosFile: e.name, qosSeen: true, qosSig: sig, qosPage: false });
      const now = items(v.box).find(x => x.qosFile === e.name);
      if (now) now.replaceWith(made); else v.box.appendChild(made);
    }
  };
  const watch = v => {
    if (v.off) return;
    let chain = Promise.resolve();
    v.off = vm.watch(v.dir, (entries, err) => {
      if (err) return;
      chain = chain.then(() => apply(v, entries)).catch(e => console.warn('[quarto-os] desktop sync', e));
    });
  };
  const unwatch = v => { if (v.off) { v.off(); v.off = null; } };
  // the desktop is always on screen; a folder's contents only matter while its window is open
  watch(views[0]);
  views.slice(1).forEach(v => {
    const follow = () => Promise.resolve(v.folder.qosFolder.win).then(w => {
      if (!w || w.qosSyncing) return;
      w.qosSyncing = true;
      watch(v);
      w.on('close', () => unwatch(v));
    }).catch(() => {});
    v.folder.addEventListener('click', () => setTimeout(follow));
    follow();
  });

  // page → VM: deleting an icon deletes its file
  loadAppCSS(os);
  const viewOf = el => views.find(v => v.box === el.parentNode);
  const remove = el => {
    const v = viewOf(el);
    if (!v || !el.qosFile) return;
    el.remove();
    vm.remove(join(v.dir, el.qosFile)).catch(e => console.warn('[quarto-os] desktop: could not delete', e));
  };
  for (const v of views) {
    v.box.addEventListener('contextmenu', e => {
      const el = e.target.closest('.qos-shortcut');
      if (!el || el.parentNode !== v.box || !el.qosFile) return;
      e.preventDefault();
      showMenu(e.clientX, e.clientY, [
        { label: 'Open', action: () => el.click() },
        { label: 'Show in Files', action: () => os.open('explorer', { path: v.dir, origin: el }) },
        '-',
        { label: 'Delete', action: () => remove(el) },
      ], { dark: desk.el.classList.contains('qos-desk-dark') });
    });
    v.box.addEventListener('keydown', e => {
      const el = e.target.closest('.qos-shortcut');
      if (el && el.parentNode === v.box && (e.key === 'Delete' || (e.key === 'Backspace' && (e.metaKey || e.ctrlKey)))) { e.preventDefault(); remove(el); }
    });
  }
  return { dir: root, views };
}
