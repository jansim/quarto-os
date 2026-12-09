// Quarto OS — Plots window (app `plot`): the R and matplotlib plots made in the VM
// (see vm/plots.js), newest first shown, with the earlier ones a click away.
// The core keeps the plots (QuartoOS.plots) and opens this window when one arrives.

import { h, mountRoot, loadAppCSS } from './common.js';

const svg = d => `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${d}"/></svg>`;
const LANG = { r: 'R', python: 'Python' };

/** App contract: the Plots window. */
export async function mount(win, opts = {}, os = window.QuartoOS) {
  await loadAppCSS(os);
  const store = os.plots;
  const root = mountRoot(win, 'qos-plot');
  const btn = (title, icon, onclick) => h('button', { type: 'button', title, 'aria-label': title, html: svg(icon), onclick });
  const prev = btn('Previous plot', 'M10 3L5 8l5 5', () => go(at - 1));
  const next = btn('Next plot', 'M6 3l5 5-5 5', () => go(at + 1));
  const count = h('span.qp-count'), lang = h('span.qp-lang');
  const save = btn('Save plot', 'M8 2.5v8M4.5 7L8 10.5 11.5 7M3 13.5h10', () => {
    const p = store.list[at];
    if (p) h('a', { href: p.url, download: `${p.id}.png` }).click();
  });
  const clear = btn('Clear all plots', 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 9h5.6l.7-9', () => store.clear());
  const img = h('img', { alt: 'Plot' });
  const empty = h('div.qp-empty', { html: 'No plots yet.<br>Plots made in R or Python show up here.' });
  const view = h('div.qp-view', null, empty);
  root.append(h('div.qp-bar', null, prev, count, next, lang, h('span.qp-spacer'), save, clear), view);
  if (!opts.title) win.setTitle('Plots');

  let at = store.list.length - 1;
  function go(i) {
    at = Math.max(-1, Math.min(i, store.list.length - 1));
    if (at < 0 && store.list.length) at = 0;
    render();
  }
  function render() {
    const p = store.list[at], n = store.list.length;
    if (p) {
      img.src = p.url;
      img.onload = () => { // shown at its size in CSS pixels, or smaller
        const s = p.scale || 1;
        img.style.maxWidth = `min(100%, ${img.naturalWidth / s}px)`;
        img.style.maxHeight = `min(100%, ${img.naturalHeight / s}px)`;
      };
      view.replaceChildren(img);
    } else view.replaceChildren(empty);
    count.textContent = n ? `${at + 1} / ${n}` : '';
    lang.textContent = p ? LANG[p.lang] || '' : '';
    prev.disabled = at <= 0;
    next.disabled = at >= n - 1;
    save.disabled = clear.disabled = !p;
  }
  // a new plot (or a new version of one) comes into view
  const off = store.on(p => go(p ? store.list.indexOf(p) : -1));
  root.tabIndex = -1;
  root.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(at - 1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); go(at + 1); }
  });
  render();

  return {
    focus: () => root.focus({ preventScroll: true }),
    show: go,
    menus: {
      File: () => [{ label: 'Save Plot', disabled: save.disabled, action: () => save.click() }, { label: 'Clear All Plots', disabled: clear.disabled, action: () => clear.click() }],
      View: () => [{ label: 'Previous Plot', kbd: '←', disabled: prev.disabled, action: () => go(at - 1) }, { label: 'Next Plot', kbd: '→', disabled: next.disabled, action: () => go(at + 1) }],
    },
    dispose: off,
  };
}
