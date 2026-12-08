// Quarto OS: packages from nixpkgs, installed on demand without a network relay.
//
// The guest asks the page over plain HTTP to http://nix.qos/ (unkernel's
// fetchRoutes answers it in the page, see vm.js); the page fetches from
// cache.nixos.org, which allows cross-origin requests, so no Wisp relay is
// needed. dev/vm/build.mjs writes the package index and imports this module too.
//
//   GET /info/NAME  the store path that provides command or attribute NAME,
//                   then "PATH SIZE" for every path of its closure (download
//                   bytes), dependencies first; 404 if NAME is unknown
//   GET /tar/PATH   the store path as a tar archive (NarHash verified)
//
// Downloads are immutable, so the page keeps them in the Cache API: a page
// that is visited again asks cache.nixos.org for nothing it already has.

export const CACHE_URL = 'https://cache.nixos.org';
export const HOST = 'nix.qos';

const B32 = '0123456789abcdfghijklmnpqrsvwxyz'; // Nix's base32
const enc = new TextEncoder(), dec = new TextDecoder();
const PATH_RE = /^[0-9a-df-np-sv-z]{32}-[\w.+?=-]+$/;

/** The index shard of a name: FNV-1a, shared by the build and the page. */
export function shardOf(name, shards) {
  let h = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 0x01000193);
  return (h >>> 0) % shards;
}

function nixBase32(bytes) {
  let s = '';
  for (let n = Math.ceil(bytes.length * 8 / 5) - 1; n >= 0; n--) {
    const b = n * 5, i = b >> 3, j = b & 7;
    s += B32[((bytes[i] >> j) | (i + 1 < bytes.length ? bytes[i + 1] << (8 - j) : 0)) & 31];
  }
  return s;
}

function parseNarinfo(text) {
  const f = {};
  for (const line of text.split('\n')) { const i = line.indexOf(': '); if (i > 0) f[line.slice(0, i)] = line.slice(i + 2); }
  return { url: f.URL, compression: f.Compression || 'none', size: +f.FileSize || +f.NarSize || 0,
    narHash: f.NarHash, refs: (f.References || '').split(' ').filter(Boolean) };
}

// --- NAR → tar --------------------------------------------------------------

/** Converts a NAR (the store path `name`) to a tar archive with `name` as its top entry. */
export function narToTar(nar, name) {
  let pos = 0;
  const view = new DataView(nar.buffer, nar.byteOffset, nar.byteLength);
  const bytes = () => {
    const n = Number(view.getBigUint64(pos, true)), start = pos + 8;
    pos = start + Math.ceil(n / 8) * 8;
    return nar.subarray(start, start + n);
  };
  const str = () => dec.decode(bytes());
  const expect = (s) => { const t = str(); if (t !== s) throw new Error(`bad NAR: expected "${s}", found "${t.slice(0, 40)}"`); };

  const out = [];
  let size = 0;
  const push = (b) => { out.push(b); size += b.length; };
  const field = (h, off, len, v) => h.set(enc.encode(v).subarray(0, len), off);
  const octal = (h, off, len, n) => field(h, off, len, n.toString(8).padStart(len - 1, '0'));
  const header = (path, type, mode, len, link = '') => {
    for (const [v, t] of [[path, 'L'], [link, 'K']]) // GNU long names (busybox tar reads them)
      if (enc.encode(v).length > 99) { const d = enc.encode(v + '\0'); header('././@LongLink', t, 0, d.length); data(d); }
    const h = new Uint8Array(512);
    field(h, 0, 99, path); octal(h, 100, 8, mode); octal(h, 108, 8, 0); octal(h, 116, 8, 0);
    octal(h, 124, 12, len); octal(h, 136, 12, 1); h.fill(32, 148, 156); field(h, 156, 1, type);
    field(h, 157, 99, link); field(h, 257, 8, 'ustar  ');
    let sum = 0; for (const b of h) sum += b;
    octal(h, 148, 7, sum); h[154] = 0;
    push(h);
  };
  const data = (d) => { push(d); if (d.length % 512) push(new Uint8Array(512 - (d.length % 512))); };

  const node = (path) => {
    expect('('); expect('type');
    const type = str();
    if (type === 'regular') {
      let tag = str(), exec = false;
      if (tag === 'executable') { expect(''); exec = true; tag = str(); }
      if (tag !== 'contents') throw new Error('bad NAR: no contents');
      const d = bytes();
      header(path, '0', exec ? 0o755 : 0o644, d.length); data(d);
      expect(')');
    } else if (type === 'symlink') {
      expect('target'); header(path, '2', 0o777, 0, str()); expect(')');
    } else if (type === 'directory') {
      header(path + '/', '5', 0o755, 0);
      for (let tag = str(); tag !== ')'; tag = str()) {
        if (tag !== 'entry') throw new Error('bad NAR: expected an entry');
        expect('('); expect('name'); const n = str(); expect('node'); node(`${path}/${n}`); expect(')');
      }
    } else throw new Error(`bad NAR: node type "${type}"`);
  };
  expect('nix-archive-1');
  node(name);
  push(new Uint8Array(1024));
  const tar = new Uint8Array(size);
  let o = 0; for (const b of out) { tar.set(b, o); o += b.length; }
  return tar;
}

// --- the store --------------------------------------------------------------

/**
 * Store paths from a binary cache. opts: { cacheUrl, have: paths not to
 * fetch (the image's own), get(url) → Response, zstd(Uint8Array) → Uint8Array }.
 */
export class NixStore {
  constructor({ cacheUrl = CACHE_URL, have = [], get = (u) => fetch(u), zstd } = {}) {
    Object.assign(this, { cacheUrl: cacheUrl.replace(/\/+$/, ''), have: new Set(have), get, zstd });
    this._info = new Map();
  }

  info(path) {
    if (!PATH_RE.test(path)) return Promise.reject(new Error(`not a store path: ${path}`));
    let p = this._info.get(path);
    if (!p) {
      this._info.set(path, p = this._fetch(`${path.slice(0, 32)}.narinfo`).then((r) => r.text()).then(parseNarinfo));
      p.catch(() => this._info.delete(path));
    }
    return p;
  }

  /** The closure of `paths` without `have`, dependencies first: [{path, size}]. */
  async closure(paths) {
    const seen = new Set(), out = [];
    const visit = async (p) => {
      if (seen.has(p) || this.have.has(p)) return;
      seen.add(p);
      const i = await this.info(p);
      await Promise.all(i.refs.filter((r) => r !== p).map(visit));
      out.push({ path: p, size: i.size });
    };
    await Promise.all(paths.map(visit));
    return out;
  }

  /** The store path as a tar archive, checked against its NarHash. */
  async tar(path) {
    const i = await this.info(path);
    let nar = new Uint8Array(await (await this._fetch(i.url)).arrayBuffer());
    if (i.compression === 'zstd') {
      if (!this.zstd) throw new Error('no zstd decoder');
      nar = await this.zstd(nar);
    } else if (i.compression !== 'none') throw new Error(`${path}: unsupported compression ${i.compression}`);
    const hash = 'sha256:' + nixBase32(new Uint8Array(await crypto.subtle.digest('SHA-256', nar)));
    if (hash !== i.narHash) throw new Error(`${path}: NarHash mismatch`);
    return narToTar(nar, path);
  }

  async _fetch(rel) {
    const r = await this.get(`${this.cacheUrl}/${rel}`);
    if (!r.ok) throw Object.assign(new Error(`${this.cacheUrl}/${rel}: HTTP ${r.status}`), { status: r.status });
    return r;
  }
}

// --- the page side ----------------------------------------------------------

/** fetch() through the Cache API (when the page has it): cached responses never expire. */
function cachedGet(name) {
  let cache;
  return async (url) => {
    cache ??= typeof caches !== 'undefined' ? caches.open(name).catch(() => null) : null;
    const c = await cache;
    const hit = c && await c.match(url).catch(() => null);
    if (hit) return hit;
    const r = await fetch(url);
    if (r.ok && c) await c.put(url, r.clone()).catch(() => {});
    return r;
  };
}

/**
 * The handler for http://nix.qos/ in the page. manifest: the image's `nix`
 * entry ({ index, shards, base, cache }); assets: the asset base URL;
 * cache: keep downloads in the Cache API.
 */
export function nixHandler({ manifest, assets, cache = true }) {
  const shards = new Map();
  const lookup = async (name) => {
    const n = shardOf(name, manifest.shards);
    let s = shards.get(n);
    if (!s) {
      shards.set(n, s = fetch(new URL(`${manifest.index}${n}.json`, assets)).then((r) => {
        if (!r.ok) throw new Error(`package index: HTTP ${r.status}`);
        return r.json();
      }));
      s.catch(() => shards.delete(n));
    }
    return Object.hasOwn(await s, name) ? (await s)[name] : null;
  };
  let zstd;
  const store = new NixStore({
    cacheUrl: manifest.cache, have: manifest.base,
    get: cache ? cachedGet('quarto-os-nix') : undefined,
    zstd: async (b) => (await (zstd ??= import(new URL('nix/fzstd.mjs', assets).href))).decompress(b),
  });
  const text = (status, body) => new Response(body, { status, headers: { 'content-type': 'text/plain' } });

  return async (req) => {
    const [, op, arg = ''] = new URL(req.url).pathname.split('/').map(decodeURIComponent);
    try {
      if (op === 'info') {
        const path = /^[\w.+-]+$/.test(arg) && await lookup(arg);
        if (!path) return text(404, `${arg}: not in the package index\n`);
        const paths = await store.closure([path]);
        return text(200, [path, ...paths.map((p) => `${p.path} ${p.size}`)].join('\n') + '\n');
      }
      if (op === 'tar') return new Response(await store.tar(arg), { headers: { 'content-type': 'application/x-tar' } });
      return text(404, 'not found\n');
    } catch (e) {
      console.warn('[quarto-os nix]', e);
      return text(e.status === 404 ? 404 : 502, `${e.message}\n`);
    }
  };
}

// --- the guest side ---------------------------------------------------------

/** nixpkg [-s] NAME...: installs (or, with -s, sizes up) what provides NAME. */
export const NIXPKG = `#!/bin/sh
# nixpkg NAME...: installs the nixpkgs package that provides command (or
# attribute) NAME, with its dependencies, from cache.nixos.org through the page.
# nixpkg -s NAME: prints that package's store path and download size, installs nothing.
show=; [ "$1" = -s ] && { show=1; shift; }
[ $# -gt 0 ] || { echo "usage: nixpkg [-s] NAME..." >&2; exit 2; }
[ -n "$show" ] || [ "$(id -u)" = 0 ] || exec sudo -n "$0" "$@"
api=http://${HOST} st=0
for name; do
  info=$(wget -qO- "$api/info/$name" 2>/dev/null) || { echo "nixpkg: $name: not available from nixpkgs" >&2; st=1; continue; }
  top= need= total=0
  while read -r p size; do
    [ -n "$top" ] || { top=$p; continue; }
    [ -e "/nix/store/$p" ] || { need="$need $p"; total=$((total + size)); }
  done <<EOF
$info
EOF
  if [ -n "$show" ]; then echo "$top $total"; continue; fi
  for p in $need; do
    echo "nixpkg: fetching \${p#*-}" >&2
    rm -rf /nix/.part && mkdir -p /nix/.part /nix/store &&
      wget -qO- "$api/tar/$p" | tar -x -C /nix/.part && mv "/nix/.part/$p" /nix/store/ ||
      { echo "nixpkg: could not install $p" >&2; st=1; continue 2; }
  done
  rm -rf /nix/.part
  for f in "/nix/store/$top"/bin/*; do
    [ -x "$f" ] && ! command -v "\${f##*/}" >/dev/null && ln -s "$f" "/usr/local/bin/\${f##*/}"
  done
  echo "nixpkg: installed \${top#*-}" >&2
done
exit $st
`;

/** Interactive bash: offer a missing command from nixpkgs, else fall back to apk (with a network). */
export const NIXPKG_HOOK = `case $- in *i*)
if declare -F command_not_found_handle >/dev/null && ! declare -F _qos_apk_cnf >/dev/null; then
  eval "_qos_apk_cnf() $(declare -f command_not_found_handle | tail -n +2)"
fi
command_not_found_handle() {
  local cmd=$1 p size a
  if [[ $cmd != */* ]] && read -r p size < <(nixpkg -s "$cmd" 2>/dev/null) && [[ -n $p ]]; then
    if (( size > 0 )); then
      printf '%s: not installed; nixpkgs has %s (%s to download). Install it? [Y/n] ' "$cmd" "\${p#*-}" \\
        "$(awk -v s="$size" 'BEGIN { if (s < 1048576) printf "%d kB", (s + 1023) / 1024; else printf "%.1f MB", s / 1048576 }')" >&2
      read -r a </dev/tty || a=n
      [[ $a == [nN]* ]] && return 127
    fi
    nixpkg "$cmd" && hash -r && command -v "$cmd" >/dev/null && { "$@"; return; }
    return 127
  fi
  if [[ -n $QOS_APK ]] && declare -F _qos_apk_cnf >/dev/null; then _qos_apk_cnf "$@"; return; fi
  echo "bash: $cmd: command not found" >&2
  return 127
}
;; esac
`;

/** The script (run as root at boot) that installs nixpkg and the hook; apk: fall back to apk. */
export const guestSetup = ({ apk }) => `cat > /usr/local/bin/nixpkg <<'QOS_EOF' && chmod 755 /usr/local/bin/nixpkg
${NIXPKG}QOS_EOF
cat > /etc/profile.d/zz-qos-nixpkg.sh <<'QOS_EOF'
${apk ? 'QOS_APK=1\n' : ''}${NIXPKG_HOOK}QOS_EOF
`;
