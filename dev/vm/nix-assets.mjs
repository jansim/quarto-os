// The nixpkgs side of the VM assets (see _extensions/quarto-os/vm/nix.js):
//
// - nix/<id>/<n>.json: which store path provides each command (and attribute),
//   from nix-community/nix-index-database's weekly aarch64-linux index, which
//   lists the files of every package in cache.nixos.org. No Nix needed, and no
//   requests to cache.nixos.org for the index.
// - the base: glibc and the gcc runtime, which nearly every package links, as a
//   tar for the guest image. Read on demand like the rest of the image, it costs
//   nothing at boot and saves ~10 MB on the first install.
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { createZstdDecompress } from 'node:zlib';
import { Decompress } from 'fzstd';
import path from 'node:path';
import { NixStore, shardOf } from '../../_extensions/quarto-os/vm/nix.js';

const INDEX_URL = 'https://github.com/nix-community/nix-index-database/releases/latest/download/index-aarch64-linux';
const SHARDS = 256;
// The base: these dependencies of the probes, with their closure.
const BASE_PROBES = ['jq', 'rg'], BASE_NAME = /^glibc-[\d.-]+$|^gcc-[\d.]+-lib$/;

// Parses a nix-index database (NIXI, version 1: zstd frcode lines
// "<meta>\0<shared prefix diff><path suffix>\n"; each package's files end with
// a "p" line whose path is the store path as JSON) and calls onPackage(storePath,
// commands) for each package with executables in bin/.
async function readIndex(url, onPackage) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const db = Buffer.from(await res.arrayBuffer());
  if (db.subarray(0, 4).toString() !== 'NIXI' || db.readBigUInt64LE(4) !== 1n) throw new Error('not a nix-index v1 database');
  const zstd = Readable.from([db.subarray(12)]).pipe(createZstdDecompress());
  let last = Buffer.alloc(0), shared = 0, rest = Buffer.alloc(0), bins = [];
  for await (const chunk of zstd) {
    const b = rest.length ? Buffer.concat([rest, chunk]) : chunk;
    let i = 0;
    for (;;) {
      const z = b.indexOf(0, i);
      if (z < 0 || z + 3 >= b.length) break;
      const long = b[z + 1] === 0x80, start = z + (long ? 4 : 2);
      const nl = b.indexOf(10, start);
      if (nl < 0) break;
      shared += long ? b.readInt16BE(z + 2) : b.readInt8(z + 1);
      const meta = b.subarray(i, z);
      last = Buffer.concat([last.subarray(0, shared), b.subarray(start, nl)]);
      i = nl + 1;
      if (meta.length === 1 && meta[0] === 0x70) { // "p"
        if (bins.length) onPackage(JSON.parse(last.toString()), bins);
        bins = [];
      } else if (meta[meta.length - 1] === 0x78 || meta[meta.length - 1] === 0x73) { // executable or symlink
        const m = /^\/bin\/([\w+-][\w.+-]*)$/.exec(last.toString('latin1'));
        if (m) bins.push(m[1]);
      }
    }
    rest = b.subarray(i);
  }
}

// Lower is better: a top-level attribute named like the key, then the shortest, least nested one.
const rank = (key, o) => [o.toplevel ? 0 : 1, o.attr === key ? 0 : 1, o.attr.split('.').length, o.attr.length, o.attr];
const better = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i]; return false; };

/** Writes nix/ into `out` and returns { manifest, base: tar of the base store paths, paths }. */
export async function buildNix(out) {
  let t = performance.now();
  const best = new Map(); // key → [rank, store path]
  const offer = (key, rank, p) => { const cur = best.get(key); if (!cur || better(rank, cur[0])) best.set(key, [rank, p]); };
  let packages = 0;
  await readIndex(INDEX_URL, (sp, bins) => {
    packages++;
    const p = `${sp.hash}-${sp.name}`;
    for (const c of new Set(bins)) offer(c, rank(c, sp.origin), p);
    // Attribute names (`ripgrep` for rg) rank after any command of that name.
    if (/^[\w+-][\w.+-]*$/.test(sp.origin.attr)) offer(sp.origin.attr, [2, ...rank(sp.origin.attr, sp.origin)], p);
  });
  const shards = Array.from({ length: SHARDS }, () => ({}));
  for (const [key, [, p]] of [...best].sort()) shards[shardOf(key, SHARDS)][key] = p;
  const json = shards.map((s) => JSON.stringify(s));
  const id = createHash('sha256').update(json.join('\n')).digest('hex').slice(0, 12);
  await mkdir(path.join(out, 'nix', id), { recursive: true });
  await Promise.all(json.map((j, n) => writeFile(path.join(out, 'nix', id, `${n}.json`), j)));
  console.log(`nix index: ${packages} packages, ${best.size} names, ${(json.join('').length / 1048576).toFixed(1)} MiB in ${SHARDS} shards: ${((performance.now() - t) / 1000).toFixed(1)} s`);

  t = performance.now();
  const store = new NixStore({ zstd: (ondata) => new Decompress(ondata) });
  const lookup = (key) => { const p = best.get(key)?.[1]; if (!p) throw new Error(`nix base: no ${key} in the index`); return p; };
  const roots = new Set();
  for (const key of BASE_PROBES) for (const r of (await store.info(lookup(key))).refs) if (BASE_NAME.test(r.slice(33))) roots.add(r);
  const paths = (await store.closure([...roots])).map((p) => p.path);
  const tars = [];
  for (const p of paths) tars.push((await new Response(await store.tar(p)).bytes()).subarray(0, -1024)); // drop each end marker
  const base = Buffer.concat([...tars, Buffer.alloc(1024)]);
  console.log(`nix base: ${paths.map((p) => p.slice(33)).join(', ')} (${(base.length / 1048576).toFixed(1)} MiB): ${((performance.now() - t) / 1000).toFixed(1)} s`);
  return { manifest: { index: `nix/${id}/`, shards: SHARDS, base: paths, cache: 'https://cache.nixos.org' }, base, paths };
}
