// R / Python consoles (apps `r`, `python`) in a real browser, with webR and Pyodide
// from their CDNs. Start the dev server first:
//   node dev/server.mjs . 8205 nocoi   (or without nocoi: cross-origin isolated)
//   node dev/console-test.mjs [port]
import { chromium } from './playwright.mjs';

const port = +process.argv[2] || 8205;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1100, height: 900 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(`http://localhost:${port}/dev/console-test.html`);

let failed = 0;
const ok = (cond, name, extra = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond ? '' : ' ' + extra}`); if (!cond) failed++; };
const text = id => page.evaluate(id => {
  const inst = document.getElementById(id).qosWin.instance, b = inst && inst.terminal.term.buffer.active;
  if (!b) return '';
  const out = [];
  for (let i = 0; i < b.length; i++) out.push(b.getLine(i).translateToString(true));
  return out.join('\n').replace(/\n+$/, '');
}, id);
const waitFor = async (id, re, ms = 120000) => {
  const t0 = Date.now();
  for (;;) {
    const t = await text(id);
    if (re.test(t)) return t;
    if (Date.now() - t0 > ms) return null;
    await page.waitForTimeout(200);
  }
};
const type = async (id, s) => { await page.click(`#${id} .xterm`); await page.keyboard.type(s, { delay: 5 }); };
const enter = async (id, s) => { await type(id, s); await page.keyboard.press('Enter'); };

// ---- R
ok(!!await waitFor('rcon', /^> $/m, 180000), 'R: prompt', await text('rcon'));
await enter('rcon', '1 + 1');
ok(!!await waitFor('rcon', /\[1\] 2/), 'R: 1 + 1');
await enter('rcon', 'f <- function(x) {');
ok(!!await waitFor('rcon', /^\+ $/m, 10000), 'R: continuation prompt');
await enter('rcon', 'x * 2');
await enter('rcon', '}');
await enter('rcon', 'f(21)');
ok(!!await waitFor('rcon', /\[1\] 42/), 'R: multi-line function');
await enter('rcon', 'stop("boom")');
ok(!!await waitFor('rcon', /Error.*boom/), 'R: errors');
await page.click('#rcon .xterm'); await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp');
await page.keyboard.press('Enter');
ok(!!await waitFor('rcon', /(\[1\] 42[\s\S]*){2}/), 'R: history');
await enter('rcon', 'plot(1:10)');
const rPlot = await page.waitForFunction(() => { const c = document.querySelector('#rcon .qc-plot:not([hidden]) canvas'); return c && c.width > 10; }, null, { timeout: 60000 }).then(() => true, () => false);
ok(rPlot, 'R: plot in the plot pane');
const size = () => page.evaluate(() => { const c = document.querySelector('#rcon .qc-plot canvas'); return c.width + 'x' + c.height; });
const before = await size();
await page.evaluate(() => { document.getElementById('rcon').style.height = '560px'; });
const redrawn = await page.waitForFunction(b => { const c = document.querySelector('#rcon .qc-plot canvas'); return c && c.width + 'x' + c.height !== b; }, before, { timeout: 20000 }).then(() => true, () => false);
ok(redrawn, 'R: plot redrawn at the new pane size', `${before} → ${await size()}`);

if (await page.evaluate(() => self.crossOriginIsolated)) {
  await enter('rcon', 'repeat {}');
  await page.waitForTimeout(1500);
  await page.keyboard.press('Control+C');
  await enter('rcon', '"after interrupt"');
  ok(!!await waitFor('rcon', /\[1\] "after interrupt"/, 20000), 'R: Ctrl+C interrupts (cross-origin isolated)');
}

// ---- Python
ok(!!await waitFor('pycon', /^>>> $/m, 180000), 'Python: prompt', await text('pycon'));
await enter('pycon', '1 + 1');
ok(!!await waitFor('pycon', /^2$/m), 'Python: 1 + 1');
await enter('pycon', 'for i in range(3):');
ok(!!await waitFor('pycon', /^\.\.\. $/m, 10000), 'Python: continuation prompt');
await enter('pycon', '    print(i * 10)');
await enter('pycon', '');
ok(!!await waitFor('pycon', /^0\n10\n20$/m), 'Python: block');
await enter('pycon', '1 / 0');
ok(!!await waitFor('pycon', /ZeroDivisionError/), 'Python: traceback');
await type('pycon', 'garbage here'); await page.keyboard.press('Control+C');
ok(!!await waitFor('pycon', /garbage here\^C\n>>> $/m, 5000), 'Python: Ctrl+C clears the line');
await enter('pycon', 'import matplotlib.pyplot as plt; plt.plot([1, 3, 2]); None');
const pyPlot = await page.waitForFunction(() => { const i = document.querySelector('#pycon .qc-plot:not([hidden]) img'); return i && i.naturalWidth > 10; }, null, { timeout: 180000 }).then(() => true, () => false);
ok(pyPlot, 'Python: matplotlib figure in the plot pane', (await text('pycon')).slice(-400));
// a figure built over several statements stays open until plt.show()
const imgSrc = () => page.evaluate(() => { const i = document.querySelector('#pycon .qc-plot img'); return i ? i.src : ''; });
let src = await imgSrc();
await enter('pycon', 'ln = plt.plot([3, 1, 2], label="second")');
await page.waitForFunction(s => { const i = document.querySelector('#pycon .qc-plot img'); return i && i.src !== s; }, src, { timeout: 20000 }).catch(() => {});
src = await imgSrc();
await enter('pycon', 'lg = plt.legend(); plt.show()');
const updated = await page.waitForFunction(s => { const i = document.querySelector('#pycon .qc-plot img'); return i && i.src !== s; }, src, { timeout: 20000 }).then(() => true, () => false);
await enter('pycon', 'len(plt.get_fignums())');
ok(updated && !!await waitFor('pycon', /^0$/m, 10000) && !/UserWarning|non-interactive/.test(await text('pycon')),
  'Python: figures persist across statements, plt.show() closes them', (await text('pycon')).slice(-500));

// ---- run snippets go to the console of their language
await page.click('code.r.qos-run');
ok(!!await waitFor('rcon', /\[1\] 1 2 3/), 'run snippet → R console');
await page.click('code.python.qos-run');
ok(!!await waitFor('pycon', /^45$/m), 'run snippet → Python console');
await page.hover('pre.python.qos-run');
await page.click('pre.python.qos-run ~ .qos-runbtn, .qos-run-wrap .qos-runbtn');
ok(!!await waitFor('pycon', /\[0, 1, 4, 9, 16\]/), 'run block → Python console');

await page.screenshot({ path: new URL('./out/console-test.png', import.meta.url).pathname }).catch(() => {});

// closing a console and running R code again opens a new one on the same session
await page.evaluate(() => document.getElementById('rcon').qosWin.close());
const reopened = await page.evaluate(async () => {
  const w = await QuartoOS.run('f(50)', null, 'r');
  for (let i = 0; i < 100; i++) {
    const b = w.instance.terminal.term.buffer.active, lines = [];
    for (let k = 0; k < b.length; k++) lines.push(b.getLine(k).translateToString(true));
    if (lines.some(l => l.includes('[1] 100'))) return true;
    await new Promise(r => setTimeout(r, 200));
  }
  return false;
});
ok(reopened, 'R: a new console joins the existing session');
ok(errors.length === 0, 'no page errors', errors.join('\n'));
await browser.close();
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
