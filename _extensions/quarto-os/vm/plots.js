// Quarto OS: R and matplotlib plots open in a Plots window of the page.
//
// R draws on a display-list-only device; after each top-level call (and before each new
// page) it replays a page that changed into a PNG. matplotlib gets a backend of its own
// that sends figures on plt.show() and, in the Python REPL, after each statement.
// Both write a PNG to /tmp/quarto-os-plots and tell the page with a request to
// http://qos.page/plot (see vm.js), which reads the file and removes it.

export const HOST = 'qos.page';
export const DIR = '/tmp/quarto-os-plots';
const PLOT_URL = `http://${HOST}/plot`;

const R_HOOK = String.raw`## Quarto OS: plots open in a Plots window of the page.
## options(quartoos.plot.size = c(width, height)) sets their size in inches;
## QOS_PLOTS=0 in the environment turns this off.
local({
  ## (capabilities() and png() warn about the X11 module, which the image leaves out)
  if (Sys.getenv("QOS_PLOTS") == "0" || !isTRUE(suppressWarnings(capabilities("cairo")))) return(invisible())
  e <- new.env()
  e$devs <- integer(); e$page <- 0L; e$n <- 0L; e$last <- NULL
  ours <- function() { d <- grDevices::dev.cur(); d > 1L && d %in% e$devs }
  send <- function(p) {
    e$n <- e$n + 1L
    f <- sprintf("${DIR}/r-%d-%d.png", Sys.getpid(), e$n)
    size <- getOption("quartoos.plot.size", c(7, 5))
    cur <- grDevices::dev.cur()
    ok <- tryCatch(suppressWarnings({
      grDevices::png(f, width = size[1], height = size[2], units = "in", res = 192, type = "cairo")
      tryCatch(grDevices::replayPlot(p), finally = grDevices::dev.off())
      TRUE
    }), error = function(err) FALSE)
    grDevices::dev.set(cur)
    if (!ok || !file.exists(f)) return(invisible()) # a blank page makes no file
    url <- sprintf("${PLOT_URL}?lang=r&scale=2&id=%d-%d&file=%s", Sys.getpid(), e$page, basename(f))
    system2("wget", c("-q", "-O", "/dev/null", shQuote(url)), wait = FALSE, stdout = FALSE, stderr = FALSE)
  }
  flush <- function() {
    if (e$page == 0L || !ours()) return(invisible())
    p <- tryCatch(grDevices::recordPlot(), error = function(err) NULL)
    if (is.null(p) || is.null(p[[1]]) || identical(p, e$last)) return(invisible())
    e$last <- p
    send(p)
  }
  newpage <- function() if (ours()) { flush(); e$page <- e$page + 1L; e$last <- NULL }
  options(device = function(...) {
    size <- getOption("quartoos.plot.size", c(7, 5))
    grDevices::pdf(NULL, width = size[1], height = size[2])
    grDevices::dev.control("enable")
    e$devs <- c(e$devs, grDevices::dev.cur())
    e$page <- e$page + 1L; e$last <- NULL
  })
  setHook("before.plot.new", newpage)
  setHook("before.grid.newpage", newpage)
  addTaskCallback(function(...) { try(flush(), silent = TRUE); TRUE }, name = "quarto-os plots")
  reg.finalizer(e, function(e) try(flush(), silent = TRUE), onexit = TRUE)
})
`;

const MPL_BACKEND = String.raw`"""Quarto OS: matplotlib figures open in a Plots window of the page.

plt.show() sends the open figures and closes them; in the Python REPL, figures
also go out after each statement that changed them.
"""
import itertools
import os
import sys
import urllib.request

import matplotlib
from matplotlib._pylab_helpers import Gcf
from matplotlib.backend_bases import FigureManagerBase, _Backend
from matplotlib.backends.backend_agg import FigureCanvasAgg

_ids = itertools.count(1)
_files = itertools.count(1)
_dirty = []


def send(fig):
    if not hasattr(fig, "_qos_id"):
        fig._qos_id = "%d-%d" % (os.getpid(), next(_ids))
    name = "py-%d-%d.png" % (os.getpid(), next(_files))
    fig.savefig("${DIR}/" + name, format="png", dpi=fig.dpi * 2)
    _dirty[:] = [f for f in _dirty if f is not fig]  # saving marks it changed
    try:
        urllib.request.urlopen("${PLOT_URL}?lang=python&scale=2&id=%s&file=%s" % (fig._qos_id, name), timeout=30).close()
    except Exception as e:
        print("quarto-os: could not show the figure (%s)" % e, file=sys.stderr)


def flush():
    figs = [f for f in _dirty if any(m.canvas.figure is f for m in Gcf.get_all_fig_managers())]
    del _dirty[:]
    for f in figs:
        send(f)


class FigureCanvasQOS(FigureCanvasAgg):
    def draw_idle(self, *args, **kwargs):
        if not any(f is self.figure for f in _dirty):
            _dirty.append(self.figure)


class FigureManagerQOS(FigureManagerBase):
    def show(self):
        send(self.canvas.figure)


@_Backend.export
class _BackendQOS(_Backend):
    FigureCanvas = FigureCanvasQOS
    FigureManager = FigureManagerQOS

    @staticmethod
    def show(*args, **kwargs):
        del _dirty[:]
        for m in Gcf.get_all_fig_managers():
            send(m.canvas.figure)
        Gcf.destroy_all()


class _Prompt(str):
    """sys.ps1 that sends the figures changed by the last statement before each prompt."""
    def __str__(self):
        try:
            flush()
        except Exception as e:
            print("quarto-os: %s" % e, file=sys.stderr)
        return str.__str__(self)


if hasattr(sys, "ps1") and not isinstance(sys.ps1, _Prompt):
    matplotlib.interactive(True)
    sys.ps1 = _Prompt(sys.ps1)
`;

/** The script (run as root at boot) that installs both hooks, for what the image has of R and matplotlib. */
export const guestSetup = () => `mkdir -p ${DIR} && chmod 1777 ${DIR}
if [ -d /usr/lib/R/etc ]; then
  cat > /usr/lib/R/etc/quarto-os-plots.R <<'QOS_EOF'
${R_HOOK}QOS_EOF
  f=/usr/lib/R/etc/Rprofile.site
  grep -qs quarto-os-plots "$f" || echo 'source("/usr/lib/R/etc/quarto-os-plots.R")' >> "$f"
fi
for d in /usr/lib/python3*/site-packages; do
  [ -d "$d/matplotlib" ] || continue
  cat > "$d/quarto_os_mpl.py" <<'QOS_EOF'
${MPL_BACKEND}QOS_EOF
  rc=$d/matplotlib/mpl-data/matplotlibrc
  grep -qs quarto_os_mpl "$rc" || printf '\\nbackend: module://quarto_os_mpl\\n' >> "$rc"
done
`;

/**
 * Answers http://qos.page/plot?lang=&id=&scale=&file=: onPlot({id, lang, scale, path}) gets
 * the PNG's path in the guest (the page reads the file and removes it).
 */
export function pageHandler(onPlot) {
  return (req) => {
    const u = new URL(req.url), q = u.searchParams, file = q.get('file') || '';
    if (u.pathname !== '/plot' || !/^[\w.-]+\.png$/.test(file)) return new Response('not found\n', { status: 404 });
    const lang = q.get('lang') || '';
    onPlot({ id: `${lang}-${q.get('id') || file}`, lang, scale: Number(q.get('scale')) || 1, path: `${DIR}/${file}` });
    return new Response('ok\n');
  };
}
