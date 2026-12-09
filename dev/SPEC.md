# Quarto OS — internal architecture spec

This is the contract between the pieces of the extension. Every module must
follow it so the pieces can be developed independently.

## Goal

A Quarto extension (`_extensions/quarto-os/`) that renders macOS-style windows
(title bar with traffic lights, rounded corners, soft shadows) in HTML docs,
websites and reveal.js slides. Windows hold arbitrary content (images, video,
code blocks, markdown) or "apps": a terminal, a VS Code-like editor and a
Finder-like file explorer, all backed by ONE shared headless Linux VM per page
(unkernel: a Linux kernel compiled to WebAssembly). Optional fake desktop (wallpaper, menubar, dock) that launches windows,
multiple instances of the same app allowed. Built for teaching (e.g. git in
the terminal + VS Code + explorer showing `.git`).

Bundle size matters: the core (`quarto-os.js` + `quarto-os.css`) must stay
small (target < 60 KB unminified total) and is the only thing loaded on every
page. Everything heavy is lazy-loaded the first time it's needed:
xterm (vendored), Monaco and unkernel (VM assets, see dev/vm/), the VM layer.

## File layout / ownership

```
_extensions/quarto-os/
  _extension.yml          core
  quarto-os.lua           core   (filter + `os` shortcode)
  quarto-os.js            core   (classic script, defines window.QuartoOS)
  quarto-os.css           core
  apps/terminal.js        apps   (ES module)
  apps/explorer.js        apps   (ES module)
  apps/vscode.js          apps   (ES module)
  apps/apps.css           apps   (lazy-loaded by the apps themselves)
  vendor/xterm/...        apps   (xterm.js + fit addon + css, vendored)
  vm/vm.js                vm     (ES module)
dev/vm/build.mjs          vm     (builds vm-assets/: unkernel runtime, guest image, Monaco)
dev/                      test harnesses (prefix your files: vm-*, core-*, apps-*)
dev/server.mjs            shared static server WITH COOP/COEP headers + Range
                          support: `node dev/server.mjs <root> <port>`
_quarto.yml, index.qmd, docs/, .github/workflows/, README.md   site
```

The repo root is itself a Quarto website project (so `_extensions/` is found);
it renders `index.qmd` (the home page: a full-screen desktop), `docs/index.qmd` and
`docs/examples/*.qmd` to `_site/` for GitHub Pages.

## Authoring syntax (handled by quarto-os.lua)

Enable with `filters: [quarto-os]` in the document/project YAML.

### Windows

````markdown
::: {.os-window title="cat.jpg" width="420px" height="300px"}
![](cat.jpg)
:::

::: {.os-window title="hello.py"}
```python
print("hi")
```
:::

::: {.os-window #t1 app="terminal" title="bash" height="320px" cwd="~/repo" run="git status"}
:::

{{< os terminal title="bash" height="300px" >}}
{{< os vscode folder="~/repo" open="README.md" >}}
{{< os explorer path="~" >}}
{{< os browser url="https://quarto.org" >}}
````

Window attributes (all optional):

| attr | meaning |
|---|---|
| `app` | `content` (default; wraps the div's markdown), `terminal`, `vscode`, `explorer`, `browser` |
| `title` | title bar text (default: app title) |
| `width`, `height` | CSS lengths; bare numbers mean px |
| `x`, `y` | position when floating (inside a desktop, a slide, or `float=true`): px or any CSS length |
| `float` | `true` → absolutely positioned & draggable over its container instead of in the flow |
| `id` | via `#id`; used by `.os-run target=` |
| `theme` | `light` / `dark` chrome for this window |
| `state` | `normal` / `minimized` / `maximized` (desktop only) |
| terminal | `cwd`, `run` (command typed after the shell starts; `;`-separated ok) |
| vscode | `folder` (workspace root; absent → no folder open), `open` (comma-separated files relative to folder, else `~`) |
| explorer | `path` (start dir), `hidden` (`true` shows dotfiles; default true) |
| browser | `url`, `controls` (`false` → no toolbar: back/forward, reload, address bar, open in new tab; default true) |

Paths may start with `~` (= VM home, `/home/user`).

### Desktop

````markdown
::: {.os-desktop #desk height="520px" dock="terminal,vscode,explorer" wallpaper="..."}
::: {.os-window app="terminal" x=40 y=40 width=520 height=300}
:::
:::
````

`height` default `480px`; `dock` default `terminal,vscode,explorer,browser`;
`menubar` default `true`; `title` = app name shown in the menubar; `shortcuts`
`left` (default) / `right` = side of the shortcut icon column.
The menubar shows the focused window's menus: File (New Window, except for Plots;
Close Window), the app's own menus (`instance.menus`) and Window (Minimize, Zoom, the
desktop's windows); with no window focused, File offers a new window of each dock app.
Nested `.os-window`s become floating windows inside the desktop.

### Launchers, links, shortcuts and run snippets

```markdown
[New terminal]{.os-launch app="terminal" target="desk" cwd="~/repo"}
[fit.R]{.os-link file="~/repo/fit.R"}
[fit.R]{.os-shortcut file="~/repo/fit.R" window="editor"}
[Docs](docs/index.qmd){.os-shortcut window="web"}
`git status`{.os-run target="t1"}
```

- `.os-launch` (button), `.os-link` (link), `.os-shortcut` (icon above a label) all
  open an app with window attributes, plus `file` (VM file for the editor: sets
  `folder` = its directory, `open` = the file), `window` (id of a window to reuse:
  browser → `navigate(url)`, vscode → `openFile`, explorer → `navigate(path)`,
  terminal/console → `run`; else open a new window with that id), `icon` (app name or
  image URL; default: file-type document for `file`, web page for a URL, folder for
  `path`, else the app icon), `external=true` (plain link, new tab).
  `app` defaults: `file` → vscode, link href / `url` → browser, `path` → explorer,
  else terminal. On a Link the href is the URL (Ctrl/⌘-click keeps browser behaviour).
  `::: {.os-folder title=…}` (→ `<div class="qos-folder" data-qos-opts>`) becomes a
  folder shortcut (`button.qos-shortcut.qos-folder-sc`); its shortcuts move into a
  `.qos-folder-items` list shown in a content window on click (one window per folder).
  Desktop `folder="~/Desktop"`: after the VM is ready (never boots it), apps/desktop-sync.js
  writes the shortcuts there once (one `sh` call; link/app → NAME.desktop with
  `X-QuartoOS=<json opts>`, file/path → symlink, .os-folder → dir; marker in
  ~/.cache/quarto-os) and then follows the folder with vm.watch (folder dirs only while
  their window is open): new entries → icons, removed → icons go; context menu / Delete
  removes the file. Files opens .desktop/.url files through QuartoOS.launch.
  Shortcuts inside a `.os-desktop` are moved into a `.qos-shortcuts` icon column;
  new desktop windows then cascade from right of that column.

- `.os-launch` → a button; each click opens a NEW window instance (any window
  attribute may be given). Target resolution when `target` is absent: inside a
  reveal.js slide → floating in that slide; else the only `.os-desktop` on the
  page if exactly one; else floating over the page (fixed overlay layer).
- `.os-run` (inline code or code block) → clickable; sends the text + Enter to
  terminal `target` (a window id), else the most recently focused terminal,
  else opens a new floating terminal and runs it there.

### Document options

```yaml
quarto-os:
  theme: light            # default chrome theme (light|dark)
  vm:
    asset-base: https://jansim.github.io/quarto-os/vm-assets/
    memory: 512
    boot-timeout: 120000
    network: true         # Wisp relay for on-demand installs (true | false | wss:// URL)
    persist: false        # keep VM file changes across reloads (IndexedDB)
    cache-id: quarto-os   # IndexedDB name for those changes
    autoboot: false       # boot on page load instead of on first VM window
    setup: |              # bash script run once per (fresh) VM as `user` before apps attach
      mkdir -p ~/repo
```

## DOM contract (Lua output → JS)

- Window: `<div class="qos-window" id="…" data-qos-opts='{"app":"terminal","title":"bash",…}'>…children…</div>`
  (children only for `app=content`). All attributes from the markdown go into
  the JSON object (`x`,`y`,`width`,`height` kept as strings).
- Desktop: `<div class="qos-desktop" id="…" data-qos-opts='{…}'>…qos-window children…</div>`
- Launcher: `<button type="button" class="qos-launch" data-qos-opts='{…, "target":"desk"}'>label</button>`
- Link / shortcut: `<button type="button" class="qos-link|qos-shortcut" data-qos-opts='{"app":…}'>label</button>`,
  or for Markdown links `<a href="…" class="qos-link|qos-shortcut" data-qos-opts='{…}'>label</a>`
  (`external` adds `target="_blank" rel="noopener"`). Lua fills in the default `app`.
- Run: `<code class="qos-run" data-qos-target="t1">git status</code>`; for code
  blocks the `<div class="sourceCode">`/`<pre>` gets class `qos-run` and the
  `data-qos-target` attribute.
- Config: `<script type="application/json" id="quarto-os-config">{…}</script>`
  in the head, with the `quarto-os:` YAML normalised to camelCase keys plus
  `"usesVM": true|false` (any VM app on the page incl. docks and launchers).
- Lua attaches `quarto-os.js` + `quarto-os.css` as an html dependency
  (`apps/`, `vm/`, `vendor/` shipped as dependency `resources`). VM assets are
  separately published and configured by `vm.asset-base`.

## Core JS API (`window.QuartoOS`, defined by quarto-os.js)

```js
QuartoOS.config            // parsed config object
QuartoOS.baseUrl           // URL of the extension folder (from document.currentScript.src)
QuartoOS.open(app, opts)   // → Promise<Win>; opts as window attributes + {target, content}
QuartoOS.vm()              // → Promise<VM> (lazy import of vm/vm.js; singleton)
QuartoOS.run(text, target) // os-run behaviour
QuartoOS.launch(opts, origin) // launcher/link/shortcut behaviour (app defaults, `file`, `window` reuse)
QuartoOS.fileIcon(name)    // data: URL of a document icon badged with the file type
QuartoOS.loadScript(url)   // classic <script>, cached; hides window.define while loading (AMD clash with Monaco)
QuartoOS.loadCSS(url)      // cached <link rel=stylesheet>
QuartoOS.apps              // registry {name: {title, icon (svg string), module, vm, size:[w,h]}}
QuartoOS.windows           // live list of Win
QuartoOS.lastTerminal      // most recently focused terminal Win (or null)
```

`Win` (what an app receives):

```js
win.id, win.app, win.opts
win.el                     // outer .qos-window element
win.body                   // .qos-body element: the app renders into this; it fills the window below the title bar
win.setTitle(text)
win.focus(); win.close(); win.minimize(); win.maximize()
win.on(event, cb)          // 'resize' (size changed or became visible), 'focus', 'blur', 'close'
win.isVisible()
win.instance               // whatever the app's mount() resolved to
```

## App module contract (`apps/*.js`, ES modules)

```js
export async function mount(win, opts, os) {
  // render into win.body; may call os.vm(), os.open(), os.loadScript() …
  return {           // instance (all optional)
    focus() {}, dispose() {},
    run(text) {},    // terminal only: type text + "\r" once the shell is ready
    menus: {         // menubar menus: {Name: () => [{label, kbd, disabled, action} | '-']}
      Edit: () => [],  // a File menu is merged into the core's File menu
    },
  };
}
```

The core shows a lightweight placeholder while the module loads and calls
`instance.dispose()` when the window closes. Apps open other apps through
`os.open('vscode', {folder, open})` etc. The VS Code app's integrated terminal
reuses `apps/terminal.js` (export a helper such as `createTerminal(el, opts, os)`).

## VM API (`vm/vm.js`, ES module)

```js
export async function createVM(config /* QuartoOS.config.vm */, { baseUrl }) → vm
vm.ready                    // Promise resolved when the guest answers
vm.home                     // "/home/user"
vm.on('status', cb)         // boot progress strings, e.g. "Booting Linux…"
vm.on('activity', cb)       // debounced after terminal output/exec, used to refresh views
vm.on('load', cb)           // {bytes, ms} while a program's files download from the image on first
                            // use (terminals show a "Loading …" badge after 400 ms); null once done
vm.openSession({cols, rows, cwd, cmd, env}) → Promise<Session>   // pty running bash -l (or cmd)
  session.write(str | Uint8Array); session.resize(cols, rows)
  session.onData(cb /* Uint8Array */); session.onExit(cb /* code */); session.close()
vm.ls(path)       → Promise<[{name, type:'file'|'dir'|'link'|'other', size, mtime}]>  // no . / ..
vm.stat(path)     → Promise<{type, size, mtime} | null>
vm.readFile(path) → Promise<Uint8Array>;   vm.readText(path) → Promise<string>
vm.writeFile(path, data /* string|Uint8Array */) → Promise<void>
vm.exec(cmd, {cwd}) → Promise<{code, output}>   // sh -c as user, stdout+stderr merged
vm.mkdir(path); vm.remove(path /* recursive */); vm.rename(from, to)
vm.watch(dir, cb) → unsubscribe   // cb(entries) when the listing changes (polling, nudged by 'activity')
vm.save()         // with persist: flush file changes to IndexedDB now
vm.reset()        // wipe the persisted changes and reload the page
```

`~` in any path argument expands to `vm.home`. Errors reject with `Error`
whose message is human readable.

## Runtime implementation

`vm/vm.js` runs [unkernel](https://github.com/pithings/unkernel): sessions are guest
ptys (`spawn`), file operations and `exec()` are guest programs (`exec`/`spawn` over
vsock), and `persist` uses unkernel's IndexedDB data disk. `dev/vm/build.mjs`
builds the guest (unkernel's Alpine image + bash, git) inside unkernel itself.
No COOP/COEP or service worker is required.
