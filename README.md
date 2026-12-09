# Quarto OS

A [Quarto](https://quarto.org) extension that renders **macOS-style windows**, a **fake
desktop** and a **real Linux VM** — terminal, VS Code-like editor, Finder-like file
explorer — inside HTML documents, websites and reveal.js slides. Built for teaching:
show `git` in a terminal next to an explorer that displays `.git` and an editor with
source control, all running in the reader's browser.

**Try it: <https://jansim.github.io/quarto-os/>** (a desktop in your browser) · **Docs: <https://jansim.github.io/quarto-os/docs/>**

![Quarto OS: windows, a terminal, VS Code and an explorer on one page](docs/examples/assets/screenshot.png)

- **Content windows** around any Markdown: images, video, code, callouts — inline,
  side by side, or floating and draggable; light and dark chrome.
- **Apps on a real VM**: `terminal`, `vscode`, `explorer` (and `browser`), all backed by
  one Linux VM per page, powered by [unkernel](https://github.com/pithings/unkernel): a
  real Linux kernel compiled to WebAssembly. `git` is ready at once; other commands
  install on first use. No server needed.
- **R and Python** in the VM: `r` and `python` consoles, and the editor runs `.R` and
  `.py` files with its Run button. Plots from R and matplotlib open in a Plots window.
- **Desktop** with wallpaper, menubar, dock and shortcut icons; multiple instances of each app.
- **Launch buttons**, **links** and **desktop shortcuts** that open apps, VM files and pages,
  and clickable **run snippets** that type commands into a terminal (or R / Python code
  into a console).
- **Lazy**: pages only load a small core; xterm.js, Monaco and the VM are loaded when a
  window needs them.
- **Self-contained**: build the VM assets once and the rendered site works offline.

## Install

```bash
quarto add jansim/quarto-os
```

Then enable the filter in a document's front matter or in `_quarto.yml`:

```yaml
filters:
  - quarto-os
```

## Usage

````markdown
::: {.os-window title="hello.py"}
```python
print("Hello from a window!")
```
:::

::: {#shell .os-window app="terminal" height="300px" cwd="~"}
:::

Click to run: `python3 --version`{.os-run target="shell"}

::: {#r1 .os-window app="r" height="300px"}
:::

`hist(rnorm(100))`{.r .os-run}

{{< os vscode folder="~/repo" open="README.md" >}}
{{< os explorer path="~" >}}

::: {#desk .os-desktop height="520px" dock="terminal,vscode,explorer"}
::: {.os-window app="terminal" x=40 y=40 width=520 height=300}
:::
:::

[New terminal]{.os-launch app="terminal" target="desk" cwd="~/repo"}
[Edit fit.R]{.os-link file="~/repo/fit.R"}

::: {.os-desktop height="520px"}
[fit.R]{.os-shortcut file="~/repo/fit.R" window="editor"}
[The docs](docs/index.qmd){.os-shortcut window="web"}
:::
````

### Window attributes

| Attribute | Meaning |
|---|---|
| `app` | `content` (default), `terminal`, `vscode`, `explorer`, `browser`, `r`, `python` |
| `title` | Title bar text |
| `width`, `height` | CSS lengths; bare numbers are px |
| `x`, `y` | Position when floating (desktop, slide, or `float=true`): px or a CSS length (`40%`) |
| `float` | `true` → absolutely positioned and draggable over its container |
| `#id` | Target for `.os-run` snippets and launchers; `window` of links and shortcuts |
| `theme` | `light` / `dark` chrome |
| `state` | `normal` / `minimized` / `maximized` (desktop only) |
| terminal | `cwd`, `run` (command typed once the shell is ready; `;`-separated ok) |
| vscode | `folder` (workspace root; none → no folder open), `open` (comma-separated files) |
| explorer | `path` (start directory), `hidden` (show dotfiles, default `true`) |
| browser | `url`, `controls` (`false` hides back/forward, reload and the address bar; default `true`) |
| r, python | `cwd`, `run` (code typed once the console is ready) |
| plot | none: a Plots window on the page gets the plots instead of one that opens by itself |

Desktops (`.os-desktop`) take `height` (default `480px`), `dock` (default
`terminal,vscode,explorer,browser`), `menubar` (default `true`), `title`, `wallpaper` and
`shortcuts` (`left` or `right`) and `folder` (e.g. `~/Desktop`: once the VM runs, the
desktop's shortcuts become files there and the two stay in step both ways).

### Launchers, links and shortcuts

`.os-launch` (a button), `.os-link` (a link) and `.os-shortcut` (a desktop icon) open an
app; they take any window attribute, plus:

| Attribute | Meaning |
|---|---|
| `app` | Defaults from what is given: `file` → `vscode`, a link target or `url` → `browser`, `path` → `explorer`, else `terminal` |
| `file` | A file of the VM to open in the editor (its folder becomes the workspace) |
| `window` | Id of a window to reuse: a browser goes to the link, the editor opens the file; if it isn't open, a new window gets this id |
| `target` | Desktop to open on |
| `icon` | An app name or an image path (default: the file's type, a web page, a folder, or the app) |
| `external` | `true` → an ordinary link to a new tab |

On a desktop, shortcuts line up in a column of icons; a `::: {.os-folder title="Examples"}`
div groups shortcuts into a folder icon that opens a window listing them. A Markdown link
(`[Docs](docs/index.qmd){.os-shortcut}`) opens its page in a browser window.

### Document options

```yaml
quarto-os:
  theme: light            # default chrome theme (light|dark)
  vm:
    asset-base: https://jansim.github.io/quarto-os/vm-assets/
    memory: 512           # guest RAM in MiB
    boot-timeout: 120000  # milliseconds
    packages: [jq, tree]  # nixpkgs packages to install at boot (commands or attributes)
    nix: true             # offer missing commands from nixpkgs (no relay needed)
    nix-cache: true       # keep those downloads in the browser's Cache Storage
    network: true         # guest internet via a Wisp relay (true, false or wss:// URL)
    persist: false        # keep VM file changes across reloads (IndexedDB)
    cache-id: quarto-os   # IndexedDB name for those changes
    autoboot: false       # boot on page load instead of on first VM window
    setup: |              # bash script run once per fresh VM before apps attach
      mkdir -p ~/repo
```

The full reference is on the [docs site](https://jansim.github.io/quarto-os/docs/#reference).

## How it works

- `quarto-os.lua` turns the Markdown syntax into plain HTML with JSON options and
  attaches the small core (`quarto-os.js` + `quarto-os.css`).
- The core draws windows and desktops and lazy-loads app modules (`apps/*.js`) when a
  window needs them.
- The apps share **one VM per page** (`vm/vm.js`).
  [unkernel](https://github.com/pithings/unkernel) runs a real Linux kernel as
  WebAssembly and boots in well under a second. Its guest is Alpine Linux with
  `bash` and `git`, read on demand from a compressed image on the static asset host.
  Terminals are guest ptys; file operations and `exec()` run as guest programs
  (uid 1000), so there is no agent of our own.
- Type a missing command in a terminal (`jq`, `htop`, `rg`, …) and it is offered from
  [nixpkgs](https://github.com/NixOS/nixpkgs) and installed after a `[Y/n]` prompt;
  `nixpkg NAME` installs one by hand and `vm.packages` at boot. The page itself downloads
  the packages from `cache.nixos.org`, which allows cross-origin requests, so this needs
  no relay and works on any host (`vm/nix.js`). Only what you install is fetched;
  glibc, which nearly all packages share, is already in the image, and the page keeps
  every download in Cache Storage, so a second visit asks `cache.nixos.org` for nothing.
  Commands nixpkgs lacks fall back to `apk` through the guest network (a
  [Wisp](https://github.com/MercuryWorkshop/wisp-protocol) relay; unkernel's only
  accepts known origins, so set `vm.network` to your own `wss://…` relay for that).
- The VM works on ordinary static hosts, including GitHub Pages. It needs no
  cross-origin isolation headers or service worker.
- Changes are temporary by default. `persist: true` keeps the guest's file changes
  (home and installed packages) in IndexedDB; setup reruns only if its script changed.
- The R and Python consoles (`apps/console.js`) are VM terminals running `R` or
  `python3`. The published image has R and Python with numpy and matplotlib; its files
  are read on demand, so they cost nothing until used. At boot the page installs two
  small hooks (`vm/plots.js`): R draws on a display-list device and, after each top-level
  call or before a new page, saves a page that changed as a PNG; matplotlib gets a
  backend that saves figures on `plt.show()` (and, in the REPL, after each statement).
  Both then request `http://qos.page/plot`, which the page answers itself (unkernel's
  `fetchRoutes`): it reads the PNG and shows it in a Plots window.

Limitations: needs a browser with
[JSPI](https://github.com/WebAssembly/js-promise-integration) (Chrome/Edge 137+,
Firefox 153+, Safari 27+). Uncached files of the image need the asset host. See the
[docs](https://jansim.github.io/quarto-os/docs/#limitations).

## Development

```
_extensions/quarto-os/   the extension (Lua filter, core JS/CSS, apps/, vm/, vendor/)
index.qmd                the site's home page: a full-screen desktop
docs/                    docs (docs/index.qmd) and example pages (docs/examples/)
_quarto.yml              site config (rendered to GitHub Pages)
dev/vm/                  VM asset build (unkernel runtime, guest image, Monaco)
dev/                     test harnesses and a static dev server
```

- **Build the VM assets** (Node 24+): `npm ci --prefix dev/vm && node dev/vm/build.mjs`
  writes the ignored `vm-assets/` in about half a minute. It sets up the guest inside
  unkernel itself, so no Docker or cross compiler is needed. Add tools to the image
  with `--packages "python3 nano"` (Alpine package names); the published image is built
  with `--packages "python3 py3-numpy py3-matplotlib R"`. With R, the build removes R's
  message translations and its Tcl/Tk and X11 parts (there is no display), together with
  the libraries only they use, and checks that the rest still links. It also writes the nixpkgs
  package index (`nix/`, from [nix-index-database](https://github.com/nix-community/nix-index-database))
  and puts glibc into the image for `vm.nix`; `--no-nix` skips both. With an `mkfs.erofs` that
  has zstd (erofs-utils ≥ 1.8; `MKFS_EROFS=/path/to/mkfs.erofs`) the image is
  compressed, otherwise it is about twice as large (fine for offline use).
- **Self-contained / offline site**: build the assets, then render with
  `vm: asset-base: vm-assets/` and `resources: [vm-assets/]` in `_quarto.yml` (as this
  repository's docs do). The runtime, guest, Monaco and xterm.js then all come from the
  site itself; only on-demand package installs need the internet.
- **Render the docs site**: `quarto render` (outputs to `_site/`).
- **Serve it locally**: `node dev/server.mjs _site 8000 nocoi`.
- **Test**: with `node dev/server.mjs . 8203 nocoi` running, `node dev/vm-test.mjs`
  and `node dev/apps-e2e.mjs --real`. The consoles, plots and the editor's Run button:
  `node dev/console-test.mjs 8203` (needs an image with R and Python).

- **Regenerate the demo assets** (image + looping video, needs ffmpeg + Playwright):
  `node dev/docs-assets.mjs`; the README screenshot comes from
  `node dev/docs-screenshot.mjs` (with the dev server running on port 8204).

### Publishing the examples

`.github/workflows/publish.yml` renders the site and deploys `_site/` to GitHub Pages
on every push to `main` (or manually via *Run workflow*). In the repository settings,
set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**.

## Licensing

- [unkernel](https://github.com/pithings/unkernel): its SDK is MIT licensed and its
  kernel GPL-2.0. The Alpine guest packages keep their own licenses (Linux, Git, Bash
  and BusyBox are copyleft). The VM assets include `SOURCES.txt` with source links
  and `packages.txt` with exact package versions.
- xterm.js and Monaco Editor are MIT licensed. R (GPL-2 | GPL-3) and Python (PSF) in the
  published image keep their own licenses. The demo images and video were
  generated for this project.
