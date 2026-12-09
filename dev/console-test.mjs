// R / Python consoles (apps `r`, `python`), plots and the editor's Run button, in a real
// browser with the real VM. Needs VM assets with R and Python in vm-assets/:
//   node dev/vm/build.mjs --packages "python3 py3-numpy py3-matplotlib R"
//   node dev/server.mjs . 8205 nocoi
//   node dev/console-test.mjs [port]
import { chromium } from './playwright.mjs';

const port = +process.argv[2] || 8205;
const browser = await chromium.launch();
let failed = 0;
const ok = (cond, name, extra = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond ? '' : ' ' + extra}`); if (!cond) failed++; };

async function openPage(query = '') {
  const page = await browser.newPage({ viewport: { width: 1200, height: 950 }, deviceScaleFactor: 1 });
  page.errors = [];
  page.on('pageerror', e => page.errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') page.errors.push(m.text()); });
  await page.goto(`http://localhost:${port}/dev/console-test.html${query}`);
  return page;
}
// the text of the terminal in a window (#id) or in an element of the editor (#code .qv-term-body)
const textOf = (page, sel) => page.evaluate(sel => {
  const el = document.querySelector(sel);
  let t = el && el.qosWin && el.qosWin.instance && el.qosWin.instance.terminal && el.qosWin.instance.terminal.term;
  const rows = !t && el && el.querySelector('.xterm-rows');
  if (rows) return rows.innerText;
  if (!t) return '';
  const b = t.buffer.active, out = [];
  for (let i = 0; i < b.length; i++) out.push(b.getLine(i).translateToString(true));
  return out.join('\n').replace(/\n+$/, '');
}, sel);
const waitText = async (page, sel, re, ms = 60000) => {
  const t0 = Date.now();
  for (;;) {
    const t = await textOf(page, sel);
    if (re.test(t)) return t;
    if (Date.now() - t0 > ms) return null;
    await page.waitForTimeout(200);
  }
};
// a click by script: the Plots window opens in the upper centre and can cover what the test clicks
const press = (page, sel) => page.evaluate(sel => document.querySelector(sel).click(), sel);
const enter = async (page, id, s) => { // (the Plots window can cover a console: focus it, don't click it)
  await page.evaluate(id => { const w = document.getElementById(id).qosWin; w.focus(); w.instance.focus(); }, id);
  await page.keyboard.type(s, { delay: 5 });
  await page.keyboard.press('Enter');
};
const plotCount = page => page.evaluate(() => QuartoOS.plots.list.length);
const waitPlots = (page, n, ms = 120000) => page.waitForFunction(n => QuartoOS.plots.list.length >= n, n, { timeout: ms }).then(() => true, () => false);
// the image a Plots window shows, once loaded
const shown = (page, sel) => page.waitForFunction(sel => {
  const i = document.querySelector(sel + ' .qp-view img');
  return i && i.complete && i.naturalWidth > 100 ? i.src : false;
}, sel, { timeout: 30000 }).then(h => h.jsonValue(), () => null);
const count = page => page.evaluate(() => document.querySelector('.qos-app-plot .qp-count').textContent);

// ======================================================== consoles, run snippets, plots
{
  const page = await openPage();
  ok(!!await waitText(page, '#rcon', /^> $/m, 240000), 'R: prompt', await textOf(page, '#rcon'));
  await enter(page, 'rcon', '1 + 1');
  ok(!!await waitText(page, '#rcon', /\[1\] 2/), 'R: 1 + 1');
  await enter(page, 'rcon', 'f <- function(x) {');
  await enter(page, 'rcon', 'x * 2');
  await enter(page, 'rcon', '}');
  await enter(page, 'rcon', 'f(21)');
  ok(!!await waitText(page, '#rcon', /\[1\] 42/), 'R: multi-line function');

  await enter(page, 'rcon', 'plot(1:10, main = "first")');
  ok(await waitPlots(page, 1), 'R: plot(...) makes a plot');
  const hosts = await page.evaluate(() => QuartoOS.windows.filter(w => w.app === 'plot').map(w => w.host.type));
  ok(hosts.length === 1 && hosts[0] === 'overlay', 'R: a Plots window opens by itself', JSON.stringify(hosts));
  const src1 = await shown(page, '.qos-app-plot');
  ok(!!src1, 'R: the Plots window shows it');
  ok(await page.evaluate(() => document.querySelector('.qos-app-plot').classList.contains('qos-focused')), 'R: the Plots window takes the focus');
  const at = await page.evaluate(() => { const r = document.querySelector('.qos-app-plot').getBoundingClientRect(); return { mid: r.left + r.width / 2, top: r.top }; });
  ok(Math.abs(at.mid - 600) < 2 && at.top < 950 / 3, 'R: it opens in the upper centre', JSON.stringify(at));
  await enter(page, 'rcon', 'abline(h = 5, col = "red")');
  await page.waitForFunction(s => { const i = document.querySelector('.qos-app-plot .qp-view img'); return i && i.src !== s; }, src1, { timeout: 30000 }).catch(() => {});
  ok(await plotCount(page) === 1, 'R: adding to a plot updates it in place', String(await plotCount(page)));
  await enter(page, 'rcon', 'for (i in 1:2) hist(rnorm(50), main = i)');
  ok(await waitPlots(page, 3), 'R: each new page is a plot of its own', String(await plotCount(page)));
  await page.waitForTimeout(500);
  ok(await count(page) === '3 / 3', 'Plots: shows the newest', await count(page));
  await page.click('.qos-app-plot button[title="Previous plot"]');
  ok(await count(page) === '2 / 3', 'Plots: previous', await count(page));
  ok(!/X11/.test(await textOf(page, '#rcon')), 'R: no warnings about the X11 module the image leaves out', await textOf(page, '#rcon'));

  ok(!!await waitText(page, '#pycon', /^>>> $/m, 120000), 'Python: prompt', await textOf(page, '#pycon'));
  await enter(page, 'pycon', 'for i in range(3):');
  await enter(page, 'pycon', '    print(i * 10)');
  await enter(page, 'pycon', '');
  ok(!!await waitText(page, '#pycon', /^0\n10\n20$/m), 'Python: block');
  const n0 = await plotCount(page);
  await enter(page, 'pycon', 'import matplotlib.pyplot as plt');
  await enter(page, 'pycon', 'ln = plt.plot([1, 3, 2])');
  ok(await waitPlots(page, n0 + 1, 180000), 'Python: a figure shows after the statement', (await textOf(page, '#pycon')).slice(-400));
  await enter(page, 'pycon', 't = plt.title("second")');
  await page.waitForTimeout(3000);
  ok(await plotCount(page) === n0 + 1, 'Python: changing the figure updates it in place');
  await enter(page, 'pycon', 'plt.show(); len(plt.get_fignums())');
  ok(!!await waitText(page, '#pycon', /^0$/m, 30000), 'Python: plt.show() closes the figures');

  await press(page, 'code.r.qos-run');
  ok(!!await waitText(page, '#rcon', /\[1\] 1 2 3/), 'run snippet → R console');
  await press(page, 'code.python.qos-run');
  ok(!!await waitText(page, '#pycon', /^45$/m), 'run snippet → Python console');
  await page.evaluate(() => QuartoOS.run(document.querySelector('#pysnip').textContent, null, 'python'));
  ok(!!await waitText(page, '#pycon', /\[0, 1, 4, 9, 16\]/), 'run block (with a blank line) → Python console');

  // ---- the editor's Run button
  await page.evaluate(async () => {
    const vm = await QuartoOS.vm();
    await vm.writeFile('~/demo.py', 'import matplotlib.pyplot as plt\nprint("hello from python")\nplt.bar([1, 2, 3], [3, 1, 2])\nplt.show()\n');
    await vm.writeFile('~/demo.R', 'cat("hello from R\\n")\nplot(cars)\n');
  });
  await page.locator('#code').scrollIntoViewIfNeeded();
  await page.evaluate(() => document.getElementById('code').qosWin.mount().then(i => i.ready));
  for (const [file, re] of [['demo.py', /hello from python/], ['demo.R', /hello from R/]]) {
    const n = await plotCount(page);
    await page.evaluate(f => document.getElementById('code').qosWin.instance.openFile('/home/user/' + f), file);
    const btn = page.locator('#code .qv-action');
    await btn.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    ok(await btn.isVisible(), `Code: ${file} has a Run button (${await btn.getAttribute('title').catch(() => '')})`);
    await press(page, '#code .qv-action').catch(() => {});
    ok(!!await waitText(page, '#code .qv-term-body', re, 120000), `Code: Run ${file} runs it in the terminal`, await textOf(page, '#code .qv-term-body'));
    ok(await waitPlots(page, n + 1), `Code: Run ${file} shows its plot`);
  }
  await page.evaluate(() => QuartoOS.vm().then(vm => vm.writeFile('~/notes.txt', 'hi\n')));
  await page.evaluate(() => document.getElementById('code').qosWin.instance.openFile('/home/user/notes.txt'));
  await page.waitForTimeout(500);
  ok(!await page.locator('#code .qv-action').isVisible(), 'Code: other files have no Run button');

  await page.screenshot({ path: new URL('./out/console-test.png', import.meta.url).pathname }).catch(() => {});
  ok(page.errors.length === 0, 'no page errors', page.errors.join('\n'));
  await page.close();
}

// ======================================================== a Plots window on the page takes the plots
{
  const page = await openPage('?target');
  await page.evaluate(() => QuartoOS.run('plot(1:3)', null, 'r'));
  ok(await waitPlots(page, 1, 240000), 'target: plot made');
  ok(!!await shown(page, '#plots'), 'target: shown in the Plots window on the page');
  ok(await page.evaluate(() => QuartoOS.windows.filter(w => w.app === 'plot').length === 1), 'target: no other Plots window opens');
  ok(page.errors.length === 0, 'no page errors', page.errors.join('\n'));
  await page.close();
}

await browser.close();
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
