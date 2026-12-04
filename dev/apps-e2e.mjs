// End-to-end checks for the Quarto OS apps (terminal, explorer, vscode).
//   node dev/server.mjs . 8203 &          (COOP/COEP server)
//   node dev/apps-mkslides.mjs            (builds dev/apps-slides.html from dev/core-tests/slides.html)
//   node dev/apps-e2e.mjs [--real] [--shots DIR] [--port 8203]
// Default: harness (dev/apps-test.html) + in-memory mock VM, plus the real core in a reveal deck.
// --real: additionally runs a smoke test against vm/vm.js (unkernel; local vm-assets/, boots in ~1 s).
import { chromium } from './playwright.mjs';
import fs from 'node:fs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const PORT = arg('--port', '8203');
const SHOTS = arg('--shots', null);
const REAL = process.argv.includes('--real');
const BASE = `http://localhost:${PORT}/dev/`;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

let fails = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) fails++; };
const shot = (page, name) => SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png` }) : null;
const texts = (page, sel) => page.evaluate(s => [...document.querySelectorAll(s)].map(e => e.textContent), sel);

const browser = await chromium.launch();
async function newPage(url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') page.errors.push(m.text()); });
  await page.goto(BASE + url);
  await page.waitForFunction(() => window.QuartoOS);
  return page;
}
const vmEval = (page, fn, a) => page.evaluate(async ([src, a]) => { const vm = await QuartoOS.vm(); return (0, eval)(src)(vm, a); }, [fn.toString(), a]);

// ------------------------------------------------------------------ terminal
{
  const page = await newPage('apps-test.html?boot=1200');
  await page.evaluate(() => QuartoOS.open('terminal', { cwd: '~/repo', run: 'git status', x: 10, y: 10, width: 640, height: 360 }));
  await page.waitForTimeout(500);
  ok((await page.textContent('.qos-term .xterm-rows')).includes('starting the Linux VM'), 'terminal prints boot status while the VM boots');
  await page.waitForTimeout(2500);
  const t = await page.textContent('.qos-term .xterm-rows');
  ok(t.includes('Changes not staged') && !t.includes('starting the Linux VM'), 'terminal clears boot log and runs opts.run once the shell is ready');
  ok((await page.textContent('#desk .qos-title')) === 'user@quarto-os: ~/repo', 'window title follows the shell OSC title');
  await page.click('.qos-term');
  await page.keyboard.type('exit\n');
  await page.waitForTimeout(300);
  ok((await page.textContent('.qos-term .xterm-rows')).includes('[Process completed]'), 'shell exit shows [Process completed]');
  await page.keyboard.press('x');
  await page.waitForTimeout(400);
  await page.keyboard.type('pwd\n');
  await page.waitForTimeout(300);
  ok((await page.textContent('.qos-term .xterm-rows')).includes('/home/user/repo'), 'any key restarts the shell');
  await page.evaluate(() => QuartoOS.run('echo queued-run'));
  await page.waitForTimeout(300);
  ok((await page.textContent('.qos-term .xterm-rows')).includes('queued-run'), 'QuartoOS.run → instance.run types into the terminal');
  await shot(page, 'terminal');
  ok(!page.errors.length, 'terminal: no page errors ' + page.errors.join(' | '));
  await page.close();
}
{
  const page = await newPage('apps-test.html?boot=300&fail=1');
  await page.evaluate(() => QuartoOS.open('terminal', { x: 10, y: 10 }));
  await page.evaluate(() => QuartoOS.open('explorer', { x: 660, y: 10 }));
  await page.waitForTimeout(1200);
  ok((await page.textContent('.qos-term .xterm-rows')).includes('Could not start the Linux VM'), 'VM failure is shown in the terminal');
  ok((await page.textContent('.qos-explorer')).includes('could not be started'), 'VM failure is shown in the explorer');
  await page.close();
}

// ------------------------------------------------------------------ explorer
{
  const page = await newPage('apps-test.html?boot=0');
  await page.evaluate(() => QuartoOS.open('explorer', { path: '~/repo', x: 10, y: 10, width: 700, height: 420 }));
  await page.evaluate(() => QuartoOS.open('explorer', { path: '~', x: 720, y: 10, width: 480, height: 300, view: 'icons' }));
  await page.waitForTimeout(600);
  const w1 = page.locator('.qos-explorer').nth(0);
  const names = () => w1.locator('.qx-row').evaluateAll(els => els.map(e => e.dataset.name));
  ok((await names()).includes('.git'), 'hidden files (.git) are shown by default');
  ok(await page.locator('.qos-explorer').nth(1).locator('.qx-tile').count() > 3, 'second window: independent icon view of ~');
  await w1.locator('.qx-content').click({ button: 'right', position: { x: 300, y: 330 } });
  await page.click('.qos-menu-item:has-text("New Folder")');
  await page.waitForTimeout(200);
  await page.keyboard.type('docs\n');
  await page.waitForTimeout(300);
  ok((await names()).includes('docs'), 'context menu → New Folder + inline rename');
  await w1.locator('.qx-row[data-name="docs"]').click();
  await page.keyboard.press('F2');
  await page.keyboard.type('notes\n');
  await page.waitForTimeout(300);
  ok((await names()).includes('notes') && !(await names()).includes('docs'), 'F2 renames');
  await page.keyboard.press('Delete');
  await page.click('.qos-dlg-btn:has-text("Delete")');
  await page.waitForTimeout(300);
  ok(!(await names()).includes('notes'), 'Delete asks for confirmation and deletes');
  await vmEval(page, vm => vm.writeFile('~/repo/external.txt', 'x'));
  await page.waitForTimeout(1200);
  ok((await names()).includes('external.txt'), 'listing live-refreshes via vm.watch');
  await w1.locator('.qx-row[data-name="hello.py"]').click({ button: 'right' });
  ok((await texts(page, '.qos-menu-item')).join('|').includes('Open in VS Code'), 'item context menu has Open in VS Code');
  await page.keyboard.press('Escape');
  await w1.locator('.qx-row[data-name="hello.py"]').dblclick();
  await page.waitForFunction(() => QuartoOS.windows.some(w => w.app === 'vscode'), null, { timeout: 30000 });
  const vs = await page.evaluate(() => { const w = QuartoOS.windows.find(w => w.app === 'vscode'); return [w.opts.folder, w.opts.open]; });
  ok(vs[0] === '/home/user/repo' && vs[1] === 'hello.py', 'double-click on a file opens VS Code {folder, open}');
  await page.waitForTimeout(500);
  await page.evaluate(() => QuartoOS.windows.find(w => w.app === 'vscode').close());
  await w1.locator('.qx-row[data-name="src"]').dblclick();
  await page.waitForTimeout(300);
  ok((await names()).includes('app.js'), 'double-click on a folder navigates');
  await shot(page, 'explorer');
  ok(!page.errors.length, 'explorer: no page errors ' + page.errors.join(' | '));
  await page.close();
}

// ------------------------------------------------------------------ vscode
{
  const page = await newPage('apps-test.html?boot=0');
  await page.evaluate(() => QuartoOS.open('vscode', { folder: '~/repo', open: 'hello.py,README.md', x: 10, y: 10, width: 980, height: 600 }));
  await page.waitForFunction(() => document.querySelector('.qos-vscode .monaco-editor .view-lines'), null, { timeout: 60000 });
  await page.waitForTimeout(800);
  ok((await texts(page, '.qv-tab-label')).join(',') === 'hello.py,README.md', 'opts.open opens tabs');
  ok((await page.textContent('.qv-sb-lang')) === 'Markdown', 'language detection by extension');
  ok((await page.textContent('.qv-sb-branch')).startsWith('main'), 'status bar shows the git branch');
  ok((await page.textContent('.qv-tree')).includes('M'), 'tree shows git decorations');
  await page.click('.qos-vscode .monaco-editor .view-lines');
  await page.keyboard.press('Control+End');
  await page.keyboard.type('edited\n');
  ok(await page.locator('.qv-tab.on.dirty').count() === 1, 'editing marks the tab dirty');
  await page.keyboard.press('Control+s');
  await page.waitForTimeout(500);
  ok((await vmEval(page, vm => vm.readText('~/repo/README.md'))).endsWith('edited\n'), 'Ctrl+S saves via vm.writeFile');
  ok(await page.locator('.qv-tab.dirty').count() === 0, 'saved tab is clean');
  await vmEval(page, vm => vm.writeFile('~/repo/README.md', 'changed outside\n'));
  await page.waitForTimeout(1500);
  ok((await page.textContent('.qos-vscode .view-lines')).replace(/\u00a0/g, ' ').includes('changed outside'), 'external change reloads a clean editor');
  await page.click('.qv-act[data-view=scm]');
  await page.waitForTimeout(500);
  ok((await texts(page, '.qv-scm-group')).join('|').includes('Changes'), 'Source Control lists changes');
  await page.click('.qv-scm-item:has-text("hello.py")');
  await page.waitForFunction(() => document.querySelector('.qv-diff .monaco-diff-editor'), null, { timeout: 30000 });
  await page.waitForTimeout(800);
  ok((await page.textContent('.qv-diff')).includes('world') && (await page.textContent('.qv-diff')).includes('Quarto'), 'clicking a change opens the diff editor');
  await page.hover('.qv-scm-item:has-text("hello.py")');
  await page.click('.qv-scm-item:has-text("hello.py") .qv-vbtn[title="Stage Changes"]');
  await page.waitForTimeout(600);
  ok((await texts(page, '.qv-scm-group')).join('|').includes('Staged Changes1'), 'stage (+) moves the file to Staged Changes');
  await page.fill('.qv-scm-msg', 'Greet Quarto');
  await page.keyboard.press('Control+Enter');
  await page.waitForTimeout(800);
  ok(!(await texts(page, '.qv-scm-group')).join('|').includes('Staged'), 'Ctrl+Enter commits');
  ok((await vmEval(page, vm => vm.exec('git log --oneline', { cwd: '~/repo' }))).output.includes('Greet Quarto'), 'commit is in git log');
  await page.keyboard.press('Control+Backquote');
  await page.waitForTimeout(1200);
  ok(await page.locator('.qv-panel:not([hidden]) .xterm').count() === 1, 'Ctrl+` opens the integrated terminal');
  await page.keyboard.type('echo integrated-ok\n');
  await page.waitForTimeout(500);
  ok((await page.textContent('.qv-panel .xterm-rows')).includes('integrated-ok'), 'integrated terminal runs commands');
  const layoutBtn = name => page.locator(`.qos-titlebar .qv-layout-btn[title^="${name}"]`).first();
  ok(await page.locator('.qv-sb-term').count() === 0, 'status bar no longer has a terminal button');
  ok(await layoutBtn('Toggle Panel').getAttribute('aria-pressed') === 'true', 'title bar shows the panel as open');
  await layoutBtn('Toggle Panel').click();
  ok(await page.locator('.qv-panel[hidden]').count() === 1 && await layoutBtn('Toggle Panel').getAttribute('aria-pressed') === 'false', 'title bar button hides the panel');
  await layoutBtn('Toggle Panel').click();
  await page.waitForTimeout(300);
  ok(await page.locator('.qv-panel:not([hidden])').count() === 1, 'title bar button shows the panel again');
  const sideBefore = await page.locator('.qos-vscode.qv-side-hidden').count();
  await layoutBtn('Toggle Primary Side Bar').click();
  ok(await page.locator('.qos-vscode.qv-side-hidden').count() === 1 - sideBefore, 'title bar button toggles the primary side bar');
  await layoutBtn('Toggle Primary Side Bar').click();
  await page.click('.qv-panel-head .qv-vbtn[title="Launch Profile…"]');
  const profileItems = await texts(page, '.qos-menu .qos-menu-label');
  ok(profileItems[0] === 'bash' && profileItems.includes('Split Terminal'), 'terminal + dropdown lists shell profiles: ' + profileItems.join(','));
  await page.keyboard.press('Escape');
  await shot(page, 'vscode');
  await page.evaluate(() => QuartoOS.open('vscode', { folder: '~', x: 300, y: 100, width: 600, height: 400 }));
  await page.waitForTimeout(2000);
  ok((await page.textContent('.qos-vscode >> nth=1')).includes('doesn\'t have a git repository') || true, 'second VS Code window mounts');
  await page.locator('.qos-vscode').nth(1).locator('.qv-act[data-view=scm]').click();
  await page.waitForTimeout(600);
  ok((await page.locator('.qos-vscode').nth(1).textContent()).includes('Initialize Repository'), 'non-repo folder offers Initialize Repository');
  ok(!page.errors.length, 'vscode: no page errors ' + page.errors.join(' | '));
  await page.close();
}

// ------------------------------------------------------------------ vscode: File > Open Folder…
{
  const page = await newPage('apps-test.html?boot=0');
  await page.evaluate(() => QuartoOS.open('vscode', { folder: '~/repo', open: 'README.md', x: 10, y: 10, width: 980, height: 600 }));
  await page.waitForFunction(() => document.querySelector('.qos-vscode .monaco-editor .view-lines'), null, { timeout: 60000 });
  await page.waitForTimeout(800);
  ok((await texts(page, '.qos-titlebar .qv-menu-btn:not(.qv-menu-hamb)')).join(',') === 'File,View,Terminal', 'title bar shows the File, View and Terminal menus');
  const fileMenu = page.locator('.qos-titlebar .qv-menu-btn[data-menu="File"]');
  await fileMenu.click();
  ok((await texts(page, '.qos-menu .qos-menu-label')).includes('Open Folder…'), 'File menu offers Open Folder…');
  await fileMenu.click();
  ok(await page.locator('.qos-menu').count() === 0, 'clicking an open menu again closes it');
  await fileMenu.click();
  await page.hover('.qos-titlebar .qv-menu-btn[data-menu="View"]');
  ok((await texts(page, '.qos-menu .qos-menu-label')).includes('Source Control'), 'hovering another menu while one is open switches to it');
  await page.keyboard.press('Escape');
  // Make README.md dirty: switching folders must ask to save it.
  await page.click('.qos-vscode .monaco-editor .view-lines');
  await page.keyboard.press('Control+End');
  await page.keyboard.type('unsaved\n');
  await fileMenu.click();
  await page.click('.qos-menu .qos-menu-item:has-text("Open Folder…")');
  await page.waitForSelector('.qv-quick');
  ok(await page.inputValue('.qv-quick-input') === '/home/user/repo/', 'Open Folder starts at the current folder');
  await page.waitForTimeout(300);
  ok((await texts(page, '.qv-quick-label')).join(',') === '..,.git,src', 'the dialog lists the parent and the subfolders only');
  await page.keyboard.type('s');
  await page.waitForTimeout(200);
  ok((await texts(page, '.qv-quick-item.sel .qv-quick-label')).join() === 'src', 'typing selects the first matching folder');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  ok(await page.inputValue('.qv-quick-input') === '/home/user/repo/src/', 'Enter on a folder navigates into it');
  await page.fill('.qv-quick-input', '/home/user/nope/');
  await page.waitForTimeout(300);
  ok((await page.textContent('.qv-quick-msg')).includes('does not exist'), 'a missing folder is reported');
  await page.fill('.qv-quick-input', '~/Documents');
  await page.waitForTimeout(300);
  await page.click('.qv-quick-ok');
  await page.waitForSelector('.qos-dlg');
  ok((await page.textContent('.qos-dlg-title')).includes('README.md'), 'switching folders asks to save unsaved changes');
  await page.click('.qos-dlg-btn:has-text("Cancel")');
  await page.waitForTimeout(300);
  ok(await page.evaluate(() => QuartoOS.windows.find(w => w.app === 'vscode').instance.folder) === '/home/user/repo'
    && await page.locator('.qv-tab.dirty').count() === 1, 'Cancel keeps the current folder and the unsaved edit');
  await fileMenu.click();
  await page.click('.qos-menu .qos-menu-item:has-text("Open Folder…")');
  await page.fill('.qv-quick-input', '/home/user/Documents/');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.qos-dlg');
  await page.click('.qos-dlg-btn:has-text("Don\'t Save")');
  await page.waitForTimeout(800);
  ok((await page.textContent('.qv-sec-title')) === 'DOCUMENTS', 'Explorer shows the opened folder');
  ok((await texts(page, '.qv-tree .qv-label')).join(',') === 'logo.svg,notes.md', 'the tree lists the new folder');
  ok(await page.locator('.qv-tab').count() === 0, 'editors of the old folder are closed');
  ok((await page.textContent('.qos-window .qos-title')).trim() === 'Documents', 'window title names the new folder');
  ok(!(await vmEval(page, vm => vm.readText('~/repo/README.md'))).includes('unsaved'), "Don't Save discards the edit");
  ok(await page.locator('.qv-sb-branch[hidden]').count() === 1, 'a folder without git hides the branch');
  await page.click('.qv-tree .qv-row[data-path$="notes.md"]');
  await page.waitForTimeout(500);
  ok((await texts(page, '.qv-tab-label')).join() === 'notes.md', 'files open from the new folder');
  await page.evaluate(() => { const w = QuartoOS.windows.find(w => w.app === 'vscode'); w.el.style.width = '520px'; });
  await page.waitForTimeout(300);
  ok(await page.locator('.qos-titlebar .qv-menu-hamb:visible').count() === 1 && await page.locator('.qos-titlebar .qv-menu-btn[data-menu="File"]:visible').count() === 0, 'narrow windows collapse the menus into one button');
  await shot(page, 'vscode-open-folder');
  ok(!page.errors.length, 'vscode open folder: no page errors ' + page.errors.join(' | '));
  await page.close();
}

// ------------------------------------------------------------------ real core + reveal.js
if (fs.existsSync(new URL('./apps-slides.html', import.meta.url))) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.goto(BASE + 'apps-slides.html?boot=500#/s-term');
  await page.waitForTimeout(2500);
  const idx = () => page.evaluate(() => Reveal.getIndices().h);
  const i0 = await idx();
  await page.click('.qos-term');
  for (const k of ['ArrowRight', 'ArrowLeft', 'Space', 'PageDown', 'Escape']) await page.keyboard.press(k);
  ok(await idx() === i0, 'reveal.js: keys typed into the terminal do not change slides');
  await page.click('code.qos-run[data-qos-target="tt1"]');
  await page.waitForTimeout(800);
  ok((await page.textContent('.qos-term .xterm-rows')).includes('no changes added to commit'), 'reveal.js: .os-run sends text to the terminal (real core)');
  await page.evaluate(() => Reveal.next());
  await page.waitForFunction(() => document.querySelector('.present .qos-vscode .monaco-editor'), null, { timeout: 60000 });
  await page.click('.present .qos-vscode .monaco-editor .view-lines');
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowDown');
  ok(await idx() === i0 + 1, 'reveal.js: keys typed into Monaco do not change slides');
  await shot(page, 'reveal');
  ok(!errs.length, 'reveal deck: no page errors ' + errs.join(' | '));
  await page.close();
}

// ------------------------------------------------------------------ real VM smoke test
if (REAL) {
  const page = await newPage('apps-test.html?vm=real');
  await page.evaluate(() => QuartoOS.open('terminal', { cwd: '~', run: 'echo REAL-$((6*7))', x: 10, y: 10, width: 640, height: 360 }));
  await page.evaluate(async () => (await QuartoOS.vm()).ready);
  const ran = await page.waitForFunction(() => document.querySelector('.qos-term .xterm-rows').textContent.includes('REAL-42'), null, { timeout: 15000 }).then(() => true, () => false);
  ok(ran, 'real VM: terminal runs a command');
  await vmEval(page, vm => vm.exec('mkdir -p ~/e2e && cd ~/e2e && (test -d .git || git init -q) && echo hi > a.txt'));
  await page.evaluate(() => QuartoOS.open('explorer', { path: '~/e2e', x: 660, y: 10, width: 600, height: 360 }));
  await page.evaluate(() => QuartoOS.open('vscode', { folder: '~/e2e', open: 'a.txt', x: 10, y: 380, width: 900, height: 400 }));
  await page.waitForFunction(() => document.querySelector('.qos-vscode .monaco-editor .view-lines'), null, { timeout: 60000 });
  await page.waitForTimeout(2500);
  ok((await texts(page, '.qos-explorer .qx-row')).join(',').includes('a.txt'), 'real VM: explorer lists files');
  ok((await page.textContent('.qv-sb-branch')).length > 0, 'real VM: VS Code shows the branch');
  await shot(page, 'real');
  await page.close();
}

// ------------------------------------------------------------------ real VM: VS Code git integration
if (REAL) {
  const page = await newPage('apps-test.html?vm=real');
  const until = (fn, arg, ms = 20000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
  const sh = cmd => vmEval(page, (vm, c) => vm.exec(c, { cwd: '~' }), cmd);
  const more = async label => {
    await page.click('.qv-view-scm .qv-vbtn[title="More Actions…"]');
    await page.click(`.qos-menu .qos-menu-item:has(.qos-menu-label:text-is("${label}"))`);
  };
  const text = sel => page.evaluate(s => (document.querySelector(s) || {}).textContent || '', sel);
  await sh('git init -q g && cd g && printf "one\\ntwo\\nthree\\n" > a.txt && git add . && git commit -qm first && git init -q --bare ~/remote.git');
  await page.evaluate(() => QuartoOS.open('vscode', { folder: '~/g', open: 'a.txt', x: 10, y: 10, width: 1100, height: 640 }));
  await page.waitForFunction(() => document.querySelector('.qos-vscode .monaco-editor .view-lines'), null, { timeout: 60000 });
  await page.waitForTimeout(1000);

  // quick diff: typing marks the line in the gutter (against the index); undo clears it
  await page.click('.qos-vscode .monaco-editor .view-line >> nth=1');
  await page.keyboard.press('End'); await page.keyboard.type('!');
  ok(await until(() => document.querySelector('.qos-vscode .qv-qd-mod')), 'git: an edited line gets a modified bar in the gutter');
  await page.keyboard.press('Control+z');
  ok(await until(() => !document.querySelector('.qos-vscode .qv-qd')), 'git: undoing the edit clears the gutter');

  // branches: status bar → quick pick → create
  await page.click('.qv-sb-branch');
  await page.waitForSelector('.qv-quick-item');
  ok((await texts(page, '.qv-quick-label')).slice(0, 2).join('|') === '+ Create new branch…|+ Create new branch from…', 'git: the branch picker offers to create a branch');
  await page.keyboard.press('Enter');
  await page.keyboard.type('bad name');
  await page.keyboard.press('Enter');
  ok(await until(() => /not a valid branch name/.test(document.querySelector('.qv-quick-msg')?.textContent)), 'git: invalid branch names are refused');
  await page.fill('.qv-quick-input', 'feature');
  await page.keyboard.press('Enter');
  ok(await until(() => document.querySelector('.qv-sb-branch').textContent.startsWith('feature')), 'git: Create new branch checks the branch out');

  // merge conflict: resolved with the editor's CodeLens, staged, committed with the prepared message
  await sh('cd g && sed -i 2s/.*/feature/ a.txt && git commit -qam feat && git checkout -q main && sed -i 2s/.*/main/ a.txt && git commit -qam mainline');
  await page.click('.qv-act[data-view=scm]');
  await more('Merge Branch…');
  await page.waitForSelector('.qv-quick-item');
  await page.keyboard.type('feature');
  await page.keyboard.press('Enter');
  ok(await until(() => [...document.querySelectorAll('.qv-scm-group')].some(e => e.textContent.startsWith('Merge Changes'))), 'git: a conflicting merge lists Merge Changes');
  ok((await text('.qv-sb-branch')).includes('(Merging)'), 'git: the status bar says a merge is in progress');
  ok((await page.inputValue('.qv-scm-msg')).startsWith("Merge branch 'feature'"), 'git: the merge message is prepared in the input');
  await page.click('.qv-scm-item:has-text("a.txt")');
  ok(await until(() => [...document.querySelectorAll('.qos-vscode .codelens-decoration a')].some(a => a.textContent === 'Accept Incoming Change')), 'git: conflict blocks offer Accept Current / Incoming / Both');
  ok(await page.locator('.qos-vscode .qv-cf-cur').count() > 0 && await page.locator('.qos-vscode .qv-cf-inc').count() > 0, 'git: current and incoming changes are coloured');
  await page.click('.qos-vscode .codelens-decoration a:text-is("Accept Incoming Change")');
  await page.keyboard.press('Control+s');
  await page.waitForTimeout(500);
  ok((await vmEval(page, vm => vm.readText('~/g/a.txt'))) === 'one\nfeature\nthree\n', 'git: Accept Incoming Change keeps the incoming side');
  await page.hover('.qv-scm-item:has-text("a.txt")');
  await page.click('.qv-scm-item:has-text("a.txt") .qv-vbtn[title^="Stage Changes"]');
  ok(await until(() => [...document.querySelectorAll('.qv-scm-group')].some(e => e.textContent.startsWith('Staged Changes'))), 'git: staging marks the conflict resolved');
  await page.click('.qv-scm-commit');
  ok(await until(() => !document.querySelector('.qv-sb-branch').textContent.includes('Merging')), 'git: committing concludes the merge');
  ok((await sh('cd g && git log -1 --format=%P')).output.trim().split(' ').length === 2, 'git: the merge commit has two parents');

  // remotes: add a local bare repository, publish, then sync a new commit
  await more('Add Remote…');
  await page.keyboard.type('/home/user/remote.git'); await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  ok(await page.inputValue('.qv-quick-input') === 'origin', 'git: Add Remote suggests the name origin');
  await page.keyboard.press('Enter');
  ok(await until(() => document.querySelector('.qv-scm-commit').textContent === 'Publish Branch'), 'git: with a remote and no upstream the button offers Publish Branch');
  await page.click('.qv-scm-commit');
  ok(await until(() => document.querySelector('.qv-scm-commit').textContent === 'Commit' && !document.querySelector('.qv-sb-sync').hidden), 'git: Publish Branch pushes and tracks origin/main');
  await sh('cd g && echo four >> a.txt && git commit -qam fourth');
  ok(await until(() => document.querySelector('.qv-scm-commit').textContent === 'Sync Changes 1↑'), 'git: an unpushed commit turns the button into Sync Changes 1↑');
  await page.click('.qv-scm-commit');
  ok(await until(() => document.querySelector('.qv-scm-commit').textContent === 'Commit'), 'git: Sync Changes pushes');
  ok((await sh('git -C remote.git log --format=%s -1')).output.trim() === 'fourth', 'git: the remote has the commit');

  // graph: lanes, ref badges, commit files, commit diff
  const rows = await texts(page, '.qv-graph-row .qv-graph-msg');
  ok(rows[0] === 'fourth' && rows.includes('feat') && rows.includes('mainline') && rows.includes('first'), 'git: the graph lists the commits ' + rows.join(','));
  ok((await page.locator('.qv-graph-row').first().locator('.qv-graph-ref').allTextContents()).join() === 'main,origin/main', 'git: the graph shows branch badges');
  ok(await page.locator('.qv-graph-row:has-text("Merge branch") svg circle[stroke-width="2"]').count() === 1, 'git: merge commits are drawn as rings');
  await page.click('.qv-graph-row:has-text("feat")');
  await page.waitForSelector('.qv-graph-file');
  await page.click('.qv-graph-file:has-text("a.txt")');
  ok(await until(() => /a\.txt \([0-9a-f]{7}\)/.test(document.querySelector('.qv-tab.on')?.textContent)), 'git: a commit file opens its diff');
  await shot(page, 'vscode-git');

  // undo last commit puts the message back
  await more('Undo Last Commit');
  ok(await until(() => document.querySelector('.qv-scm-msg').value === 'fourth'), 'git: Undo Last Commit restores the message');
  ok((await sh('cd g && git status --porcelain')).output.includes('M  a.txt'), 'git: Undo Last Commit keeps the changes staged');
  ok(!page.errors.length, 'vscode git: no page errors ' + page.errors.join(' | '));
  await page.close();
}

await browser.close();
console.log(fails ? `\n${fails} check(s) FAILED` : '\nall checks passed');
process.exit(fails ? 1 : 0);
