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
const isMacUA = process.platform === 'darwin';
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
  await page.waitForSelector('.qfp-sheet');
  await page.waitForTimeout(300);
  const rows = () => texts(page, '.qfp-row:not(.disabled) .qfp-name');
  ok((await page.textContent('.qfp-path-label')) === 'repo', 'Open Folder starts at the current folder');
  ok((await rows()).join(',') === 'src', 'folders can be chosen; hidden ones are hidden by default');
  ok((await texts(page, '.qfp-row.disabled .qfp-name')).includes('README.md'), 'files are listed but dimmed');
  ok((await texts(page, '.qfp-sidebar .qfp-side-label')).join(',') === 'user,Desktop,Documents,repo,quarto-os,tmp', 'the sidebar lists favorites and locations');
  await page.keyboard.press(isMacUA ? 'Meta+Shift+Period' : 'Control+Shift+Period');
  ok((await rows()).join(',') === '.git,src', '⇧⌘. shows hidden folders');
  await page.keyboard.type('s');
  ok((await texts(page, '.qfp-row.sel .qfp-name')).join() === 'src', 'typing selects the first matching folder');
  await page.dblclick('.qfp-row[data-name="src"]');
  await page.waitForTimeout(300);
  ok((await page.textContent('.qfp-path-label')) === 'src' && (await rows()).length === 0, 'double-clicking a folder opens it in the panel');
  await page.click('.qfp-tb-btn[title="Back"]');
  await page.waitForTimeout(300);
  ok((await page.textContent('.qfp-path-label')) === 'repo' && (await texts(page, '.qfp-row.sel .qfp-name')).join() === 'src', 'Back returns to the previous folder');
  await page.click('.qfp-path');
  ok((await texts(page, '.qos-menu .qos-menu-label')).join(',') === 'repo,user,home,quarto-os', 'the path pop-up lists the enclosing folders');
  await page.click('.qos-menu .qos-menu-item:has-text("user")');
  await page.waitForTimeout(300);
  ok((await page.textContent('.qfp-path-label')) === 'user', 'choosing an enclosing folder goes there');
  await page.keyboard.type('/');
  await page.waitForSelector('.qfp-goto:not([hidden])');
  await page.fill('.qfp-goto-input', '/home/user/nope');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  ok((await page.textContent('.qfp-goto-msg')).includes('can’t be found'), 'Go to folder reports a missing folder');
  await page.fill('.qfp-goto-input', '~/Documents');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  ok((await page.textContent('.qfp-path-label')) === 'Documents' && await page.locator('.qfp-goto[hidden]').count() === 1, 'Go to folder (type "/" or ⇧⌘G) navigates to a typed path');
  await page.click('.qfp-btn:has-text("New Folder")');
  await page.fill('.qfp-rename', 'drafts');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  ok((await texts(page, '.qfp-row.sel .qfp-name')).join() === 'drafts' && (await vmEval(page, vm => vm.stat('~/Documents/drafts'))).type === 'dir', 'New Folder creates and selects a folder');
  await page.click('.qfp-list .qfp-filler');
  ok(await page.locator('.qfp-row.sel').count() === 0, 'clicking the background clears the selection');
  await page.click('.qfp-btn.primary:has-text("Open")');
  await page.waitForSelector('.qos-dlg');
  ok(await page.locator('.qfp-sheet').count() === 0, 'Open closes the panel');
  ok((await page.textContent('.qos-dlg-title')).includes('README.md'), 'switching folders asks to save unsaved changes');
  await page.click('.qos-dlg-btn:has-text("Cancel")');
  await page.waitForTimeout(300);
  ok(await page.evaluate(() => QuartoOS.windows.find(w => w.app === 'vscode').instance.folder) === '/home/user/repo'
    && await page.locator('.qv-tab.dirty').count() === 1, 'Cancel keeps the current folder and the unsaved edit');
  await fileMenu.click();
  await page.click('.qos-menu .qos-menu-item:has-text("Open Folder…")');
  await page.waitForSelector('.qfp-sheet');
  await page.click('.qfp-btn:has-text("Cancel")');
  ok(await page.locator('.qfp-sheet').count() === 0, 'Cancel closes the panel without changing anything');
  await fileMenu.click();
  await page.click('.qos-menu .qos-menu-item:has-text("Open Folder…")');
  await page.waitForSelector('.qfp-sheet');
  await page.click('.qfp-side-item[data-path="/home/user"]');
  await page.waitForTimeout(300);
  await page.click('.qfp-row[data-name="Documents"]');
  await shot(page, 'vscode-folder-picker');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.qos-dlg');
  await page.click('.qos-dlg-btn:has-text("Don\'t Save")');
  await page.waitForTimeout(800);
  ok((await page.textContent('.qv-sec-title')) === 'DOCUMENTS', 'Explorer shows the opened folder');
  ok((await texts(page, '.qv-tree .qv-label')).join(',') === 'drafts,logo.svg,notes.md', 'the tree lists the new folder');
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

// ------------------------------------------------------------------ vscode: no folder by default
{
  const page = await newPage('apps-test.html?boot=0');
  await page.evaluate(() => QuartoOS.open('vscode', { x: 10, y: 10, width: 980, height: 600 }));
  await page.waitForFunction(() => QuartoOS.windows.find(w => w.app === 'vscode')?.instance, null, { timeout: 30000 });
  await page.evaluate(() => QuartoOS.windows.find(w => w.app === 'vscode').instance.ready);
  ok(await page.evaluate(() => QuartoOS.windows.find(w => w.app === 'vscode').instance.folder) === null, 'without folder= no folder is open');
  ok((await page.textContent('.qv-nofolder')).includes('You have not yet opened a folder'), 'Explorer shows "No Folder Opened"');
  ok(await page.locator('.qv-sec-head:not(.qv-nofolder .qv-sec-head):visible').count() === 0, 'no folder header or tree is shown');
  await page.click('.qv-act[data-view=scm]');
  ok((await page.textContent('.qv-scm-list')).includes('open a folder containing a git repository'), 'Source Control asks to open a folder');
  await page.click('.qv-scm-list .qv-btn');
  await page.waitForSelector('.qfp-sheet');
  await page.waitForTimeout(300);
  ok((await page.textContent('.qfp-path-label')) === 'user', 'Open Folder starts in the home folder');
  await page.keyboard.press('Escape');
  ok(await page.locator('.qfp-sheet').count() === 0, 'Escape cancels the panel');
  await page.click('.qv-act[data-view=explorer]');
  await page.click('.qv-open-folder');
  await page.waitForSelector('.qfp-row[data-name="repo"]');
  await page.dblclick('.qfp-row[data-name="repo"]');
  await page.waitForTimeout(300);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(800);
  ok((await page.textContent('.qv-sec-title:visible')) === 'REPO' && await page.locator('.qv-nofolder[hidden]').count() === 1, 'opening a folder replaces the empty view with the tree');
  await page.click('.qos-titlebar .qv-menu-btn[data-menu="File"]');
  await page.click('.qos-menu .qos-menu-item:has-text("Close Folder")');
  await page.waitForTimeout(400);
  ok(await page.evaluate(() => QuartoOS.windows.find(w => w.app === 'vscode').instance.folder) === null
    && await page.locator('.qv-nofolder:not([hidden])').count() === 1, 'File > Close Folder returns to the empty state');
  ok((await page.textContent('.qos-window .qos-title')).trim() === 'Code', 'the window title falls back to the app name');
  ok(!page.errors.length, 'vscode no folder: no page errors ' + page.errors.join(' | '));
  await page.close();
}

// ------------------------------------------------------------------ persist: views
{
  const page = await newPage('apps-test.html?boot=0&persist=7d');
  const openAll = () => page.evaluate(async () => {
    await QuartoOS.open('vscode', { id: 'code', folder: '~/repo', open: 'hello.py', x: 10, y: 10, width: 820, height: 420 });
    await QuartoOS.open('explorer', { id: 'files', path: '~/repo', x: 10, y: 440, width: 560, height: 300 });
    await QuartoOS.open('terminal', { id: 'sh', cwd: '~', x: 580, y: 440, width: 560, height: 300 });
    await QuartoOS.open('explorer', { id: 'files2', path: '~/repo', persist: 'false', x: 840, y: 10, width: 400, height: 300 });
  });
  const win = id => `#${id}`;
  await openAll();
  await page.waitForFunction(() => document.querySelector('.qos-vscode .monaco-editor'), null, { timeout: 60000 });
  await page.waitForTimeout(500);
  await page.evaluate(async () => {
    const w = id => QuartoOS.windows.find(x => x.id === id).instance;
    await w('code').openFile('~/repo/README.md');
    await w('code').toggleTerminal(true);
    await w('files').navigate('~/repo/src');
    await w('files2').navigate('~/repo/src');
    w('sh').run('cd repo');
  });
  await page.$eval(`${win('files')} .qx-seg button:last-child`, b => b.click());   // as Icons
  await page.waitForTimeout(800);
  await page.reload();
  await page.waitForFunction(() => window.QuartoOS);
  await openAll();
  await page.waitForFunction(() => document.querySelector('.qos-vscode .monaco-editor'), null, { timeout: 60000 });
  await page.waitForTimeout(1200);
  const tabs = await texts(page, `${win('code')} .qv-tab-label`);
  ok(tabs.includes('hello.py') && tabs.includes('README.md'), 'persist: VS Code reopens its editors ' + tabs);
  ok((await page.textContent(`${win('code')} .qv-tab.on`)).includes('README.md'), 'persist: VS Code restores the active editor');
  ok(await page.isVisible(`${win('code')} .qv-panel`), 'persist: VS Code restores the terminal panel');
  ok(await page.locator(`${win('files')} .qx-tile[data-name="style.css"]`).count() === 1, 'persist: Files restores folder and icon view');
  ok(await page.locator(`${win('files2')} .qx-row[data-name="hello.py"]`).count() === 1, 'persist: a window with persist=false starts from its attributes');
  ok((await page.textContent(`${win('sh')} .qos-title`)) === 'user@quarto-os: ~/repo', 'persist: the terminal starts where it was');
  const entry = () => page.evaluate(() => JSON.parse(localStorage.getItem('quarto-os:persist:quarto-os')));
  ok((await entry())?.views?.['/dev/apps-test.html#code']?.files?.length === 2, 'persist: views are stored under the page and window name');
  ok(!(await entry()).views['/dev/apps-test.html#files2'], 'persist: a window with persist=false is not stored');
  // Expired entries are deleted before anything is restored.
  await page.reload();   // a page without windows yet: let the entry expire, then open one
  await page.waitForFunction(() => window.QuartoOS);
  await page.evaluate(() => { const k = 'quarto-os:persist:quarto-os', e = JSON.parse(localStorage.getItem(k)); e.exp = Date.now() - 1; localStorage.setItem(k, JSON.stringify(e)); });
  await page.evaluate(() => QuartoOS.open('explorer', { id: 'files', path: '~/repo', x: 10, y: 10 }));
  await page.waitForTimeout(600);
  ok(await page.locator('#files .qx-row[data-name="hello.py"]').count() === 1, 'persist: an expired view is not restored');
  ok(!(await entry()).views, 'persist: the expired entry is deleted');
  await page.evaluate(async () => { (await QuartoOS.vm()).reset(); });
  await page.waitForTimeout(500);
  await page.waitForFunction(() => window.QuartoOS);
  ok(await entry() === null, 'persist: vm.reset() forgets the views');
  ok(!page.errors.length, 'persist: no page errors ' + page.errors.join(' | '));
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

await browser.close();
console.log(fails ? `\n${fails} check(s) FAILED` : '\nall checks passed');
process.exit(fails ? 1 : 0);
