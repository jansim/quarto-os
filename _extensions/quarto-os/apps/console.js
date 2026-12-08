// Quarto OS — R and Python consoles (apps `r` and `python`).
//
// Two engines:
//   wasm (default)  R in webR, Python in Pyodide, both running in the page. When the
//                   page also uses quarto-live (`{webr}` / `{pyodide}` cells), the
//                   consoles join quarto-live's session, so cells and consoles share
//                   variables. All consoles of a language on a page share one session.
//   vm              a terminal in the shared Linux VM running R or python3.
//
// The wasm consoles draw their own prompt and line editor on xterm.js: webR and
// Pyodide take whole lines, not keystrokes.

import { h, mountRoot, listen, errMsg, onResize } from './common.js';
import { openXterm, mount as mountTerminal } from './terminal.js';
import { WEBR_VERSION, PYODIDE_VERSION } from './versions.js';

const WEBR_URL = `https://webr.r-wasm.org/v${WEBR_VERSION}/webr.mjs`;
const PYODIDE_URL = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/pyodide.mjs`;

const SPIN = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
const dim = s => `\x1b[2m${s}\x1b[22m`;
const red = s => `\x1b[31m${s}\x1b[39m`;
const crlf = s => s.replace(/\r?\n/g, '\r\n');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const list = v => (Array.isArray(v) ? v : String(v || '').split(/[\s,]+/)).map(String).filter(Boolean);
const dirOf = u => new URL('.', u).href;

// ------------------------------------------------------------------ quarto-live

/** quarto-live's OJS value `name` (webROjs / pyodideOjs) once its runtime defines it, else null. */
async function liveValue(name, timeout = 30000) {
  for (const t0 = Date.now(); Date.now() - t0 < timeout; await sleep(100)) {
    const m = window._ojs && window._ojs.ojsConnector && window._ojs.ojsConnector.mainModule;
    if (m && m._scope && m._scope.has(name)) return m.value(name);
  }
  return null;
}

/** Does this page have quarto-live cells for `lang`? (quarto-live writes its options as a script tag.) */
export function pageHasLive(lang) {
  return !!document.querySelector(`script[type="${lang === 'r' ? 'webr-data' : 'pyodide-data'}"]`);
}

// ------------------------------------------------------------------ sessions (one per language and kind, per page)

const sessions = new Map();

function sessionFor(lang, live, cfg) {
  const key = lang + (live ? ':live' : ':own');
  if (!sessions.has(key)) {
    const s = lang === 'r' ? new RSession(live, cfg) : new PySession(live, cfg);
    sessions.set(key, s);
    s.started.catch(() => sessions.delete(key));
  }
  return sessions.get(key);
}

/** Runs tasks one at a time. */
class Queue {
  constructor() { this.tail = Promise.resolve(); }
  run(fn) { const p = this.tail.then(fn); this.tail = p.catch(() => {}); return p; }
}

// Sinks receive output: { out(text), err(text), plot(el|image|null), status(text) }.
const noSink = { out() {}, err() {}, plot() {}, status() {} };

// Makes the console's own device current again, closing others that are in its way.
const OWN_DEVICE = `local({
  ours <- getOption("qos.devices")
  while (dev.cur() > 1 && !(dev.cur() %in% ours)) {
    open <- intersect(ours, dev.list())
    if (length(open)) { dev.set(open[length(open)]); break }
    dev.off()
  }
})`;

class RSession {
  constructor(live, cfg) {
    this.lang = 'r'; this.live = live; this.cfg = cfg;
    this.q = new Queue(); this.sink = noSink; this.waiting = null; this.prompt = '> ';
    this.installed = new Set();
    this.status = noSink.status;
    this.started = this.start();
  }

  async start() {
    let webR;
    if (this.live) {
      this.status('Connecting to the page’s R session (quarto-live)…');
      const ojs = await liveValue('webROjs');
      if (!ojs) throw new Error('quarto-live’s webR did not start on this page.');
      this.status('Waiting for quarto-live to start webR…');
      webR = await ojs.webRPromise;
    } else {
      const rt = window._exercise_ojs_runtime;
      let WebR = rt && rt.WebR && rt.WebR.WebR;
      const url = this.cfg.webr || WEBR_URL;
      this.status('Downloading webR…');
      const opts = {};
      if (!WebR) { WebR = (await import(url)).WebR; opts.baseUrl = dirOf(url); }
      webR = new WebR(opts);
      this.status('Starting R…');
      await webR.init();
    }
    this.webR = webR;
    // Plots go to the console's plot pane (quarto-live captures its own plots separately).
    await this.device(504, 504);
    let first;
    const firstPrompt = new Promise(r => { first = r; });
    (async () => {
      for (;;) {
        let m;
        try { m = await webR.read(); } catch (e) { return; }
        if (!m) continue;
        const sink = this.sink;
        if (m.type === 'stdout') sink.out(m.data + '\n');
        else if (m.type === 'stderr') sink.err(m.data + '\n');
        else if (m.type === 'canvas') sink.plot(m.data);
        else if (m.type === 'prompt') {
          this.prompt = m.data;
          if (first) { first(m.data); first = null; }
          if (this.waiting) { const w = this.waiting; this.waiting = null; w(m.data); }
        } else if (m.type === 'closed') return;
      }
    })();
    // The REPL may have printed its first prompt before anyone listened, or not at all
    // (quarto-live only evaluates code): nudge it if nothing arrives.
    const ok = await Promise.race([firstPrompt.then(() => true), sleep(1500).then(() => false)]);
    if (!ok) { webR.writeConsole(''); await Promise.race([firstPrompt, sleep(5000)]); }
    return this;
  }

  async install(pkgs, status) {
    pkgs = pkgs.filter(p => !this.installed.has(p));
    if (!pkgs.length) return;
    return this.q.run(async () => {
      for (const p of pkgs) {
        status(`Installing R package ${p}…`);
        await this.webR.evalRVoid('webr::install(pkg, repos = c(getOption("repos"), "https://repo.r-wasm.org")); library(pkg, character.only = TRUE)', { env: { pkg: p } });
        this.installed.add(p);
      }
    });
  }

  /** Sends one line to R's REPL; resolves with R's next prompt. */
  submit(line, sink) {
    return this.q.run(async () => {
      // quarto-live's cells leave a canvas device of their own open: plot on ours
      if (this.live && /^>/.test(this.prompt)) await this.webR.evalRVoid(OWN_DEVICE).catch(() => {});
      return new Promise(res => {
        this.sink = sink; this.waiting = res;
        this.webR.writeConsole(line);
      });
    });
  }

  /**
   * New plots open a w × h px canvas device, which the console remembers as its own.
   * Its devices that are already open are closed, the current plot redrawn at the new size.
   */
  device(w, h) {
    return this.webR.evalRVoid(`local({
      options(device = function(...) {
        webr::canvas(width = ${w}, height = ${h}, ...)
        dev.control("enable")
        options(qos.devices = c(intersect(getOption("qos.devices"), dev.list()), dev.cur()))
      })
      cur <- dev.cur()
      for (d in intersect(getOption("qos.devices"), dev.list())) {
        dev.set(d)
        p <- if (d == cur) tryCatch(recordPlot(), error = function(e) NULL)
        dev.off(d)
        options(qos.devices = setdiff(getOption("qos.devices"), d))
        if (!is.null(p) && length(p[[1]])) { getOption("device")(); replayPlot(p) }
      }
    })`);
  }

  interrupt() { try { this.webR.interrupt(); } catch (e) { /* PostMessage channel: unsupported */ } }
  get canInterrupt() { return typeof SharedArrayBuffer !== 'undefined'; }

  /** Draws new plots at w × h CSS pixels (the size of the console's plot pane). */
  plotSize(w, h) {
    w = Math.round(w); h = Math.round(h);
    if (w < 120 || h < 120 || !this.webR || this.size === w + 'x' + h) return;
    this.size = w + 'x' + h;
    this.device(w, h).catch(() => {});
  }
}

// The Python half of the console: compiles what was typed so far ("single" mode, like
// the standard REPL), runs it with output captured and returns JSON. matplotlib
// figures that changed come back as PNG; like in an interactive session they stay
// open until plt.show() (the console's own backend, _qos_mpl, notes the call).
const PY_HELPER = String.raw`
import ast, base64, codeop, contextlib, io, json, sys, traceback

_compiler = codeop.CommandCompiler()
_compiler.compiler.flags |= ast.PyCF_ALLOW_TOP_LEVEL_AWAIT
_shown = False

# the matplotlib backend (MPLBACKEND=module://_qos_mpl): Agg, whose show() marks the
# figures as done. A file, as matplotlib reads the module's namespace when it loads it.
def _write_backend():
    import os, tempfile
    d = os.path.join(tempfile.gettempdir(), "quarto-os")
    os.makedirs(d, exist_ok=True)
    with open(os.path.join(d, "_qos_mpl.py"), "w") as f:
        f.write(
            "import sys\n"
            "from matplotlib.backends.backend_agg import FigureCanvasAgg as FigureCanvas\n"
            "from matplotlib.backend_bases import FigureManagerBase as FigureManager\n"
            "def show(*args, **kwargs):\n"
            "    sys.modules['_qos_console']._shown = True\n")
    if d not in sys.path:
        sys.path.append(d)

_write_backend()

def _figures(size):
    global _shown
    plt = sys.modules.get("matplotlib.pyplot")
    if plt is None:
        return []
    from matplotlib._pylab_helpers import Gcf
    out = []
    for m in Gcf.get_all_fig_managers():
        fig = m.canvas.figure
        if not fig.stale:
            continue
        # figures of the default size are drawn at the size of the plot pane
        if size and list(fig.get_size_inches()) == list(plt.rcParams["figure.figsize"]):
            fig.set_size_inches(size[0] / 100, size[1] / 100)
        buf = io.BytesIO()
        fig.savefig(buf, format="png", dpi=200, bbox_inches="tight")
        fig.stale = False
        out.append(base64.b64encode(buf.getvalue()).decode())
    if _shown:
        plt.close("all")
        _shown = False
    return out

async def push(ns, src, size=None):
    try:
        code = _compiler(src, "<console>", "single")
    except (SyntaxError, OverflowError, ValueError) as e:
        return json.dumps({"more": False, "out": "", "err": "".join(traceback.format_exception_only(type(e), e)), "images": []})
    if code is None:
        return json.dumps({"more": True})
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        try:
            r = eval(code, ns)
            if hasattr(r, "__await__"):
                await r
        except SystemExit:
            pass
        except BaseException as e:
            tb = e.__traceback__
            while tb is not None and tb.tb_frame.f_code.co_filename != "<console>":
                tb = tb.tb_next
            err.write("".join(traceback.format_exception(type(e), e, tb)))
    try:
        images = _figures(size)
    except Exception:
        images = []
    return json.dumps({"more": False, "out": out.getvalue(), "err": err.getvalue(), "images": images})
`;

class PySession {
  constructor(live, cfg) {
    this.lang = 'python'; this.live = live; this.cfg = cfg;
    this.q = new Queue(); this.installed = new Set();
    this.status = noSink.status;
    this.started = this.start();
  }

  async start() {
    let py, ns;
    if (this.live) {
      this.status('Connecting to the page’s Python session (quarto-live)…');
      const ojs = await liveValue('pyodideOjs');
      if (!ojs) throw new Error('quarto-live’s Pyodide did not start on this page.');
      this.status('Waiting for quarto-live to start Pyodide…');
      py = await ojs.pyodidePromise;
      // quarto-live's cells run in this dictionary, not in __main__.
      const Env = window._exercise_ojs_runtime && window._exercise_ojs_runtime.PyodideEnvironment;
      if (Env) ns = await Env.instance(py).get('global');
    } else {
      const url = this.cfg.pyodide || PYODIDE_URL;
      this.status('Downloading Pyodide…');
      const { loadPyodide } = await import(url);
      this.status('Starting Python…');
      py = await loadPyodide({ indexURL: dirOf(url) });
      await py.runPythonAsync('import os\nos.environ.setdefault("MPLBACKEND", "module://_qos_mpl")');
    }
    this.py = py;
    const locals = await py.toPy({ src: PY_HELPER });
    await py.runPythonAsync(`import sys, types
if "_qos_console" not in sys.modules:
    _m = types.ModuleType("_qos_console")
    exec(src, _m.__dict__)
    sys.modules["_qos_console"] = _m`, { locals });
    if (locals.destroy) locals.destroy();
    this.ns = ns || await py.runPythonAsync('import __main__\n__main__.__dict__');
    return this;
  }

  async install(pkgs, status) {
    pkgs = pkgs.filter(p => !this.installed.has(p));
    if (!pkgs.length) return;
    return this.q.run(async () => {
      status('Loading micropip…');
      await this.py.loadPackage('micropip');
      for (const p of pkgs) {
        status(`Installing Python package ${p}…`);
        const locals = await this.py.toPy({ pkg: p });
        await this.py.runPythonAsync('import micropip\nawait micropip.install(pkg)', { locals });
        if (locals.destroy) locals.destroy();
        this.installed.add(p);
      }
    });
  }

  /** Runs `src` (the lines of one statement so far); resolves {more, out, err, images}. */
  run(src, sink, size) {
    return this.q.run(async () => {
      // Packages that Pyodide ships (numpy, pandas, matplotlib, …) load on import.
      // Progress messages need a function, which only a Pyodide in this thread can take.
      try {
        await this.py.loadPackagesFromImports(src, this.live ? undefined : { messageCallback: m => { if (/^Loading/.test(m)) sink.out(dim(m) + '\n'); } });
      } catch (e) { /* incomplete code, or nothing to load */ }
      const locals = await this.py.toPy({ ns: this.ns, src, size: size || null });
      try {
        return JSON.parse(await this.py.runPythonAsync('import _qos_console\nawait _qos_console.push(ns, src, size)', { locals }));
      } finally { if (locals.destroy) locals.destroy(); }
    });
  }

  get canInterrupt() { return false; }
  interrupt() {}
}

// ------------------------------------------------------------------ line editor

const visible = s => s.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '').length;
const WORD = /[\w.$]/;

/** A readline-style editor for one logical line, drawn on an xterm.js terminal. */
class LineEditor {
  constructor(term, { onSubmit, onInterrupt, onClear, tab = '  ' }) {
    Object.assign(this, { term, onSubmit, onInterrupt, onClear, tab });
    this.active = false; this.prompt = ''; this.buf = ''; this.pos = 0; this.row = 0;
    this.history = []; this.hIdx = 0; this.draft = '';
    this.pending = '';
  }

  /** Shows `prompt` and takes input (typed-ahead text is processed first). */
  read(prompt, initial = '') {
    this.prompt = prompt; this.buf = initial; this.pos = initial.length; this.row = 0;
    this.active = true; this.hIdx = this.history.length; this.draft = '';
    this.draw(true);
    if (this.pending) { const p = this.pending; this.pending = ''; this.input(p); }
  }

  /** Writes text above the line being edited. */
  print(text) {
    if (!this.active) { this.term.write(text); return; }
    this.term.write('\r' + (this.row ? `\x1b[${this.row}A` : '') + '\x1b[J' + text);
    this.row = 0;
    this.draw(true);
  }

  draw(fresh) {
    const t = this.term, cols = t.cols || 80;
    let s = fresh ? '' : '\r' + (this.row ? `\x1b[${this.row}A` : '') + '\x1b[J';
    const p = visible(this.prompt);
    const len = p + this.buf.length, at = p + this.pos;
    s += this.prompt + this.buf;
    if (len && len % cols === 0) s += ' \b'; // leave the pending-wrap state
    const endRow = Math.floor(len / cols), row = Math.floor(at / cols), col = at % cols;
    if (endRow > row) s += `\x1b[${endRow - row}A`;
    s += '\r' + (col ? `\x1b[${col}C` : '');
    this.row = row;
    t.write(s);
  }

  set(buf, pos = buf.length) { this.buf = buf; this.pos = Math.max(0, Math.min(pos, buf.length)); this.draw(); }

  submit() {
    const line = this.buf;
    this.pos = line.length; this.draw();
    this.term.write('\r\n');
    this.active = false;
    if (line.trim() && this.history[this.history.length - 1] !== line) this.history.push(line);
    this.onSubmit(line);
  }

  hist(d) {
    const n = this.history.length, i = Math.max(0, Math.min(n, this.hIdx + d));
    if (i === this.hIdx) return;
    if (this.hIdx === n) this.draft = this.buf;
    this.hIdx = i;
    this.set(i === n ? this.draft : this.history[i]);
  }

  wordLeft() { let i = this.pos; while (i > 0 && !WORD.test(this.buf[i - 1])) i--; while (i > 0 && WORD.test(this.buf[i - 1])) i--; return i; }
  wordRight() { let i = this.pos; const b = this.buf; while (i < b.length && !WORD.test(b[i])) i++; while (i < b.length && WORD.test(b[i])) i++; return i; }

  /** Handles terminal input (keys, escape sequences or pasted text). */
  input(data) {
    if (!this.active) {
      if (data === '\x03') { this.pending = ''; this.onInterrupt(true); }
      else this.pending += data;
      return;
    }
    const seqs = data.match(/\x1b\[[0-9;]*[~A-Za-z]|\x1bO[A-Za-z]|\x1b[\s\S]|\r\n|[\s\S]/g) || [];
    for (let k = 0; k < seqs.length; k++) {
      if (!this.active) { this.pending += seqs.slice(k).join(''); return; }
      const c = seqs[k], b = this.buf, p = this.pos;
      switch (c) {
        case '\r': case '\n': case '\r\n': this.submit(); break;
        case '\x7f': case '\b': if (p > 0) this.set(b.slice(0, p - 1) + b.slice(p), p - 1); break;
        case '\x1b[3~': case '\x04': if (p < b.length) this.set(b.slice(0, p) + b.slice(p + 1), p); break;
        case '\x1b[D': case '\x02': this.set(b, p - 1); break;
        case '\x1b[C': case '\x06': this.set(b, p + 1); break;
        case '\x1b[A': case '\x10': this.hist(-1); break;
        case '\x1b[B': case '\x0e': this.hist(1); break;
        case '\x1b[H': case '\x1bOH': case '\x1b[1~': case '\x01': this.set(b, 0); break;
        case '\x1b[F': case '\x1bOF': case '\x1b[4~': case '\x05': this.set(b, b.length); break;
        case '\x1bb': case '\x1b[1;5D': case '\x1b[1;3D': this.set(b, this.wordLeft()); break;
        case '\x1bf': case '\x1b[1;5C': case '\x1b[1;3C': this.set(b, this.wordRight()); break;
        case '\x0b': this.set(b.slice(0, p), p); break;
        case '\x15': this.set(b.slice(p), 0); break;
        case '\x17': { const i = this.wordLeft(); this.set(b.slice(0, i) + b.slice(p), i); break; }
        case '\x0c': this.term.write('\x1b[2J\x1b[3J\x1b[H'); this.row = 0; this.draw(true); if (this.onClear) this.onClear(); break;
        case '\x03':
          this.term.write('^C\r\n');
          this.active = false;
          this.onInterrupt(false);
          break;
        case '\t': this.set(b.slice(0, p) + this.tab + b.slice(p), p + this.tab.length); break;
        default:
          if (c.length === 1 && c >= ' ') {
            // insert a run of printable characters at once (typing fast, pasting)
            let run = c;
            while (k + 1 < seqs.length && seqs[k + 1].length === 1 && seqs[k + 1] >= ' ' && seqs[k + 1] !== '\x7f') run += seqs[++k];
            this.set(b.slice(0, p) + run + b.slice(p), p + run.length);
          }
      }
    }
  }
}

// ------------------------------------------------------------------ the console window

const LANGS = {
  r: { name: 'R', tab: '  ', vmCmd: 'R --no-save --quiet', vmBin: 'R', vmPkg: '', banner: s => `R ${s.version || ''} · webR` },
  python: { name: 'Python', tab: '    ', vmCmd: 'python3', vmBin: 'python3', vmPkg: 'python3Minimal', banner: s => `Python ${s.version || ''} · Pyodide` },
};

/**
 * Python source as the REPL wants it typed: a blank line ends an indented block,
 * so blank lines inside a block go and one goes in wherever a block ends.
 */
export function replLines(src) {
  const lines = src.split('\n'), out = [];
  const indented = l => /^[ \t]+\S/.test(l), blank = l => !l.trim();
  let open = false; // inside an indented block
  lines.forEach((l, i) => {
    if (blank(l)) {
      const next = lines.slice(i + 1).find(x => !blank(x));
      if (!open || (next && indented(next))) return; // keep the block going
      out.push(''); open = false; return;
    }
    if (open && !indented(l) && !/^(else|elif|except|finally)\b/.test(l)) out.push('');
    out.push(l);
    open = indented(l) || /:\s*(#.*)?$/.test(l);
  });
  if (open) out.push('');
  return out.join('\n');
}

/** The shell command that starts the interpreter in the VM (installing it from nixpkgs if needed). */
function vmCommand(L, opts) {
  if (opts.cmd) return opts.cmd;
  const missing = L.vmPkg
    ? `nixpkg ${opts.nixpkg || L.vmPkg} || exit 1`
    : `{ echo "${L.name} is not installed in this VM image. Rebuild the image with --packages ${L.vmBin}, or use engine=\\"wasm\\"." >&2; exit 1; }`;
  return `command -v ${L.vmBin} >/dev/null 2>&1 || ${missing}; exec ${L.vmCmd}`;
}

/** App contract: an R or Python console. opts.app is 'r' or 'python'. */
export async function mount(win, opts = {}, os = window.QuartoOS) {
  const lang = opts.app === 'r' ? 'r' : 'python', L = LANGS[lang];
  const cfg = (os && os.config && os.config.console) || {};
  const engine = String(opts.engine || cfg.engine || 'wasm').toLowerCase();

  if (engine === 'vm') {
    if (!opts.title) win.setTitle(L.name);
    const inst = await mountTerminal(win, { ...opts, title: opts.title || L.name, cmd: vmCommand(L, opts) }, os);
    // Window titles stay "R" / "Python" (the terminal would show the shell's title).
    return inst;
  }

  const root = mountRoot(win, 'qos-console');
  const termBox = h('div.qc-term'), plotBox = h('div.qc-plot', { hidden: true });
  const plotBar = h('div.qc-plot-bar', null, h('span', { text: 'Plot' }),
    h('button', { type: 'button', title: 'Close plot', 'aria-label': 'Close plot', text: '×', onclick: () => showPlot(null) }));
  const plotView = h('div.qc-plot-view');
  plotBox.append(plotBar, plotView);
  root.append(termBox, plotBox);

  const x = await openXterm(termBox, opts, os);
  const { term } = x;
  const offs = [];
  let disposed = false, session = null, busy = false, queue = [], more = []; // python: lines of the current statement

  // ---------- plot pane: right of the console when the window is wide, below it when tall
  let canvas = null;
  let sizeTimer = 0, paneSize = null;
  function layout() {
    const W = root.clientWidth, H = root.clientHeight, wide = W > H * 1.25;
    root.classList.toggle('qc-wide', wide);
    x.scheduleFit();
    // R draws plots at the size the plot pane has (or will have)
    clearTimeout(sizeTimer);
    sizeTimer = setTimeout(() => {
      const ps = [(wide ? W * 0.46 : W) - 14, (wide ? H : H * 0.46) - 38].map(Math.round);
      if (ps[0] >= 120 && ps[1] >= 120) paneSize = ps;
      if (session && session.plotSize && paneSize) session.plotSize(...paneSize);
    }, 250);
  }
  function showPlot(el) {
    plotView.replaceChildren();
    plotBox.hidden = !el;
    if (el) plotView.append(el);
    root.classList.toggle('qc-has-plot', !!el);
    layout();
  }
  function onPlot(m) {
    if (!m) return;
    if (m instanceof HTMLElement) { canvas = null; showPlot(m); return; }
    if (m.event === 'canvasNewPage') {
      if (!canvas) canvas = h('canvas');
      canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
      if (plotView.firstChild !== canvas) showPlot(canvas);
    } else if (m.event === 'canvasImage' && m.image) {
      if (!canvas) canvas = h('canvas');
      if (canvas.width !== m.image.width || canvas.height !== m.image.height) { canvas.width = m.image.width; canvas.height = m.image.height; }
      canvas.getContext('2d').drawImage(m.image, 0, 0);
      if (plotView.firstChild !== canvas) showPlot(canvas);
    }
  }
  offs.push(onResize(root, layout));
  offs.push(listen(win, 'resize', layout));

  // ---------- output
  const ed = new LineEditor(term, {
    tab: L.tab,
    onSubmit: line => submit(line),
    onInterrupt: wasBusy => {
      if (wasBusy) { if (session && session.canInterrupt) session.interrupt(); else ed.print(dim('(cannot interrupt here)') + '\r\n'); return; }
      // Python forgets the unfinished statement; R keeps it (and its "+" prompt).
      more = [];
      ed.read(lang === 'r' ? (session && session.prompt) || '> ' : '>>> ');
    },
  });
  const sink = {
    out: t => ed.print(crlf(t)),
    err: t => ed.print(red(crlf(t))),
    plot: onPlot,
    status() {},
  };
  term.onData(d => { if (!disposed) ed.input(d); });

  // ---------- boot status, as in the terminal
  let spin = 0, spinTimer = 0, cur = '';
  const line = (sym, text) => term.write(`\r\x1b[2K  ${sym} ${text}`);
  function status(s) {
    if (disposed || !s || s === cur) return;
    if (cur) { line('\x1b[32m✓\x1b[39m', dim(cur)); term.write('\r\n'); }
    cur = s; line(`\x1b[36m${SPIN[spin]}\x1b[39m`, s);
    if (!spinTimer) spinTimer = setInterval(() => { spin = (spin + 1) % SPIN.length; if (cur) line(`\x1b[36m${SPIN[spin]}\x1b[39m`, cur); }, 90);
  }
  function statusDone(ok) {
    clearInterval(spinTimer); spinTimer = 0;
    if (cur) { line(ok ? '\x1b[32m✓\x1b[39m' : '\x1b[31m✗\x1b[39m', dim(cur)); term.write('\r\n'); }
    cur = '';
  }

  // ---------- running code
  async function submit(text) {
    busy = true;
    try {
      if (lang === 'r') {
        const prompt = await session.submit(text, sink);
        busy = false;
        if (!disposed) ed.read(prompt);
      } else {
        more.push(text);
        const r = await session.run(more.join('\n'), sink, paneSize);
        if (r.more) { busy = false; if (!disposed) ed.read('... '); return; }
        more = [];
        if (r.out) sink.out(r.out);
        if (r.err) sink.err(r.err);
        if (r.images && r.images.length) {
          const img = h('img', { alt: 'Plot', src: 'data:image/png;base64,' + r.images[r.images.length - 1] });
          onPlot(img);
        }
        busy = false;
        if (!disposed) ed.read('>>> ');
      }
    } catch (e) {
      busy = false; more = [];
      if (!disposed) { sink.err(errMsg(e) + '\n'); ed.read(lang === 'r' ? '> ' : '>>> '); }
    }
  }

  /** Types code into the console, line by line (os-run snippets and the `run` option). */
  function run(code) {
    if (code == null || code === '') return;
    let text = String(code).replace(/\r\n?/g, '\n').replace(/\n+$/, '');
    if (lang === 'python') text = replLines(text);
    if (!session) { queue.push(code); return; }
    ed.input((text + '\n').replace(/\n/g, '\r'));
  }

  async function start() {
    const live = opts.session === 'own' ? false : opts.session === 'live' ? true : pageHasLive(lang);
    term.write(`\x1b[1m${L.name}\x1b[22m ${dim(live ? '· sharing this page’s quarto-live session' : '· running in your browser')}\r\n\r\n`);
    const s = sessionFor(lang, live, cfg);
    const prevStatus = s.status;
    s.status = status;
    try {
      await s.started;
      s.status = prevStatus;
      await s.install(list(opts.packages || ''), status);
      statusDone(true);
    } catch (e) {
      s.status = prevStatus;
      statusDone(false);
      term.write(`\r\n\x1b[1;31m✗ Could not start ${L.name}\x1b[0m\r\n  ${errMsg(e)}\r\n`);
      return;
    }
    if (disposed) return;
    session = s;
    layout();
    if (opts.banner !== false && opts.banner !== 'false') {
      try {
        const v = lang === 'r'
          ? (await s.webR.evalRString('paste(R.version$major, R.version$minor, sep = ".")'))
          : (await s.py.runPythonAsync('import sys\nsys.version.split()[0]'));
        term.write(dim(L.banner({ version: v })) + '\r\n');
      } catch (e) { /* no banner */ }
    }
    ed.read(lang === 'r' ? (s.prompt || '> ') : '>>> ');
    for (const t of queue.splice(0)) run(t);
  }

  if (opts.run) queue.push(String(opts.run));
  if (!opts.title) win.setTitle(L.name);
  const onChrome = e => { if (!root.contains(e.target) && !(e.target.closest && e.target.closest('button'))) setTimeout(() => term.focus()); };
  win.el.addEventListener('pointerup', onChrome);
  layout();
  start();

  return {
    focus: () => { try { term.focus(); } catch (e) { /* ignore */ } },
    run,
    get session() { return session; },
    terminal: { term },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearInterval(spinTimer); clearTimeout(sizeTimer);
      win.el.removeEventListener('pointerup', onChrome);
      for (const off of offs) off();
      if (session && session.sink === sink) session.sink = noSink; // R output that is still coming
      x.dispose();
    },
  };
}
