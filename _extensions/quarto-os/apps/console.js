// Quarto OS — R and Python consoles (apps `r` and `python`): a terminal in the page's
// Linux VM running R or python3. Plots open in a Plots window (see vm/plots.js).

import { mount as mountTerminal } from './terminal.js';

const LANGS = {
  r: { name: 'R', bin: 'R', cmd: 'R --no-save --quiet' },
  // The basic REPL: the new one indents by itself, which breaks code typed into it.
  python: { name: 'Python', bin: 'python3', cmd: 'python3', env: { PYTHON_BASIC_REPL: '1' } },
};

/**
 * Python source as the REPL wants it typed: a blank line ends an indented block,
 * so blank lines inside a block go and one goes in wherever a block ends.
 */
export function replLines(src) {
  const lines = String(src).replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n'), out = [];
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

/** The shell command that starts the interpreter in the VM. */
function vmCommand(L, opts) {
  if (opts.cmd) return opts.cmd;
  return `command -v ${L.bin} >/dev/null 2>&1 || { echo "${L.name} is not installed in this VM image (build it with --packages ${L.bin})." >&2; exit 1; }; exec ${L.cmd}`;
}

/** App contract: an R or Python console. opts.app is 'r' or 'python'. */
export async function mount(win, opts = {}, os = window.QuartoOS) {
  const lang = opts.app === 'r' ? 'r' : 'python', L = LANGS[lang];
  const typed = t => lang === 'python' ? replLines(t) : String(t).replace(/\n+$/, '');
  const title = opts.title || L.name;
  win.setTitle(title);
  const inst = await mountTerminal(win, {
    ...opts, title, cmd: vmCommand(L, opts), program: L.name,
    env: { ...(L.env || {}), ...(opts.env || {}) },
    run: opts.run ? typed(opts.run) : undefined,
  }, os);
  return { ...inst, run: text => { if (text != null && text !== '') inst.run(typed(text)); } };
}
