// Quarto OS — what a page remembers between visits, and for how long.
//
//   quarto-os:
//     persist: true            # files + views, kept 7 days after the last visit
//     persist: 30d             # same, with another lifetime ("never" keeps it)
//     persist:
//       files: true            # the VM's file changes (IndexedDB)
//       views: true            # each window's app state: folders, open files, cwd… (localStorage)
//       expires: 7d            # 30m, 12h, 7d, 2w, a number of days, or never
//       id: my-lesson          # storage name (default: vm.cache-id, else "quarto-os")
//
// The older `vm.persist: true` (files only, kept forever) and `vm.cache-id` still work.
// Every entry carries its expiry: expired ones (of any page on this origin) are deleted when
// a VM starts. Explicitly setting `files: false` / `views: false` (in the object form) also
// deletes what this id had stored; pages that just don't persist leave other pages' data alone.

const DAY = 864e5;
const UNITS = { m: 6e4, h: 36e5, d: DAY, w: 7 * DAY };
const DISK = 'quarto-os:disk:';
const VIEW = 'quarto-os:view:';
const off = v => v === false || v === 'false' || v === 'no' || v === 'off' || v === 0 || v === '0';
const on = v => v === true || v === 'true' || v === 'yes' || v === 'on';

/** Lifetime in ms: Infinity for never, 0 for off. true → `dflt`. */
export function parseTTL(v, dflt = 7 * DAY) {
  if (v == null || v === '') return dflt;
  if (off(v)) return 0;
  if (on(v)) return dflt;
  if (v === Infinity || /^(never|forever|always)$/i.test(String(v).trim())) return Infinity;
  const m = String(v).trim().match(/^(\d+(?:\.\d+)?)\s*([mhdw]?)$/i);
  return m ? +m[1] * UNITS[(m[2] || 'd').toLowerCase()] : dflt;
}

/** Normalises the page's `persist` option (plus the legacy vm.persist / vm.cache-id). */
export function persistSettings(top, vm = {}) {
  const pick = (o, camel, kebab) => o == null ? undefined : (o[camel] ?? o[kebab]);
  const legacyId = pick(vm, 'cacheId', 'cache-id');
  let files = false, views = false, ttl = Infinity, id, forget = {};
  if (top == null) files = on(vm.persist);                     // legacy: files only, no expiry
  else if (typeof top === 'object') {
    files = !off(top.files ?? true);
    views = !off(top.views ?? true);
    forget = { files: off(top.files), views: off(top.views) };
    ttl = parseTTL(top.expires);
    id = top.id;
  } else if (!off(top)) { files = views = true; ttl = parseTTL(top); }
  if (!ttl) files = views = false;
  return { files, views, ttl, id: String(id || legacyId || 'quarto-os'), forget };
}

const store = () => { try { return window.localStorage; } catch (e) { return null; } };
const keys = (ls, prefix) => { const out = []; for (let i = 0; i < ls.length; i++) { const k = ls.key(i); if (k && k.startsWith(prefix)) out.push(k); } return out; };
const expOf = (ls, k) => { try { const e = JSON.parse(ls.getItem(k)).exp; return e == null ? Infinity : +e || 0; } catch (e) { return 0; } };
const expiry = ttl => ttl === Infinity ? null : Date.now() + ttl;

/** IndexedDB name unkernel uses for a persistent disk. */
export const diskDB = id => `kwdisk:${id}-v1`;
export function deleteDisk(id) {
  return new Promise(resolve => {
    try { const r = indexedDB.deleteDatabase(diskDB(id)); r.onsuccess = r.onerror = r.onblocked = () => resolve(); }
    catch (e) { resolve(); }
  });
}

/** Before the VM boots: drop expired disks and views, and whatever this page no longer keeps. */
export async function prepareStorage(s) {
  const ls = store();
  if (!ls) return;
  const now = Date.now(), drop = [];
  for (const k of keys(ls, DISK)) {
    const id = k.slice(DISK.length);
    if (expOf(ls, k) <= now || (id === s.id && s.forget.files)) { ls.removeItem(k); drop.push(id); }
  }
  for (const k of keys(ls, VIEW)) if (expOf(ls, k) <= now || (s.forget.views && k.startsWith(VIEW + s.id + ':'))) ls.removeItem(k);
  await Promise.all(drop.map(deleteDisk));
  touchDisk(s);
}

/** Restart the files' lifetime (on boot and when the page is left). */
export function touchDisk(s) {
  const ls = store();
  if (ls && s.files) try { ls.setItem(DISK + s.id, JSON.stringify({ exp: expiry(s.ttl) })); } catch (e) { /* quota */ }
}

/** Forget everything stored under this id (vm.reset()). */
export function clearStorage(s) {
  const ls = store();
  if (ls) for (const k of [...keys(ls, VIEW + s.id + ':'), DISK + s.id]) ls.removeItem(k);
  return deleteDisk(s.id);
}

/** localStorage slot for one window's view state; null when views are not kept. */
export function viewSlot(s, name) {
  const ls = store();
  if (!ls || !s || !s.views) return null;
  const key = `${VIEW}${s.id}:${location.pathname}#${name}`;
  return {
    key,
    load() {
      try { const v = JSON.parse(ls.getItem(key)); return v && (v.exp == null || v.exp > Date.now()) ? v.state : null; }
      catch (e) { return null; }
    },
    save(state) { try { ls.setItem(key, JSON.stringify({ exp: expiry(s.ttl), state })); } catch (e) { /* quota */ } },
    clear() { ls.removeItem(key); },
  };
}
