/*! Quarto OS core: macOS-style windows, desktops, launchers and a lazy app loader. MIT */
(function () {
'use strict';
if (window.QuartoOS) return;
const W = window, D = document, NAV = navigator;
const cur = D.currentScript;
const baseUrl = cur && cur.src ? cur.src.replace(/[?#].*$/, '').replace(/[^/]*$/, '') : '';

// == helpers
const $$ = (s, r) => Array.from((r || D).querySelectorAll(s));
const h = (tag, cls, html) => { const e = D.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const btn = (cls, html) => { const b = h('button', cls, html); b.type = 'button'; return b; };
const px = v => v == null || v === '' ? '' : /^-?\d+(\.\d+)?$/.test(String(v).trim()) ? String(v).trim() + 'px' : String(v);
const yes = v => v === true || v === 'true' || v === 'yes' || v === '1';
const opt = el => { try { return JSON.parse(el.getAttribute('data-qos-opts') || '{}'); } catch (e) { return {}; } };
const esc = s => String(s).replace(/[&<>"]/g, c => '&#' + c.charCodeAt(0) + ';');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const reduced = () => W.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
const anim = (el, kf, ms) => !reduced() && el.animate ? el.animate(kf, { duration: ms, easing: 'cubic-bezier(.2,.8,.2,1)' }).finished.catch(() => {}) : Promise.resolve();
const Reveal = () => W.Reveal && W.Reveal.getScale ? W.Reveal : null;
const slideOf = el => Reveal() && el && el.closest ? el.closest('.reveal .slides section') : null;
const inView = el => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; };
const scrollTo = (el, block) => el.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block });
const svgUrl = svg => 'data:image/svg+xml,' + encodeURIComponent(svg);
const icon = app => { const i = h('img', 'qos-icon'); i.alt = ''; i.draggable = false; i.src = svgUrl((apps[app] || apps.content).icon); return i; };
const warn = m => console.warn('[quarto-os] ' + m);

// == icons
const lg = (id, a, b) => `<linearGradient id="${id}" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
const sq = (defs, art) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs>${defs}</defs><rect x="4" y="4" width="56" height="56" rx="13" fill="url(#b)"/><rect x="4.5" y="4.5" width="55" height="55" rx="12.5" fill="none" stroke="#fff" stroke-opacity=".22"/>${art}</svg>`;
const ICONS = {
  terminal: sq(lg('b', '#5b5b63', '#1d1d21'), '<rect x="9" y="11" width="46" height="40" rx="5" fill="#111114"/><path d="M16 23l8 6.5-8 6.5M28 39h12" fill="none" stroke="#f2f2f2" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>'),
  vscode: sq(lg('b', '#47b4ff', '#0b63c9'), '<g fill="none" stroke="#fff" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 21L12 32l11 11M41 21l11 11-11 11"/><path d="M36 17l-8 30" stroke-opacity=".7"/></g>'),
  explorer: sq(lg('b', '#f6f9fe', '#d3e3f6') + lg('f', '#7cc4ff', '#2e8ef0'), '<path d="M12 21a3 3 0 0 1 3-3h10l4 4h20a3 3 0 0 1 3 3v19H12z" fill="#1f73d6"/><path d="M12 27a3 3 0 0 1 3-3h34a3 3 0 0 1 3 3v18a3 3 0 0 1-3 3H15a3 3 0 0 1-3-3z" fill="url(#f)"/><path d="M12.5 28.5h39" stroke="#fff" stroke-opacity=".45"/>'),
  browser: sq(lg('b', '#fff', '#e1e4ea') + lg('g', '#62d2ff', '#1769e0'), '<circle cx="32" cy="32" r="20" fill="url(#g)"/><g fill="none" stroke="#fff" stroke-opacity=".9" stroke-width="2"><ellipse cx="32" cy="32" rx="8.5" ry="20"/><path d="M12 32h40M15.5 21.5h33M15.5 42.5h33M32 12v40"/></g>'),
  r: sq(lg('b', '#4f8fd6', '#1c4f95'), '<rect x="11" y="15" width="42" height="34" rx="6" fill="#0f2f5c" fill-opacity=".35"/><text x="32" y="43.5" text-anchor="middle" font-family="Helvetica Neue,Arial,sans-serif" font-size="29" font-weight="700" fill="#fff">R</text>'),
  python: sq(lg('b', '#3f78b3', '#24496f'), '<rect x="9" y="11" width="46" height="40" rx="5" fill="#13263b"/><path d="M15 24l6 5-6 5M24 24l6 5-6 5M33 24l6 5-6 5" fill="none" stroke="#ffd43b" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M15 41h20" stroke="#f2f2f2" stroke-width="3.2" stroke-linecap="round"/>'),
  plot: sq(lg('b', '#fff', '#e3e7ee'), '<path d="M15 14v35h35" fill="none" stroke="#5b6472" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><rect x="20" y="34" width="6" height="12" rx="1.5" fill="#f29b1d"/><rect x="29" y="26" width="6" height="20" rx="1.5" fill="#2e8ef0"/><rect x="38" y="30" width="6" height="16" rx="1.5" fill="#34c759"/><path d="M19 27l9-8 8 5 11-9" fill="none" stroke="#e5484d" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>'),
  content: sq(lg('b', '#ffd86b', '#f29b1d'), '<path d="M20 13h17l9 9v29a2 2 0 0 1-2 2H20a2 2 0 0 1-2-2V15a2 2 0 0 1 2-2z" fill="#fff"/><path d="M37 13v9h9" fill="#e9e9ee"/><path d="M23 30h17M23 36h17M23 42h11" stroke="#b9bcc4" stroke-width="2.4" stroke-linecap="round"/>')
};
// shortcuts to a folder (`path`) and to a web page (a link or `url`)
const FOLDER = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs>' + lg('f', '#8fd0ff', '#3a9af2') + '</defs><path d="M6 16a4 4 0 0 1 4-4h14l5 5h25a4 4 0 0 1 4 4v29H6z" fill="#2a7fdc"/><path d="M6 24a4 4 0 0 1 4-4h44a4 4 0 0 1 4 4v24a4 4 0 0 1-4 4H10a4 4 0 0 1-4-4z" fill="url(#f)"/><path d="M6.5 25.5h51" stroke="#fff" stroke-opacity=".5"/></svg>';
const WEBPAGE = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs>' + lg('p', '#fff', '#eceef3') + lg('g', '#62d2ff', '#1769e0') + '</defs>' +
  '<path d="M15 5h23l13 13v39a3 3 0 0 1-3 3H15a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3z" fill="url(#p)" stroke="#c3c8d2"/>' +
  '<path d="M38 5v10a3 3 0 0 0 3 3h10" fill="#dde1e8" stroke="#c3c8d2" stroke-linejoin="round"/>' +
  '<circle cx="31.5" cy="38" r="13" fill="url(#g)"/><g fill="none" stroke="#fff" stroke-opacity=".9" stroke-width="1.6"><ellipse cx="31.5" cy="38" rx="5.5" ry="13"/><path d="M18.5 38h26M20.5 31h22M20.5 45h22"/></g></svg>';

// A document with a badge for its type (`py`, `R`, …): files on desktops and in links.
const BADGES = { py: ['PY', '#3776ab', '#ffd43b'], r: ['R', '#276dc3', '#fff'], qmd: ['QMD', '#4a90c2', '#fff'], md: ['MD', '#5b6472', '#fff'],
  ipynb: ['IPYNB', '#f37726', '#fff'], csv: ['CSV', '#1f9d55', '#fff'], json: ['JSON', '#8e6bbf', '#fff'], html: ['HTML', '#e4572e', '#fff'],
  js: ['JS', '#e8c21a', '#222'], sh: ['SH', '#2b2b30', '#9cf29c'], txt: ['TXT', '#8e8e93', '#fff'] };
function fileIcon(name) {
  const m = /\.([\w-]+)$/.exec(String(name).split('/').pop()), ext = m ? m[1].toLowerCase() : '';
  const [t, bg, fg] = BADGES[ext] || (ext && ext.length <= 4 ? [ext.toUpperCase(), '#8e8e93', '#fff'] : []);
  const w = t ? Math.min(46, 12 + t.length * 8) : 0;
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs>' + lg('p', '#fff', '#eceef3') + '</defs>' +
    '<path d="M15 5h23l13 13v39a3 3 0 0 1-3 3H15a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3z" fill="url(#p)" stroke="#c3c8d2"/>' +
    '<path d="M38 5v10a3 3 0 0 0 3 3h10" fill="#dde1e8" stroke="#c3c8d2" stroke-linejoin="round"/>' +
    '<path d="M19 24h20M19 29h24M19 34h16" stroke="#c9cdd6" stroke-width="2.2" stroke-linecap="round"/>' +
    (t ? `<rect x="${32 - w / 2}" y="40" width="${w}" height="14" rx="3.5" fill="${bg}"/><text x="32" y="50.6" text-anchor="middle" font-family="Helvetica Neue,Arial,sans-serif" font-size="10" font-weight="700" fill="${fg}">${esc(t)}</text>` : '') + '</svg>';
}

const light = (k, label, d) => `<button type="button" class="qos-light qos-${k}" aria-label="${label}" title="${label}"><svg viewBox="0 0 12 12"><path d="${d}"/></svg></button>`;
const LIGHTS = '<div class="qos-lights">' + light('close', 'Close', 'M3.6 3.6l4.8 4.8M8.4 3.6l-4.8 4.8') +
  light('min', 'Minimize', 'M2.8 6h6.4') + light('max', 'Zoom', 'M3.2 4.4v4.4h4.4zM8.8 7.6V3.2H4.4z') + '</div>';

// == app registry
const apps = {
  terminal: { title: 'Terminal', icon: ICONS.terminal, module: 'apps/terminal.js', vm: true, size: [640, 380] },
  vscode: { title: 'Code', icon: ICONS.vscode, module: 'apps/vscode.js', vm: true, size: [900, 560] },
  explorer: { title: 'Files', icon: ICONS.explorer, module: 'apps/explorer.js', vm: true, size: [680, 420] },
  // R and Python consoles: R / python3 in the VM
  r: { title: 'R', icon: ICONS.r, module: 'apps/console.js', vm: true, console: true, size: [640, 380] },
  python: { title: 'Python', icon: ICONS.python, module: 'apps/console.js', vm: true, console: true, size: [640, 380] },
  // R and matplotlib plots (opens by itself; a window on the page takes them instead)
  plot: { title: 'Plots', icon: ICONS.plot, module: 'apps/plot.js', vm: false, size: [560, 440], top: true, single: true },
  browser: { title: 'Browser', icon: ICONS.browser, vm: false, size: [820, 540], mount: mountBrowser },
  content: { title: 'Window', icon: ICONS.content, vm: false, size: [480, 320], mount: mountContent }
};

let config = {}, io = null, overlay = null, focused = null;
let zTop = 20, uid = 0, seq = 0;
const windows = [], desktops = [];
const alive = w => !!w && w.state !== 'closed' && windows.includes(w);
const recent = list => list.filter(w => w.seq).sort((a, b) => b.seq - a.seq)[0] || null;

// == Win
class Win {
  constructor(el, opts, host) {
    this.opts = opts = Object.assign({}, opts);
    this.app = opts.app || 'content';
    this.def = apps[this.app] || { title: this.app, icon: ICONS.content, size: [560, 360] };
    this.el = el;
    this.id = el.id || (el.id = 'qos-win-' + (++uid));
    this.l = {};
    this.instance = null;
    this.state = 'normal';
    this.theme = opts.theme || config.theme || 'light';
    el.qosWin = this;
    el.classList.add('qos-window', 'qos-ready', 'qos-app-' + this.app.replace(/[^\w-]/g, ''));
    if (this.theme === 'dark' || this.theme === 'auto') el.classList.add('qos-' + this.theme);
    let body = el.querySelector(':scope > .qos-body');
    if (!body) { body = h('div', 'qos-body'); while (el.firstChild) body.appendChild(el.firstChild); }
    const bar = h('div', 'qos-titlebar', LIGHTS + '<div class="qos-title"></div>');
    el.replaceChildren(bar, body);
    el.setAttribute('role', 'group');
    this.body = body; this.bar = bar; this.titleEl = bar.lastChild;
    if (this.app === 'content') classify(this);
    this.setTitle(opts.title != null ? opts.title : this.autoTitle || (this.app === 'content' ? '' : this.def.title));
    this.ready = new Promise(r => { this._ready = r; });
    this.place(host);
    this.wire();
    windows.push(this);
    if (this.desk && opts.state === 'minimized') this.minimize(true);
    else if (this.desk && opts.state === 'maximized') this.maximize();
  }

  // host: {type: inline|desktop|slide|overlay|anchor, el, desk}
  place(host) {
    const el = this.el, o = this.opts, sz = this.def.size, s = el.style;
    this.host = host;
    this.desk = host.desk || null;
    this.floating = host.type !== 'inline';
    el.classList.add(this.floating ? 'qos-floating' : 'qos-inline');
    if (!this.floating) {
      s.width = px(o.width) || (this.app === 'content' ? '' : '100%');
      s.height = px(o.height) || (this.app === 'content' ? '' : sz[1] + 'px');
      // centre windows with a width, but fill grid / flex cells
      if (o.width) el.classList.add('qos-sized');
      if (/grid|flex/.test(getComputedStyle(el.parentNode).display)) el.classList.add('qos-cell');
      return;
    }
    if (el.parentNode !== host.el) host.el.appendChild(el);
    const box = this.box(), t = host.type;
    // new windows on a desktop start right of its shortcut icons (if they're on the left)
    const sc = t === 'desktop' && host.desk.scBox, l0 = sc && !sc.classList.contains('qos-sc-right') ? sc.offsetLeft + sc.offsetWidth : 0;
    s.width = px(o.width) || Math.min(sz[0], Math.max(240, box.w - 24 - (o.x == null ? l0 : 0))) + 'px';
    s.height = px(o.height) || (this.app === 'content' ? '' : Math.min(sz[1], Math.max(140, box.h - 60)) + 'px');
    let x = o.x, y = o.y;
    if (x == null || y == null) {
      // cascade from the front-most window (like macOS)
      const ww = el.offsetWidth, wh = el.offsetHeight;
      const prev = windows.filter(v => v.floating && v.host.el === host.el && v.state === 'normal').sort((a, b) => b.el.style.zIndex - a.el.style.zIndex)[0];
      let cx = 0, cy = 0;
      if (t === 'anchor') { /* at the anchor */ }
      else if (this.def.top) { cx = (box.w - ww) / 2; cy = (box.h - wh) / 4; } // upper centre, not over the last window
      else if (prev) { cx = prev.el.offsetLeft + 26; cy = prev.el.offsetTop + 26; }
      else if (t === 'desktop') { cx = l0 + 40; cy = 24; }
      else { cx = (box.w - ww) / 2; cy = (box.h - wh) / 2 - 40; }
      if (t !== 'anchor' && (cx + ww > box.w - 8 || cy + wh > box.h - 8)) {
        host.wrap = ((host.wrap || 0) + 1) % 6;
        cx = (t === 'desktop' ? l0 + 16 : (box.w - ww) / 2 - 60) + host.wrap * 30; cy = 12 + host.wrap * 12;
      }
      if (x == null) x = Math.round(Math.max(0, cx));
      if (y == null) y = Math.round(Math.max(t === 'anchor' ? 0 : 8, cy));
    }
    s.left = px(x); s.top = px(y);
    s.zIndex = ++zTop;
    this.fit();
  }

  // keep floating windows inside their container (shrink if needed; grow back later)
  fit() {
    const el = this.el, s = el.style, b = this.box();
    if (!this.floating || this.host.type === 'anchor' || this.state === 'maximized' || this.fs || !el.offsetWidth || !this.host.el.clientWidth) return;
    const k = this.want || (this.want = { w: el.offsetWidth, h: el.offsetHeight, sw: s.width, sh: s.height, sx: s.left, sy: s.top });
    s.width = k.w > b.w ? b.w + 'px' : k.sw;
    s.height = k.h > b.h ? b.h + 'px' : k.sh;
    // positions may be relative (`x="40%"`): start from the wanted value, then clamp
    s.left = k.sx; s.top = k.sy;
    const x = el.offsetLeft, y = el.offsetTop, mx = Math.max(0, b.w - el.offsetWidth), my = Math.max(0, b.h - el.offsetHeight);
    if (x < 0 || x > mx) s.left = clamp(x, 0, mx) + 'px';
    if (y < 0 || y > my) s.top = clamp(y, 0, my) + 'px';
  }

  box() {
    const R = Reveal(), e = this.host.el;
    if (this.host.type === 'slide' && R) { const s = R.getComputedSlideSize(); return { w: s.width, h: s.height }; }
    if (this.host.type === 'overlay') return { w: innerWidth, h: innerHeight };
    return { w: e.clientWidth || (e.parentNode && e.parentNode.clientWidth) || 800, h: e.clientHeight || 600 };
  }

  // pointer deltas are divided by the reveal.js scale
  scale() { return !this.fs && Reveal() && this.el.closest('.reveal .slides') ? Reveal().getScale() || 1 : 1; }

  wire() {
    const el = this.el, bar = this.bar;
    bar.addEventListener('click', e => {
      const b = e.target.closest('.qos-light');
      if (!b) return;
      e.stopPropagation();
      const k = b.classList;
      if (k.contains('qos-close')) this.close(); else if (k.contains('qos-min')) this.minimize(); else this.maximize();
    });
    bar.addEventListener('dblclick', e => { if (!e.target.closest('.qos-light')) this.maximize(); });
    bar.addEventListener('pointerdown', e => this.drag(e));
    el.addEventListener('pointerdown', () => this.focus(true), true);
    // keep keys / wheel away from reveal.js and page shortcuts
    'keydown keyup wheel touchstart touchmove'.split(' ').forEach(t => el.addEventListener(t, e => e.stopPropagation(), { passive: true }));
    (this.floating ? ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] : ['grip']).forEach(d => {
      const g = h('div', 'qos-rs qos-rs-' + d);
      g.addEventListener('pointerdown', e => this.resize(e, d === 'grip' ? 'se' : d));
      el.appendChild(g);
    });
    if (W.ResizeObserver) (this.ro = new ResizeObserver(() => this.kick())).observe(this.body);
    if (io && !this.near) io.observe(el); else this.near = true;
  }

  // mount when first visible near the viewport; emit 'resize' while visible
  kick() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = 0;
      if (!this.isVisible()) return;
      if (!this.mounted && (this.near || slideOf(this.el))) this.mount();
      if (this.body.clientWidth && this.body.clientHeight) this.emit('resize');
    });
  }

  pointerLoop(e, move) {
    e.preventDefault();
    const t = e.currentTarget, s = this.scale(), x0 = e.clientX, y0 = e.clientY, k = this.el.classList;
    try { t.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    k.add('qos-busy');
    const mv = ev => move((ev.clientX - x0) / s, (ev.clientY - y0) / s);
    const up = () => { ['pointermove', 'pointerup', 'pointercancel'].forEach((n, i) => t.removeEventListener(n, i ? up : mv)); k.remove('qos-busy'); this.want = null; };
    t.addEventListener('pointermove', mv); t.addEventListener('pointerup', up); t.addEventListener('pointercancel', up);
  }

  drag(e) {
    if (e.button || e.target.closest('.qos-light') || !this.floating || this.state === 'maximized' || this.fs) return;
    const el = this.el, l0 = el.offsetLeft, t0 = el.offsetTop, box = this.box(), w = el.offsetWidth, free = this.host.type === 'anchor';
    this.pointerLoop(e, (dx, dy) => {
      el.style.left = (free ? l0 + dx : clamp(l0 + dx, 60 - w, box.w - 60)) + 'px';
      el.style.top = (free ? t0 + dy : clamp(t0 + dy, 0, box.h - 32)) + 'px';
    });
  }

  resize(e, d) {
    if (e.button || this.state !== 'normal' || this.fs) return;
    e.stopPropagation();
    this.focus(true);
    const el = this.el, s = el.style, x = el.offsetLeft, y = el.offsetTop, w = el.offsetWidth, hh = el.offsetHeight;
    const maxW = this.floating ? 1e5 : el.parentNode.clientWidth || 1e5;
    this.pointerLoop(e, (dx, dy) => {
      if (d.includes('e')) s.width = clamp(w + dx, 200, maxW) + 'px';
      if (d.includes('s')) s.height = Math.max(90, hh + dy) + 'px';
      if (d.includes('w')) { const nw = Math.max(200, w - dx); s.width = nw + 'px'; s.left = x + w - nw + 'px'; }
      if (d.includes('n')) { const nh = Math.max(90, hh - dy); s.height = nh + 'px'; s.top = Math.max(0, y + hh - nh) + 'px'; }
    });
  }

  on(ev, cb) { (this.l[ev] || (this.l[ev] = [])).push(cb); return () => { this.l[ev] = (this.l[ev] || []).filter(f => f !== cb); }; }
  emit(ev, a) { (this.l[ev] || []).slice().forEach(f => { try { f(a); } catch (err) { console.error('[quarto-os]', err); } }); }

  setTitle(t) {
    this.title = t == null ? '' : String(t);
    this.titleEl.textContent = this.titleEl.title = this.title;
    if (this.desk) this.desk.update();
  }

  isVisible() {
    if (this.state === 'closed' || this.state === 'minimized' || !this.el.isConnected) return false;
    const s = slideOf(this.el);
    return !(s && !s.classList.contains('present')) && !!this.body.offsetParent;
  }

  // front window of each container looks active
  front() {
    if (!this.floating) return;
    if (!this.fs) this.el.style.zIndex = ++zTop;
    windows.forEach(w => { if (w.floating && w.host.el === this.host.el) w.el.classList.toggle('qos-inactive', w !== this); });
  }

  focus(user) {
    if (this.state === 'closed') return;
    this.front();
    this.seq = ++seq;
    if (this.app === 'terminal') QOS.lastTerminal = this;
    if (focused !== this) {
      const prev = focused;
      focused = this;
      if (prev) { prev.el.classList.remove('qos-focused'); prev.emit('blur'); }
      this.el.classList.add('qos-focused');
      this.emit('focus');
    }
    if (this.desk) this.desk.update();
    // an iframe in another window that keeps the keyboard focus would get no blur on its next click
    const a = D.activeElement;
    if (a && a.tagName === 'IFRAME' && !this.el.contains(a)) a.blur();
    if (!user && this.instance && this.instance.focus) { try { this.instance.focus(); } catch (e) { /* ignore */ } }
  }

  // activate the most recent remaining window of this container
  next() {
    if (focused === this) { focused = null; this.el.classList.remove('qos-focused'); this.emit('blur'); }
    const n = this.floating && recent(windows.filter(w => w !== this && w.host.el === this.host.el && w.state !== 'minimized' && w.state !== 'closed'));
    if (n) n.focus(true);
    if (this.desk) this.desk.update();
  }

  genie(tile, back) {
    const a = this.el.getBoundingClientRect(), b = tile.getBoundingClientRect();
    const far = { transform: `translate(${b.left + b.width / 2 - a.left - a.width / 2}px,${b.top + b.height / 2 - a.top - a.height / 2}px) scale(.08)`, opacity: 0.2 }, near = { transform: 'none' };
    return anim(this.el, back ? [far, near] : [near, far], 250);
  }

  minimize(instant) {
    if (this.state === 'closed') return;
    if (this.fs) this.exitFS();
    if (!this.desk) {
      // outside desktops: collapse to the title bar
      this.state = this.el.classList.toggle('qos-collapsed') ? 'collapsed' : 'normal';
      return this.kick();
    }
    if (this.state === 'minimized') return this.restore();
    this.prev = this.state;
    this.state = 'minimized';
    const tile = this.desk.minimized(this, true);
    const hide = () => this.el.classList.add('qos-hidden');
    if (instant || !tile) hide(); else this.genie(tile).then(hide);
    this.next();
  }

  restore() {
    if (this.closedBar) return this.reopen();
    if (this.state === 'minimized') {
      this.state = this.prev === 'maximized' ? 'maximized' : 'normal';
      this.el.classList.remove('qos-hidden');
      const tile = this.desk.tile(this);
      if (tile) { this.genie(tile, true); this.desk.minimized(this, false); }
    } else if (this.state === 'collapsed') {
      this.el.classList.remove('qos-collapsed');
      this.state = 'normal';
    }
    this.focus();
    this.kick();
  }

  // green button: fill the desktop, else fullscreen (toggles)
  maximize() {
    if (this.state === 'closed') return;
    if (this.state === 'minimized' || this.state === 'collapsed') this.restore();
    if (!this.desk) return this.fs ? this.exitFS() : this.enterFS();
    const on = this.state !== 'maximized', k = this.el.classList;
    this.state = on ? 'maximized' : 'normal';
    k.add('qos-anim');
    k.toggle('qos-max', on);
    setTimeout(() => { k.remove('qos-anim'); this.kick(); }, 260);
    this.focus();
  }

  enterFS() {
    const el = this.el;
    this.fs = true;
    el.classList.add('qos-fullscreen');
    // the top layer escapes transformed ancestors (reveal.js slides)
    if (el.showPopover) { try { el.popover = 'manual'; el.showPopover(); } catch (e) { /* ignore */ } }
    this._esc = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.exitFS(); } };
    D.addEventListener('keydown', this._esc, true);
    D.documentElement.classList.add('qos-has-fullscreen');
    this.focus();
    anim(el, [{ transform: 'scale(.97)', opacity: 0.6 }, { transform: 'none', opacity: 1 }], 180);
    this.kick();
  }

  exitFS() {
    const el = this.el;
    this.fs = false;
    if (el.hasAttribute('popover')) { try { el.hidePopover(); } catch (e) { /* ignore */ } el.removeAttribute('popover'); }
    el.classList.remove('qos-fullscreen');
    D.removeEventListener('keydown', this._esc, true);
    if (!windows.some(w => w.fs)) D.documentElement.classList.remove('qos-has-fullscreen');
    this.kick();
  }

  dispose() {
    if (this.instance && this.instance.dispose) { try { this.instance.dispose(); } catch (e) { console.error('[quarto-os]', e); } }
    this.emit('close');
    this.l = {};
    this.instance = null;
    this.seq = 0;
    if (QOS.lastTerminal === this) QOS.lastTerminal = recent(windows.filter(w => w !== this && w.app === 'terminal' && w.state !== 'closed'));
  }

  close() {
    if (this.state === 'closed') return;
    if (this.fs) this.exitFS();
    this.next();
    this.state = 'closed';
    if (!this.floating) {
      // inline: leave a "closed" bar so the document keeps its content
      if (this.app !== 'content') { this.dispose(); this.mounted = false; this.body.replaceChildren(); }
      const bar = this.closedBar = h('div', 'qos-closedbar');
      const b = btn('qos-reopen', 'Reopen');
      b.onclick = () => this.reopen();
      bar.append(icon(this.app), h('span', '', '<b>' + esc(this.title || this.def.title) + '</b> closed'), b);
      this.el.before(bar);
      this.el.classList.add('qos-hidden');
      return;
    }
    this.dispose();
    windows.splice(windows.indexOf(this), 1);
    if (this.ro) this.ro.disconnect();
    if (this.desk) { this.desk.minimized(this, false); this.desk.update(); }
    anim(this.el, [{ transform: 'none', opacity: 1 }, { transform: 'scale(.94)', opacity: 0 }], 160).then(() => this.el.remove());
  }

  reopen() {
    if (!this.closedBar) return;
    this.closedBar.remove();
    this.closedBar = null;
    this.el.classList.remove('qos-hidden', 'qos-collapsed');
    this.state = 'normal';
    if (!this.mounted) this.ready = new Promise(r => { this._ready = r; });
    anim(this.el, [{ transform: 'scale(.97)', opacity: 0 }, { transform: 'none', opacity: 1 }], 200);
    this.focus(true);
    this.kick();
  }

  mount() {
    if (this.mounted) return this.ready;
    this.mounted = true;
    const def = this.def, body = this.body, opts = this.opts;
    const done = inst => { this.instance = inst || {}; this._ready(this.instance); return this.instance; };
    const fail = err => this.fail(err);
    if (def.mount) { try { return Promise.resolve(def.mount(this, opts, QOS)).then(done, fail); } catch (err) { return fail(err); } }
    if (!def.module) return fail(new Error('Unknown app "' + this.app + '"'));
    body.classList.add('qos-app');
    const ph = h('div', 'qos-placeholder');
    ph.append(icon(this.app), h('div', '', 'Loading ' + esc(def.title) + '…'), h('div', 'qos-spinner'));
    body.appendChild(ph);
    const mo = new MutationObserver(rs => { if (rs.some(r => Array.from(r.addedNodes).some(n => n !== ph && n.nodeType === 1))) drop(); });
    const drop = () => { ph.remove(); mo.disconnect(); };
    return import(new URL(def.module, baseUrl || location.href).href).then(mod => {
      if (typeof mod.mount !== 'function') throw new Error(def.module + ' does not export mount()');
      mo.observe(body, { childList: true });
      return Promise.resolve(mod.mount(this, opts, QOS)).then(inst => { drop(); return done(inst); });
    }).catch(err => { drop(); return fail(err); });
  }

  fail(err) {
    console.error('[quarto-os] ' + this.app + ':', err);
    const box = h('div', 'qos-error');
    box.append(icon(this.app), h('div', 'qos-err-title', 'Couldn’t open ' + esc(this.def.title)), h('div', 'qos-err-msg', esc((err && err.message) || err)));
    this.body.appendChild(box);
    this._ready(null);
    return null;
  }
}

// content windows: media edge to edge, code flush, prose padded
function classify(win) {
  const b = win.body, kids = b.children, cl = b.classList;
  const media = b.querySelectorAll('img,video,iframe,svg,canvas,object');
  const txt = e => (e.textContent || '').replace(/\s+/g, '');
  cl.remove('qos-media', 'qos-code', 'qos-prose');
  if (media.length === 1 && txt(b) === $$('figcaption', b).map(txt).join('')) {
    cl.add('qos-media');
    const m = media[0], s = m.querySelector('source') || m;
    if (win.opts.fit) m.style.objectFit = win.opts.fit;
    const src = s.getAttribute('src') || s.getAttribute('data-src');
    if (src) win.autoTitle = decodeURIComponent(src.split(/[?#]/)[0].split('/').pop());
  } else if (kids.length === 1 && kids[0].matches('div.sourceCode, pre, .code-copy-outer-scaffold, .code-with-filename')) {
    cl.add('qos-code');
    const fn = b.querySelector('.code-with-filename-file');
    if (fn) { win.autoTitle = fn.textContent.trim(); fn.classList.add('qos-hidden'); }
  } else cl.add('qos-prose');
}

// == builtin apps
function mountContent(win, opts) {
  const c = opts.content;
  if (c != null) {
    if (typeof c === 'string') win.body.innerHTML = c; else win.body.appendChild(c);
    classify(win);
    if (!opts.title && win.autoTitle) win.setTitle(win.autoTitle);
  }
  return {};
}

// Sites that refuse to be shown in an iframe (X-Frame-Options / CSP frame-ancestors).
// A blocked frame can't be detected from the page, so known ones get a notice instead.
// Google's embed and publish-to-web URLs (Maps, Docs, Calendar) do allow embedding.
const NOEMBED = /(^|\.)(github\.com|google\.[a-z]+(\.[a-z]+)?)$/i;
function embedBlocked(u) {
  try {
    const url = new URL(u, location.href);
    return NOEMBED.test(url.hostname) && !/\/embed\b|\/pub(html)?\b|[?&]output=embed\b/.test(url.pathname + url.search);
  } catch (e) { return false; }
}

// == browser start page: bookmark tiles on a new (blank) page
// `quarto-os: browser: bookmarks:` replaces these (`false` or `[]` for a plain blank page).
// An entry is a URL, `[Name](url)`, or `{url, title}`; the title defaults to the domain.
const BOOKMARKS = [
  // learn & make
  { url: 'https://simson.io/quarto-os/docs/', title: 'Quarto OS Docs' },
  { url: 'https://www.wikipedia.org/', title: 'Wikipedia' },
  { url: 'https://learngitbranching.js.org/', title: 'Learn Git Branching' },
  { url: 'https://www.desmos.com/calculator', title: 'Desmos' },
  { url: 'https://excalidraw.com/', title: 'Excalidraw' },
  { url: 'https://ourworldindata.org/', title: 'Our World in Data' },
  // explore & play
  { url: 'https://www.visualcinnamon.com/', title: 'Visual Cinnamon' },
  { url: 'https://embed.windy.com/embed.html?type=map&location=coordinates&metricRain=default&metricTemp=default&metricWind=default&zoom=3&overlay=wind&product=ecmwf&level=surface&lat=36.598&lon=11.602&message=true', title: 'Windy' },
  { url: 'https://radio.garden/', title: 'Radio Garden' },
  { url: 'https://xkcd.com/', title: 'xkcd' },
  { url: 'https://lichess.org/tv/frame', title: 'Lichess TV' }
];
const domain = u => { try { return new URL(u, location.href).hostname.replace(/^www\./, ''); } catch (e) { return String(u); } };
function bookmarks(opts) {
  if (opts.bookmarks != null && !yes(opts.bookmarks)) return [];
  const list = config.browser && config.browser.bookmarks != null ? config.browser.bookmarks : BOOKMARKS;
  return (Array.isArray(list) ? list : []).map(b => {
    if (typeof b === 'string') {
      const m = /^\s*\[([^\]]*)\]\(([^)\s]+)\)\s*$/.exec(b);
      b = m ? { title: m[1], url: m[2] } : { url: b.trim() };
    }
    if (!b || !b.url) return null;
    let url = String(b.url).trim();
    if (!/^[a-z][\w+.-]*:|^[/.]/i.test(url)) url = 'https://' + url;
    return { url, title: String(b.title || b.name || domain(url)) };
  }).filter(Boolean);
}
// a soft wash of its own for every tile, seeded by its URL (colours and blur are in the CSS)
function tileArt(el, key) {
  let s = 2166136261;
  for (let i = 0; i < key.length; i++) s = Math.imul(s ^ key.charCodeAt(i), 16777619);
  const r = () => { s = Math.imul(s ^ (s >>> 15), 2246822507); s = Math.imul(s ^ (s >>> 13), 3266489909); s ^= s >>> 16; return (s >>> 0) / 4294967296; };
  const h1 = Math.round(r() * 360), h2 = Math.round(h1 + (r() < .5 ? -1 : 1) * (20 + r() * 30) + 360) % 360;
  const pct = () => Math.round(10 + r() * 80) + '%';
  [['--h1', h1], ['--h2', h2], ['--x1', pct()], ['--y1', pct()], ['--x2', pct()], ['--y2', pct()]].forEach(([k, v]) => el.style.setProperty(k, v));
}
function startPage(list, go) {
  const page = h('div', 'qos-start'), grid = h('div', 'qos-tiles');
  // two balanced rows (one for a few tiles); narrow windows wrap into more
  grid.style.setProperty('--cols', list.length <= 4 ? list.length : Math.ceil(list.length / 2));
  page.append(h('h3', '', 'Favourites'), grid);
  list.forEach(b => {
    const a = h('a', 'qos-tile');
    a.href = b.url; a.title = b.url;
    const art = h('span', 'qos-tile-art', esc(Array.from(b.title.trim())[0] || '?'));
    tileArt(art, b.url);
    art.setAttribute('aria-hidden', 'true');
    a.append(art, h('span', 'qos-tile-name', esc(b.title)));
    a.addEventListener('click', e => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button) return; // a new tab, as usual
      e.preventDefault();
      go(b.url);
    });
    grid.append(a);
  });
  return page;
}

// `controls=false` hides the toolbar (back, forward, reload, address, open in new tab).
// Back/forward walk the addresses this window navigated to, plus same-origin
// in-page navigations seen on load (cross-origin ones can't be observed).
function mountBrowser(win, opts) {
  const b = win.body;
  b.classList.add('qos-browser');
  const controls = opts.controls == null || yes(opts.controls);
  const bar = h('form', 'qos-urlbar',
    '<button type="button" data-nav="back" aria-label="Back" title="Back">‹</button>' +
    '<button type="button" data-nav="forward" aria-label="Forward" title="Forward">›</button>' +
    '<button type="button" data-nav="reload" aria-label="Reload" title="Reload">↻</button>' +
    '<input type="text" spellcheck="false" aria-label="Address" placeholder="Enter website address"><a target="_blank" rel="noopener" title="Open in new tab">↗</a>');
  const frame = h('iframe', 'qos-frame'), input = bar.querySelector('input'), link = bar.querySelector('a');
  const [back, fwd, reload] = bar.querySelectorAll('button');
  frame.setAttribute('credentialless', ''); // lets cross-origin pages load on cross-origin isolated pages (Chromium)
  frame.setAttribute('allow', 'fullscreen; clipboard-write');
  const notice = h('div', 'qos-noembed');
  notice.hidden = true;
  if (controls) b.append(bar); else b.classList.add('qos-nocontrols');
  b.append(frame, notice);
  const hist = [];
  let idx = -1;
  // a new page shows the bookmarks, if there are any
  const marks = bookmarks(opts);
  let start = null;
  const blank = u => !u || u === 'about:blank';
  const showStart = on => {
    if (on && !start) b.append(start = startPage(marks, u => go(u)));
    if (start) start.hidden = !on;
  };
  const show = u => {
    link.href = u;
    input.value = u === 'about:blank' ? '' : u;
    back.disabled = idx <= 0;
    fwd.disabled = idx >= hist.length - 1;
    if (!opts.title) { try { win.setTitle(new URL(u, location.href).host || (blank(u) && marks.length ? 'Start Page' : 'Browser')); } catch (e) { win.setTitle(u); } }
  };
  const load = u => {
    const blocked = embedBlocked(u), home = blank(u) && marks.length > 0;
    frame.hidden = blocked || home;
    notice.hidden = !blocked;
    showStart(home);
    if (blocked) {
      const host = new URL(u, location.href).hostname.replace(/^www\./, '');
      notice.innerHTML = '<p><b>' + esc(host) + '</b> can’t be shown here: the site doesn’t allow being embedded in other pages.</p>';
      const a = h('a', '', 'Open in new tab ↗');
      a.href = u; a.target = '_blank'; a.rel = 'noopener';
      notice.append(a);
      return;
    }
    // replace() keeps these navigations out of the host page's history
    try { if (frame.contentWindow && frame.src) { frame.contentWindow.location.replace(new URL(u, location.href).href); return; } } catch (e) { /* fall back to src */ }
    frame.src = u;
  };
  const go = u => {
    u = String(u || '').trim() || 'about:blank';
    if (!/^[a-z][\w+.-]*:|^[/.]/i.test(u)) u = 'https://' + u;
    else if (/^[/.]/.test(u)) u = new URL(u, location.href).href; // page-relative: show where it goes
    hist.splice(idx + 1, Infinity, u);
    idx = hist.length - 1;
    load(u);
    show(u);
  };
  const step = d => {
    const i = idx + d;
    if (i < 0 || i >= hist.length) return;
    idx = i;
    load(hist[i]);
    show(hist[i]);
  };
  frame.addEventListener('load', () => {
    let u;
    try { u = frame.contentWindow.location.href; } catch (e) { return; } // cross-origin
    // same-origin pages name the window, as a browser's tab would
    const named = () => { try { const t = frame.contentDocument.title; if (t && !opts.title) win.setTitle(t); } catch (e) { /* ignore */ } };
    if (!u || u === 'about:blank' || u === new URL(hist[idx] || 'about:blank', location.href).href) return named();
    hist.splice(idx + 1, Infinity, u);
    idx = hist.length - 1;
    show(u);
    named();
  });
  bar.addEventListener('submit', e => { e.preventDefault(); go(input.value); });
  back.onclick = () => step(-1);
  fwd.onclick = () => step(1);
  const again = () => { if (!notice.hidden) return; const s = hist[idx] || frame.src; frame.src = 'about:blank'; setTimeout(() => { frame.src = s; }, 30); };
  reload.onclick = again;
  go(opts.url);
  const menus = {
    File: () => [{ label: 'Open in New Tab', disabled: !hist[idx] || hist[idx] === 'about:blank', action: () => W.open(hist[idx], '_blank', 'noopener') }],
    Go: () => [{ label: 'Back', disabled: idx <= 0, action: () => step(-1) }, { label: 'Forward', disabled: idx >= hist.length - 1, action: () => step(1) },
      { label: 'Reload', action: again }].concat(marks.length ? [{ label: 'Start Page', action: () => go('') }] : [],
      controls ? ['-', { label: 'Open Location…', action: () => { input.focus(); input.select(); } }] : [])
  };
  const focus = () => {
    if (controls) input.focus();
    else if (start && !start.hidden) { const t = start.querySelector('a'); if (t) t.focus(); }
    else (notice.hidden ? frame : notice.querySelector('a')).focus();
  };
  return { navigate: go, back: () => step(-1), forward: () => step(1), menus, focus };
}

// == desktop
const LOGO = '<svg viewBox="0 0 16 16"><path d="M8 1.2c.5 3.4 2.4 5.3 5.8 5.8-3.4.5-5.3 2.4-5.8 5.8-.5-3.4-2.4-5.3-5.8-5.8C5.6 6.5 7.5 4.6 8 1.2z"/><circle cx="13" cy="13" r="1.6"/></svg>';

// The About panel is an ordinary window on this desktop (one per desktop).
// Calls are chained, so a quick double click still opens a single window.
function showAbout(desk) {
  return desk.about = Promise.resolve(desk.about).catch(() => null).then(cur => {
    if (alive(cur)) {
      if (cur.state === 'minimized') cur.restore();
      cur.focus();
      return cur;
    }
    const panel = h('div', 'qos-about');
    const mark = h('div', 'qos-about-logo', LOGO);
    mark.setAttribute('aria-hidden', 'true');
    const versions = h('dl', 'qos-about-versions');
    const row = (name, version) => versions.append(h('dt', '', esc(name)), h('dd', '', esc(version)));
    row('Quarto OS', QOS.version);
    const generator = D.querySelector('meta[name="generator"]');
    if (generator && /^quarto-/i.test(generator.content)) row('Quarto', generator.content.replace(/^quarto-/i, ''));
    panel.append(mark, h('h2', '', 'Quarto OS'), h('p', '', 'A desktop for your documents. Real Linux apps, running in your browser.'), versions,
      h('p', '', '<a href="https://github.com/jansim/quarto-os" target="_blank" rel="noopener">Source &amp; documentation ↗</a>'));
    // Reading version metadata never boots the VM or loads an editor or terminal.
    import(baseUrl + 'apps/versions.js').then(v => {
      row('unkernel', v.UNKERNEL_VERSION);
      row('Monaco Editor', config.cdn && config.cdn.monaco ? 'Custom build' : v.MONACO_VERSION);
      row('xterm.js', v.XTERM_VERSION);
    }).catch(() => row('Component versions', 'Unavailable'));
    const width = 340;
    const opts = { target: desk.el, title: 'About Quarto OS', content: panel, width,
      x: Math.max(0, Math.round((desk.host.el.clientWidth - width) / 2)), y: 24 };
    if (desk.el.classList.contains('qos-desk-dark')) opts.theme = 'dark';
    return open('content', opts);
  });
}

class Desktop {
  constructor(el) {
    const o = this.opts = opt(el);
    this.el = el;
    el.qosDesk = this;
    el.classList.add('qos-ready');
    el.style.height = px(o.height || '480px');
    if (o.width) el.style.width = px(o.width);
    // image paths are relative to the page
    if (o.wallpaper) el.style.setProperty('--qos-wallpaper', /gradient\(|^#|^rgb|^hsl|^var\(/.test(o.wallpaper) ? o.wallpaper : 'url("' + new URL(o.wallpaper, D.baseURI).href + '") center / cover no-repeat');
    if ((o.theme || config.theme) === 'dark') el.classList.add('qos-desk-dark');
    const screen = h('div', 'qos-screen');
    // shortcuts line up in a column of desktop icons (left, or `shortcuts="right"`)
    const scs = $$('.qos-shortcut', el).filter(s => !s.closest('.qos-window'));
    if (scs.length || o.folder) {
      const box = this.scBox = h('div', 'qos-shortcuts' + (o.shortcuts === 'right' ? ' qos-sc-right' : ''));
      scs.forEach(s => {
        const p = s.parentNode;
        box.appendChild(s);
        if (p !== el && !p.children.length && !p.textContent.trim()) p.remove();
      });
      screen.appendChild(box);
    }
    const kids = Array.from(el.children), extra = h('div', 'qos-desk-content');
    kids.forEach(k => { if (!k.classList.contains('qos-window')) extra.appendChild(k); });
    if (extra.firstChild) screen.appendChild(extra);
    if (o.menubar == null || yes(o.menubar)) {
      this.menubar = h('div', 'qos-menubar', '<button type="button" class="qos-mb-logo" aria-label="About Quarto OS" title="About Quarto OS">' + LOGO + '</button><b class="qos-mb-app"></b><span class="qos-mb-menus"></span>' +
        '<span class="qos-mb-right"><span class="qos-mb-clock"></span></span>');
      this.menubar.querySelector('.qos-mb-logo').addEventListener('click', () => showAbout(this));
      wireMenus(this);
      el.appendChild(this.menubar);
    } else el.classList.add('qos-nomenubar');
    el.appendChild(screen);
    this.host = { type: 'desktop', el: screen, desk: this };
    if (W.ResizeObserver) new ResizeObserver(() => this.wins().forEach(w => w.fit())).observe(screen);
    this.dock();
    kids.forEach(k => { if (k.classList.contains('qos-window')) new Win(k, opt(k), this.host); });
    desktops.push(this);
    const ws = this.wins().filter(w => w.state !== 'minimized');
    if (ws.length) ws[ws.length - 1].front(); // the last window in source order is in front
    this.update();
    tick();
  }

  wins() { return windows.filter(w => w.desk === this && w.state !== 'closed'); }

  dock() {
    const list = this.dockList = (this.opts.dock == null ? 'terminal,vscode,explorer,browser' : this.opts.dock).split(/[\s,]+/).filter(Boolean);
    if (!list.length) { this.el.classList.add('qos-nodock'); return; }
    const dock = this.dockEl = h('div', 'qos-dock'), box = h('div', 'qos-dock-apps');
    this.minBox = h('div', 'qos-dock-min');
    this.items = {};
    list.forEach(a => {
      const t = apps[a] ? apps[a].title : a, it = this.items[a] = btn('qos-dock-item');
      it.setAttribute('aria-label', 'Open ' + t);
      it.append(icon(a), h('span', 'qos-tip', esc(t)), h('span', 'qos-dot'));
      it.addEventListener('click', () => {
        anim(it.firstChild, [{ transform: 'none' }, { transform: 'translateY(-22%)' }, { transform: 'none' }], 420);
        open(a, { target: this.el });
      });
      box.appendChild(it);
    });
    dock.append(box, h('div', 'qos-dock-sep'), this.minBox);
    this.el.appendChild(dock);
    // magnification
    const items = () => $$('.qos-dock-item', dock);
    dock.addEventListener('pointermove', e => {
      if (reduced() || e.pointerType === 'touch') return;
      const s = Reveal() && dock.closest('.reveal .slides') ? Reveal().getScale() : 1;
      items().forEach(it => {
        const r = it.getBoundingClientRect(), k = Math.max(0, 1 - Math.abs(e.clientX - r.left - r.width / 2) / s / (it.offsetHeight * 2.6));
        it.style.setProperty('--qos-mag', (1 + 0.55 * (1 - Math.cos(k * Math.PI)) / 2).toFixed(3));
      });
    });
    dock.addEventListener('pointerleave', () => items().forEach(it => it.style.removeProperty('--qos-mag')));
  }

  tile(win) { return this.minBox ? this.minBox.querySelector('[data-win="' + win.id + '"]') : null; }

  // add / remove the dock tile of a minimized window
  minimized(win, add) {
    let t = this.tile(win);
    if (add && !t && this.minBox) {
      t = btn('qos-dock-item qos-dock-mini');
      t.dataset.win = win.id;
      t.setAttribute('aria-label', 'Restore ' + (win.title || win.def.title));
      t.append(icon(win.app), h('span', 'qos-tip', esc(win.title || win.def.title)));
      t.addEventListener('click', () => win.restore());
      this.minBox.appendChild(t);
    } else if (!add && t) t.remove();
    this.update();
    return t;
  }

  update() {
    const ws = this.wins(), f = focused && focused.desk === this && focused.state !== 'minimized' ? focused : null;
    Object.keys(this.items || {}).forEach(a => this.items[a].classList.toggle('qos-running', ws.some(w => w.app === a)));
    if (this.menubar) {
      this.menubar.querySelector('.qos-mb-app').textContent = f && f.app !== 'content' ? f.def.title : this.opts.title || 'Desktop';
      const ms = this.menus = menusFor(this, f), key = ms.map(m => m[0]).join();
      if (key !== this.menuKey) {
        this.menuKey = key;
        this.menubar.querySelector('.qos-mb-menus').replaceChildren(...ms.map(([name]) => { const b = btn('qos-mb-menu', esc(name)); b.dataset.menu = name; return b; }));
      }
    }
    if (this.dockEl) this.dockEl.classList.toggle('qos-has-min', this.minBox.children.length > 0);
  }
}

// == menubar menus: File and Window for every window, plus the menus its app offers
// (an app instance's `menus`: {Name: () => items}, items as apps/common.js showMenu takes them).
// The menus themselves are drawn by apps/common.js, loaded on the first click.
const NEW_IN = a => apps[a] && a !== 'content' && !apps[a].single;
function menusFor(desk, w) {
  const switchTo = () => desk.wins().map(x => ({ label: x.title || x.def.title, action: () => x.state === 'minimized' ? x.restore() : x.focus() }));
  const fresh = (a, label) => ({ label, action: () => open(a, { target: desk.el }) });
  if (!w) return [['File', () => (desk.dockList || []).filter(NEW_IN).map(a => fresh(a, 'New ' + apps[a].title + ' Window'))], ['Window', switchTo]];
  const own = (w.instance && w.instance.menus) || {};
  return [
    ['File', () => [NEW_IN(w.app) && fresh(w.app, 'New Window'), '-', ...(own.File ? own.File() : []), '-', { label: 'Close Window', action: () => w.close() }]],
    ...Object.keys(own).filter(k => k !== 'File').map(k => [k, own[k]]),
    ['Window', () => [{ label: 'Minimize', action: () => w.minimize() }, { label: w.state === 'maximized' ? 'Unzoom' : 'Zoom', action: () => w.maximize() }, '-', ...switchTo()]]
  ];
}
let menuLib = null, menuOpen = null, menuWas;
function wireMenus(desk) {
  const box = desk.menubar.querySelector('.qos-mb-menus');
  const show = b => {
    const m = (desk.menus || []).find(x => x[0] === b.dataset.menu);
    if (!m) return;
    menuLib = menuLib || import(baseUrl + 'apps/common.js').then(c => c.loadAppCSS(QOS).then(() => c));
    menuLib.then(c => {
      const r = b.getBoundingClientRect();
      b.classList.add('qos-mb-open');
      const el = c.showMenu(r.left, r.bottom + 1, m[1](), { dark: desk.el.classList.contains('qos-desk-dark') });
      menuOpen = { b, el };
      new MutationObserver((_, o) => { if (!el.isConnected) { b.classList.remove('qos-mb-open'); o.disconnect(); } }).observe(el.parentNode, { childList: true });
    }).catch(err => warn('menu: ' + err.message));
  };
  const isOpen = () => menuOpen && menuOpen.el.isConnected;
  // an open menu closes on any pointerdown outside it: a click on its own title then only closes it
  if (menuWas === undefined) W.addEventListener('pointerdown', () => { menuWas = isOpen() ? menuOpen.b : null; }, true);
  menuWas = null;
  box.addEventListener('click', e => { const b = e.target.closest('.qos-mb-menu'); if (b && menuWas !== b) show(b); menuWas = null; });
  box.addEventListener('pointerover', e => { const b = e.target.closest('.qos-mb-menu'); if (b && isOpen() && menuOpen.b !== b && box.contains(menuOpen.b)) show(b); });
}

let clock = 0;
function tick() {
  const s = new Date().toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).replace(/,/g, '');
  $$('.qos-mb-clock').forEach(c => { c.textContent = s; });
  if (!clock) clock = setInterval(tick, 15000);
}

// == open() and target resolution
function hostFor(target, origin) {
  if (origin instanceof Win) origin = origin.el;
  if (target instanceof Win) { origin = target.el; target = null; }
  if (typeof target === 'string' && target) {
    const t = D.getElementById(target.replace(/^#/, ''));
    if (!t) warn('no element #' + target);
    target = t;
  }
  if (target && target.nodeType === 1) {
    if (target.qosDesk) return target.qosDesk.host;
    if (slideOf(target) === target) return { type: 'slide', el: target };
    origin = target;
  }
  if (origin) {
    const dk = origin.closest('.qos-desktop'), w = origin.closest('.qos-window');
    if (dk && dk.qosDesk) return dk.qosDesk.host;
    if (w && w.qosWin && w.qosWin.host.type === 'overlay') return w.qosWin.host;
    const s = slideOf(origin);
    if (s) {
      // floating in that slide (or in the slide's only desktop)
      const here = desktops.filter(d => slideOf(d.el) === s);
      return here.length === 1 ? here[0].host : { type: 'slide', el: s };
    }
  }
  if (desktops.length === 1) return desktops[0].host;
  if (!overlay || !overlay.isConnected) D.body.appendChild(overlay = h('div', 'qos-overlay'));
  return { type: 'overlay', el: overlay };
}

function open(app, opts) {
  opts = Object.assign({}, opts, { app: app || (opts && opts.app) || 'content' });
  const host = hostFor(opts.target, opts.origin);
  delete opts.target; delete opts.origin;
  const el = h('div');
  if (opts.id) { el.id = opts.id; delete opts.id; }
  host.el.appendChild(el);
  const win = new Win(el, opts, host);
  anim(el, [{ transform: 'scale(.94)', opacity: 0 }, { transform: 'none', opacity: 1 }], 200);
  win.focus(true);
  if (host.desk && !inView(host.desk.el)) scrollTo(host.desk.el, 'nearest');
  return Promise.resolve(win.mount()).then(() => { win.focus(); return win; });
}

// == launchers, links and desktop shortcuts
// All three open an app with window attributes. `app` follows from what is given:
// `file` → the editor, a link's URL (or `url`) → the browser, `path` → files, else a terminal.
function launchOpts(el) {
  const o = opt(el);
  if (o.url == null && el.matches('a[href]')) o.url = el.href;
  return launchDefaults(o);
}
function launchDefaults(o) {
  if (!o.app) o.app = o.file != null ? 'vscode' : o.url ? 'browser' : o.path != null ? 'explorer' : 'terminal';
  if (o.file != null && o.app === 'vscode') {
    // a file of the VM: `~/…` or absolute, else relative to `folder` (or to ~)
    let f = String(o.file);
    if (!/^[~/]/.test(f) && o.folder == null) f = '~/' + f;
    const i = f.lastIndexOf('/');
    if (o.folder == null && i > 0) o.folder = f.slice(0, i);
    if (o.open == null) o.open = f;
  }
  return o;
}

// The icon says what opens: a file by its type, a web page, a folder, else the app.
function launchIcon(o) {
  const i = o.icon;
  if (i) return apps[i] ? svgUrl(apps[i].icon) : new URL(i, D.baseURI).href;
  if (o.file != null && o.app === 'vscode') return svgUrl(fileIcon(o.file));
  if (o.url && o.app === 'browser') return svgUrl(WEBPAGE);
  if (o.path != null && o.app === 'explorer') return svgUrl(FOLDER);
  return svgUrl((apps[o.app] || apps.content).icon);
}

// `window=ID`: reuse that window if it is open (a browser goes to the URL, the editor
// opens the file, files goes to the path, a terminal or console runs `run`);
// otherwise open a new window with that id.
function launch(o, origin) {
  o = Object.assign({}, o);
  const id = o.window ? String(o.window).replace(/^#/, '') : '';
  delete o.window;
  const t = id && D.getElementById(id), w = t && t.qosWin;
  if (w && (alive(w) || w.closedBar)) {
    if (w.state === 'minimized' || w.state === 'collapsed' || w.closedBar) w.restore();
    if (!w.floating && !inView(w.el)) scrollTo(w.el, 'center');
    w.focus();
    w.mount();
    return w.ready.then(inst => {
      if (!inst) return w;
      if (o.url && inst.navigate && w.app === 'browser') inst.navigate(o.url);
      else if (o.open && inst.openFile) String(o.open).split(',').map(f => f.trim()).filter(Boolean).forEach(f => inst.openFile(f));
      else if (o.path != null && inst.navigate) inst.navigate(o.path);
      else if (o.run && inst.run) inst.run(o.run);
      return w;
    });
  }
  if (t && !w) warn('#' + id + ' is not a window');
  else if (id) o.id = id;
  return open(o.app, Object.assign(o, { origin }));
}

// a shortcut: an icon above its label (on a desktop, in its icon column)
function setupShortcut(el) {
  if (el.querySelector(':scope > .qos-sc-label')) return;
  const label = h('span', 'qos-sc-label'), img = h('img', 'qos-sc-icon');
  while (el.firstChild) label.appendChild(el.firstChild);
  img.alt = ''; img.draggable = false;
  img.src = launchIcon(launchOpts(el));
  if (!el.title) el.title = label.textContent.trim();
  el.append(img, label);
  if (el.matches('a')) el.draggable = false;
}

function syncDesktop(desk, v) {
  if (desk.synced) return;
  desk.synced = import(baseUrl + 'apps/desktop-sync.js').then(m => m.sync(desk, v, QOS))
    .catch(err => { desk.synced = null; warn('desktop sync: ' + err.message); });
}

// a shortcut made in script (the desktop sync adds the VM's files this way)
function makeShortcut(opts, label) {
  const b = btn('qos-shortcut');
  b.setAttribute('data-qos-opts', JSON.stringify(opts));
  b.textContent = label;
  setupShortcut(b);
  return b;
}

// a folder of shortcuts (`.os-folder`): a folder icon that opens a window listing them
function setupFolder(el) {
  const o = opt(el), title = o.title || 'Folder';
  const items = h('div', 'qos-folder-items');
  $$('.qos-shortcut', el).forEach(sc => { setupShortcut(sc); items.appendChild(sc); });
  const b = btn('qos-shortcut qos-folder-sc');
  if (el.id) b.id = el.id;
  const img = h('img', 'qos-sc-icon');
  img.alt = ''; img.draggable = false;
  img.src = o.icon ? launchIcon({ icon: o.icon }) : svgUrl(FOLDER);
  b.title = title;
  b.append(img, h('span', 'qos-sc-label', esc(title)));
  b.qosFolder = { title, items, opts: o, win: null };
  el.replaceWith(b);
}

function openFolder(b) {
  const f = b.qosFolder;
  f.win = Promise.resolve(f.win).catch(() => null).then(w => {
    if (alive(w)) {
      if (w.state === 'minimized') w.restore();
      w.focus();
      return w;
    }
    const opts = { title: f.title, content: f.items, origin: b, width: f.opts.width || 420 };
    ['x', 'y', 'height', 'theme'].forEach(k => { if (f.opts[k] != null) opts[k] = f.opts[k]; });
    return open('content', opts).then(nw => { nw.body.classList.add('qos-folder-body'); return nw; });
  });
  return f.win;
}

// == run snippets
function run(text, target, origin, lang) {
  text = String(text == null ? '' : text).replace(/\s+$/, '');
  origin = origin || (Reveal() && Reveal().getCurrentSlide && Reveal().getCurrentSlide());
  let win = null, host;
  // R / Python snippets go to a console of that language when there is one
  const con = lang && apps[lang] && apps[lang].console ? lang : null;
  const consoles = con ? windows.filter(w => w.app === con && w.state !== 'closed') : [];
  if (target) {
    const t = D.getElementById(String(target).replace(/^#/, ''));
    if (t && t.qosWin) win = t.qosWin;
    else if (t && t.qosDesk) host = t;
    else warn('run target not found: ' + target);
  }
  if (!win && !host && consoles.length) {
    const s = slideOf(origin), here = s ? consoles.filter(w => slideOf(w.el) === s) : consoles;
    win = recent(here) || here[here.length - 1] || null;
  }
  if (!win && !host) {
    // last focused terminal (in a slide: of that slide), else the only one
    const terms = windows.filter(w => w.app === 'terminal' && w.state !== 'closed');
    const s = slideOf(origin), lt = alive(QOS.lastTerminal) ? QOS.lastTerminal : recent(terms);
    if (s) { const here = terms.filter(w => slideOf(w.el) === s); win = here.includes(lt) ? lt : here[here.length - 1]; }
    else win = lt || (terms.length === 1 ? terms[0] : null);
  }
  const go = w => {
    if (w.state === 'minimized' || w.state === 'collapsed' || w.closedBar) w.restore();
    if (!w.floating && !inView(w.el)) scrollTo(w.el, 'center');
    w.focus();
    w.mount();
    return w.ready.then(inst => {
      if (inst && inst.run) inst.run(text); else warn('window ' + w.id + ' cannot run commands');
      return w;
    });
  };
  if (win) return go(win);
  // with nowhere to run it, R / Python code opens a console rather than a shell
  const app = con && !windows.some(w => w.app === 'terminal' && w.state !== 'closed') ? con : 'terminal';
  return open(app, { target: host, origin }).then(go);
}

// the language of a run snippet (`r`, `python`), from its highlighting classes
const LANG = { r: 'r', python: 'python', py: 'python', pycon: 'python' };
const langOf = el => {
  for (const e of [el, el.querySelector && el.querySelector('pre, code')]) if (e) for (const c of e.classList) if (LANG[c]) return LANG[c];
  return null;
};

function setupRun(el) {
  const lang = langOf(el), where = lang ? 'Run in ' + apps[lang].title : 'Run in terminal';
  if (el.matches('code')) { el.setAttribute('role', 'button'); el.tabIndex = 0; el.title = where; return; }
  const pre = el.matches('pre') ? el : el.querySelector('pre');
  if (!pre) return;
  const wrap = pre.closest('.code-copy-outer-scaffold') || pre.closest('div.sourceCode') || pre.parentNode;
  const b = btn('qos-runbtn', 'Run <svg viewBox="0 0 10 10"><path d="M2.5 1.5v7l6-3.5z"/></svg>');
  b.title = where;
  wrap.classList.add('qos-run-wrap');
  wrap.appendChild(b);
}

const runTarget = el => { const t = el.closest('[data-qos-target]'); return t && t.getAttribute('data-qos-target'); };
const flash = el => { el.classList.remove('qos-flash'); void el.offsetWidth; el.classList.add('qos-flash'); };

// == loaders & VM
const loaded = {};
let amd = 0, amdSaved;
function load(url, make) {
  url = new URL(url, baseUrl || location.href).href;
  return loaded[url] || (loaded[url] = new Promise((res, rej) => {
    const e = make(url);
    e.onload = () => res(e);
    e.onerror = () => { delete loaded[url]; rej(new Error('Failed to load ' + url)); };
    D.head.appendChild(e);
  }));
}
// hides window.define while loading (UMD vs Monaco's AMD loader)
const loadScript = url => load(url, u => {
  const s = D.createElement('script');
  s.src = u; s.async = true;
  if (!amd++) { amdSaved = W.define; W.define = undefined; }
  s.addEventListener('load', fin); s.addEventListener('error', fin);
  return s;
});
function fin() { if (!--amd && W.define === undefined && amdSaved !== undefined) W.define = amdSaved; }
const loadCSS = url => load(url, u => { const l = D.createElement('link'); l.rel = 'stylesheet'; l.href = u; return l; });

let vmP = null;
function vm() {
  if (vmP) return vmP;
  vmP = import(baseUrl + 'vm/vm.js').then(m => m.createVM(config.vm || {}, { baseUrl }));
  vmP.then(v => v.on('plot', p => addPlot(v, p)), () => {});
  // desktops with `folder` mirror that VM folder (~/Desktop), once something has booted the VM
  // (a nice-to-have: it waits until the machine has settled and never boots it by itself)
  vmP.then(v => v.ready.then(() => setTimeout(() => desktops.forEach(d => { if (d.opts.folder) syncDesktop(d, v); }), 1500)), () => {});
  // Boot progress is shown inside each app window (terminal, editor, explorer).
  vmP.catch(() => { vmP = null; });
  return vmP;
}

// == plots: R and matplotlib figures from the VM (see vm/plots.js), shown by `plot` windows
const plots = {
  list: [], l: new Set(),
  on(cb) { this.l.add(cb); return () => this.l.delete(cb); },
  clear() { this.list.splice(0).forEach(p => URL.revokeObjectURL(p.url)); this.l.forEach(f => f(null)); }
};
let plotWin = null;
function addPlot(v, p) {
  v.readFile(p.path).then(data => {
    v.remove(p.path).catch(() => {});
    const item = { id: p.id, lang: p.lang, scale: p.scale, url: URL.createObjectURL(new Blob([data], { type: 'image/png' })) };
    const i = plots.list.findIndex(x => x.id === p.id);
    if (i >= 0) { URL.revokeObjectURL(plots.list[i].url); plots.list[i] = item; } else plots.list.push(item);
    plots.l.forEach(f => f(item));
    showPlots();
  }, err => warn('plot: ' + err.message));
}
// the most recent plot window on the page (brought back and focused if it was put away),
// else a new one in the upper centre of where you work, which takes the focus
function showPlots() {
  const mine = windows.filter(w => w.app === 'plot' && (w.state !== 'closed' || w.closedBar));
  const w = recent(mine) || mine[0];
  if (w) {
    if (w.state === 'minimized' || w.state === 'collapsed' || w.closedBar) w.restore();
    w.mount();
    return;
  }
  if (plotWin) return;
  const near = alive(focused) ? focused : recent(windows.filter(x => x.def.vm && x.state !== 'closed'));
  plotWin = open('plot', { origin: near ? near.el : null }).finally(() => { plotWin = null; });
}

// == init
// the Lua filter can't see shortcodes: check the DOM too
function pageUsesVM() {
  const vmApp = a => !!(apps[a] && apps[a].vm);
  return !!D.querySelector('.qos-run') ||
    $$('.qos-window').some(e => vmApp(opt(e).app)) ||
    $$('.qos-launch, .qos-link, .qos-shortcut:not(.qos-folder-sc)').some(e => { const o = launchOpts(e); return !yes(o.external) && vmApp(o.app); }) ||
    $$('.qos-desktop').some(e => (opt(e).dock == null ? 'terminal' : opt(e).dock).split(/[\s,]+/).some(vmApp));
}

function initWindow(el) {
  if (el.qosWin) return;
  const o = opt(el);
  let host = { type: 'inline', el: el.parentNode };
  if (yes(o.float) || o.x != null || o.y != null) {
    const s = slideOf(el);
    if (s) host = { type: 'slide', el: s };
    else {
      // floats over the document near where it was written
      const a = h('div', 'qos-anchor');
      el.before(a);
      host = { type: 'anchor', el: a };
    }
  }
  new Win(el, o, host);
}

const refresh = () => windows.forEach(w => w.kick());

function init() {
  const c = D.getElementById('quarto-os-config');
  try { config = QOS.config = c ? JSON.parse(c.textContent || '{}') : {}; } catch (e) { console.error('[quarto-os] bad config', e); }
  if (!config.usesVM && pageUsesVM()) config.usesVM = true;
  if (W.IntersectionObserver) {
    io = new IntersectionObserver(es => es.forEach(e => {
      const w = e.target.qosWin;
      if (w && e.isIntersecting) { w.near = true; io.unobserve(e.target); w.kick(); }
    }), { rootMargin: '300px' });
  }
  $$('.qos-folder').forEach(setupFolder);
  $$('.qos-desktop').forEach(el => new Desktop(el));
  $$('.qos-window').forEach(initWindow);
  $$('.qos-run').forEach(setupRun);
  $$('.qos-launch, .qos-link').forEach(l => l.style.setProperty('--qos-launch-icon', 'url("' + launchIcon(launchOpts(l)) + '")'));
  $$('.qos-shortcut').forEach(setupShortcut);

  D.addEventListener('click', e => {
    const l = e.target.closest('.qos-launch, .qos-link, .qos-shortcut'), rb = e.target.closest('.qos-runbtn'), rc = e.target.closest('code.qos-run');
    if (l && l.qosFolder) { openFolder(l).catch(err => console.error('[quarto-os]', err)); return; }
    if (l) {
      const o = launchOpts(l), a = l.matches('a[href]');
      if (yes(o.external)) { if (!a && o.url) W.open(o.url, '_blank', 'noopener'); return; }
      if (a && (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)) return; // a new tab, as usual
      e.preventDefault();
      launch(o, l).catch(err => console.error('[quarto-os]', err));
    } else if (rb) {
      const pre = rb.parentNode.querySelector('pre');
      flash(rb.parentNode);
      run(pre.textContent, runTarget(pre), rb, langOf(pre.closest('.qos-run') || pre));
    } else if (rc && !rc.closest('pre')) { flash(rc); run(rc.textContent, runTarget(rc), rc, langOf(rc)); }
  });
  D.addEventListener('keydown', e => {
    const rc = e.target.closest && e.target.closest('code.qos-run');
    if (rc && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); run(rc.textContent, runTarget(rc), rc, langOf(rc)); }
  });

  const R = Reveal();
  if (R && R.on) {
    ['ready', 'slidechanged', 'resize', 'overviewhidden'].forEach(ev => R.on(ev, () => setTimeout(refresh, 30)));
    R.on('slidechanged', () => windows.forEach(w => { if (w.fs && !w.isVisible()) w.exitFS(); }));
  }
  // clicks inside an iframe never reach the page; the page only sees itself lose focus to it
  W.addEventListener('blur', () => setTimeout(() => {
    const a = D.activeElement, w = a && a.tagName === 'IFRAME' && a.closest('.qos-window');
    if (w && w.qosWin && w.qosWin !== focused) w.qosWin.focus(true);
  }));
  W.addEventListener('load', refresh);
  W.addEventListener('resize', () => windows.forEach(w => { if (w.host.type === 'overlay') w.fit(); }));
  if (config.vm && config.vm.autoboot) vm().catch(err => console.error('[quarto-os] VM', err));
  D.dispatchEvent(new CustomEvent('quarto-os:ready', { detail: QOS }));
}

const QOS = W.QuartoOS = {
  version: '0.3.1',
  config, baseUrl, apps, windows, desktops,
  lastTerminal: null,
  open, vm, loadScript, loadCSS, plots,
  launch: (opts, origin) => launch(launchDefaults(Object.assign({}, opts)), origin),
  fileIcon: name => svgUrl(fileIcon(name)),
  _ui: { makeShortcut, launchOpts, openFolder },
  run: (text, target, lang) => run(text, target, null, lang),
  icon: app => svgUrl((apps[app] || apps.content).icon),
  Win
};

if (D.readyState === 'loading') D.addEventListener('DOMContentLoaded', init); else init();
})();
