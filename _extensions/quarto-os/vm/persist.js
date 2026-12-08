// Quarto OS — what a page remembers between visits, and for how long.
//
//   quarto-os:
//     persist: true            # files + views, kept 7 days after the last visit
//     persist: 30d             # the same, another lifetime (30m, 12h, 7d, 2w, never)
//     persist:
//       files: true            # the VM's file changes (IndexedDB)
//       views: true            # each window's app state: folder, open files, cwd… (localStorage)
//       expires: 7d
//       id: my-lesson          # storage name (default: vm.cache-id, else "quarto-os")
//
// The older `vm.persist: true` (files only, kept forever) and `vm.cache-id` still work.
//
// Each id has one localStorage entry, {exp, views: {"<page>#<window>": state}}. Views are written
// when the page is hidden or a window closes. Expired entries (of any page on this origin) are
// deleted, with their disk, before the first window or VM starts. An explicit `files: false` /
// `views: false` deletes what this id had kept.

const DAY = 864e5, UNITS = { m: 6e4, h: 36e5, d: DAY, w: 7 * DAY };
const PREFIX = 'quarto-os:persist:';
const off = v => v === false || v === 0 || /^(false|no|off|0)$/i.test(v);

/** Lifetime in ms (Infinity = never); true or unparsable → 7 days. */
function lifetime(v) {
  if (/^(never|forever)$/i.test(v)) return Infinity;
  const m = String(v).trim().match(/^(\d+(?:\.\d+)?)\s*([mhdw]?)$/i);
  return m ? m[1] * UNITS[(m[2] || 'd').toLowerCase()] : 7 * DAY;
}

/** {files, views, ttl, id, forget: {files, views}} from the page's `persist` and `vm` options. */
export function settings(persist, vm = {}) {
  const id = String((persist && persist.id) || vm.cacheId || vm['cache-id'] || 'quarto-os');
  const s = { files: false, views: false, ttl: Infinity, id, forget: {} };
  if (persist == null) s.files = vm.persist === true || vm.persist === 'true';   // legacy: files only, no expiry
  else if (typeof persist !== 'object') { if (!off(persist)) Object.assign(s, { files: true, views: true, ttl: lifetime(persist) }); }
  else Object.assign(s, {
    files: !off(persist.files), views: !off(persist.views), ttl: lifetime(persist.expires),
    forget: { files: off(persist.files), views: off(persist.views) },
  });
  return s;
}

let ls = null;
try { ls = window.localStorage; } catch (e) { /* storage blocked */ }
const read = id => { try { return JSON.parse(ls.getItem(PREFIX + id)) || {}; } catch (e) { return {}; } };
const write = (s, entry) => {
  try { ls.setItem(PREFIX + s.id, JSON.stringify({ ...entry, exp: s.ttl === Infinity ? null : Date.now() + s.ttl })); }
  catch (e) { /* quota, private mode */ }
};
const deleteDisk = id => new Promise(resolve => {
  try { const r = indexedDB.deleteDatabase(`kwdisk:${id}-v1`); r.onsuccess = r.onerror = r.onblocked = () => resolve(); }
  catch (e) { resolve(); }
});

let prepared = null, stopped = false;
/** Once per page: delete expired data and what this page no longer keeps; restart this id's lifetime. */
export function prepare(s) {
  return prepared ||= (() => {
    if (!ls) return Promise.resolve();
    const drop = s.forget.files ? [s.id] : [];
    for (let i = ls.length; i--;) {
      const k = ls.key(i);
      if (!k || !k.startsWith(PREFIX)) continue;
      const exp = read(k.slice(PREFIX.length)).exp;
      if (exp != null && exp <= Date.now()) { ls.removeItem(k); drop.push(k.slice(PREFIX.length)); }
    }
    const entry = read(s.id);
    if (s.forget.views) delete entry.views;
    if (s.files || s.views) write(s, entry);
    else if (s.forget.files || s.forget.views) ls.removeItem(PREFIX + s.id);
    return Promise.all(drop.map(deleteDisk));
  })();
}

/** Forget everything kept under this id (vm.reset()); nothing more is saved on this page. */
export function forget(s) {
  stopped = true;
  if (ls) ls.removeItem(PREFIX + s.id);
  return deleteDisk(s.id);
}

// ---------------------------------------------------------------- views
const live = new Map();   // key → getState, for the windows on this page
let listening = false;
function saveViews(s, keys) {
  if (stopped || !ls || !keys.length) return;
  const entry = read(s.id);
  entry.views = entry.views || {};
  for (const k of keys) { try { entry.views[k] = live.get(k)(); } catch (e) { console.warn('[quarto-os] view state', e); } }
  write(s, entry);
}

/**
 * A window's remembered view, or null when the page keeps no views.
 * `saved` is last visit's state (or null); keep(getState) saves getState() whenever the page is
 * hidden and once more on dispose(). `optOut` drops the window's saved state instead.
 */
export function viewSlot(s, name, optOut) {
  if (!ls || !s.views) return null;
  prepare(s);
  const key = location.pathname + '#' + name;
  const entry = read(s.id);
  if (optOut) {
    if (entry.views && key in entry.views) { delete entry.views[key]; write(s, entry); }
    return null;
  }
  if (!listening) {
    listening = true;
    const all = () => saveViews(s, [...live.keys()]);
    addEventListener('pagehide', all);
    document.addEventListener('visibilitychange', () => { if (document.hidden) all(); });
  }
  return {
    saved: (entry.views && entry.views[key]) || null,
    keep(getState) { live.set(key, getState); },
    dispose() { if (live.has(key)) { saveViews(s, [key]); live.delete(key); } },
  };
}
