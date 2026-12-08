// Quarto OS — Display app: the screen the VM's GUI apps (Wayland, through
// wland's compositor) open their windows on. One Display shows the apps at
// a time; a GUI app started anywhere (a terminal, `run`) opens one if the
// page has none.

import { h, loadAppCSS, mountRoot, listen, errMsg } from './common.js';

const EXAMPLES = ['foot', 'mousepad', 'gnome-calculator'];

export async function mount(win, opts = {}, os = window.QuartoOS) {
  await loadAppCSS(os);
  const root = mountRoot(win, 'qos-display');
  const msg = h('div.qd-msg', { text: 'Starting Linux…' });
  const sub = h('div.qd-sub');
  const hint = h('div.qd-hint', null, h('div.qd-spinner'), msg, sub);
  // wland owns the screen's children: the hint stays outside it, underneath.
  const screen = h('div.qd-screen');
  root.append(hint, screen);

  let display = null, disposed = false;
  const offs = [];
  const say = (text, detail, busy) => {
    msg.textContent = text;
    sub.replaceChildren(...[].concat(detail || []));
    hint.classList.toggle('qd-busy', !!busy);
  };
  const idle = () => say('No apps are open', [
    'GUI apps started in a terminal open here, e.g. ',
    ...EXAMPLES.flatMap((c, i) => [i ? ', ' : '', h('code', { text: c })]),
  ]);
  say('Starting Linux…', null, true);

  let vm;
  try {
    vm = await os.vm();
    offs.push(listen(vm, 'status', s => { if (!display && s && !vm.isReady) say(String(s), null, true); }));
    await vm.ready;
  } catch (e) {
    say('The Linux VM could not be started.', errMsg(e));
    return { dispose() { offs.forEach(f => f()); } };
  }
  if (disposed) return {};
  if (!vm.gui) {
    say('GUI apps are not available', 'This VM cannot show app windows: its assets predate GUI support, or vm.gui is false.');
  } else {
    try {
      display = await vm.attachDisplay(screen, {
        onWindowsChange(ws) {
          if (!ws.length && hint.hidden) idle(); // the last window closed
          hint.hidden = ws.length > 0;
          if (!opts.title) {
            const top = ws.find(w => w.focused) || ws[ws.length - 1];
            win.setTitle(top && top.title ? top.title : 'Display');
          }
        },
      });
      if (display) idle();
      else say('Apps open in another Display window', 'This page shows the VM’s GUI apps in one window at a time.');
    } catch (e) {
      say('The display could not be started.', errMsg(e));
    }
  }

  const launch = cmd => {
    if (!display) return;
    say(`Starting ${cmd.trim().split(/\s+/)[0]}…`, null, true);
    vm.launch(cmd, { cwd: opts.cwd }).then(r => {
      if (disposed || !display || display.windows().length) return;
      if (r.code) say(`“${cmd}” exited with status ${r.code}`, r.output.trim().split('\n').slice(-3).join('\n'));
      else idle();
    }, e => say('Could not start the app', errMsg(e)));
  };
  if (opts.run) launch(String(opts.run));

  return {
    /** Starts a GUI app (an `.os-run` snippet aimed at this window). */
    run: text => String(text).split('\n').filter(l => l.trim()).forEach(launch),
    display,
    dispose() { disposed = true; offs.forEach(f => f()); display?.detach(); },
  };
}
