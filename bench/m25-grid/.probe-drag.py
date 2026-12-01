"""Throwaway: WHY DOES A DRAG OUT OF `files` NOT BEGIN? Dot-prefixed, so serve.py hides it."""
import os
import pathlib
import sys
import threading
import time

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parent.parent
sys.path.insert(0, str(REPO / "scripts"))

import bidi  # noqa: E402
import serve  # noqa: E402

sys.path.insert(0, str(HERE))
fd = __import__("firefox-desk".replace("-", "_")) if False else None  # noqa

STATS = """JSON.stringify((() => {
  const I = globalThis.INDEX || {}
  const host = I.host
  const shell = I.shell
  const desk = shell ? shell.desktopEntry() : null
  const frames = [...host.frames].map(([id, e]) => ({
    id, title: String(e.win.titleText || ''), surfaced: Boolean(e.surface), term: Boolean(e.term),
    z: Number(e.win.el.style.zIndex || 0),
    rect: (() => { const r = e.win.bodyEl.getBoundingClientRect()
      return { x: Math.round(r.left), y: Math.round(r.top),
               w: Math.round(r.width), h: Math.round(r.height) } })() }))
  return { stats: host.stats, drag: host.drag, lastDrag: host.lastDrag, frames,
           desk: desk ? desk.id : 0 }
})())"""

TERMTEXT = """JSON.stringify((() => {
  const host = (globalThis.INDEX || {}).host
  const out = []
  for (const [id, e] of host.frames) if (e.term) out.push([id, (e.term.el.textContent||'').slice(-300)])
  return out
})())"""


def main() -> int:
    os.chdir(REPO)
    httpd = serve.Server(("127.0.0.1", 0), serve.Handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    url = "http://127.0.0.1:%d/www/index.html" % httpd.server_address[1]
    print(url)
    with bidi.Firefox(width=1560, height=1010) as ff:
        ff.navigate(url)
        for _ in range(40):
            st = ff.evaluate("String((globalThis.INDEX||{}).state||'')")
            if st == "done":
                break
            time.sleep(0.5)
        time.sleep(2)
        info = ff.evaluate(STATS)
        print("frames  %s" % info["frames"])
        term = next(f for f in info["frames"] if f["term"])
        tp = {"x": term["rect"]["x"] + 40, "y": term["rect"]["y"] + 30}
        ff.click(tp["x"], tp["y"])
        time.sleep(0.4)
        d = os.environ.get("DIR", "/usr/share")
        if d != "/usr/share":
            ff.type_keys("mkdir -p %s\n" % d)
            time.sleep(1.5)
            ff.type_keys("echo hello-probe > %s/pdrop.txt\n" % d)
            time.sleep(1.5)
            ff.type_keys("echo hello-two > %s/pnext.txt\n" % d)
            time.sleep(1.5)
        ff.type_keys("files %s &\n" % d)
        time.sleep(5)
        info = ff.evaluate(STATS)
        print("frames  %s" % info["frames"])
        files = next(f for f in info["frames"] if f["title"].startswith("files"))
        print("stats   %s" % info["stats"])

        # WHAT THE SURFACE ITSELF RECEIVES, counted on the element the host wired.
        ff.evaluate("""(() => {
          const el = (globalThis.INDEX||{}).host.frames.get(%d).surface.el
          globalThis.__ev = []
          for (const t of ['pointerdown','mousedown','pointermove','pointerup','pointerleave']) {
            el.addEventListener(t, (e) => globalThis.__ev.push(
              t + ':' + (e.buttons|0) + '@' + (e.clientX|0) + ',' + (e.clientY|0)), true)
          }
          return 1 })()""" % files["id"])

        # THE ROW'S OWN GEOMETRY, asked of `FILES_METRICS` exactly as the gate does.
        aim = ff.evaluate("""(async () => {
          const m = await import('/src/bin/files.mjs')
          const M = m.FILES_METRICS
          const el = (globalThis.INDEX||{}).host.frames.get(%d).surface.el
          const r = el.getBoundingClientRect()
          return JSON.stringify({ x: Math.round(r.left + M.NAME_X + 10),
                                  y: Math.round(r.top + M.rowMid(0, 0)),
                                  viewTop: M.VIEW_TOP, rowH: M.ROW_H,
                                  top: Math.round(r.top) })
        })()""" % files["id"])
        print("aim     %s" % aim)
        row = {"x": aim["x"], "y": aim["y"]}
        spot = {"x": 650, "y": 44}
        # WHAT THE GATE DOES THAT THIS DID NOT: take the caret back to the terminal AFTER the
        # `files` window opened, and type there, before the drag.
        if os.environ.get("REFOCUS"):
            ff.click(tp["x"], tp["y"])
            time.sleep(0.4)
            ff.type_keys("ls %s\n" % d)
            time.sleep(1.5)
            print("refocused and typed in the terminal")
        print("under row  %s" % ff.evaluate(
            "JSON.stringify((() => { const e = document.elementFromPoint(%d,%d);"
            " return { tag: e && e.tagName, cls: String(e && e.className) } })())"
            % (row["x"], row["y"])))
        ff.drag(row, spot, steps=14)
        time.sleep(2)
        info = ff.evaluate(STATS)
        print("events  %s" % ff.evaluate("JSON.stringify(globalThis.__ev.slice(0,6))"))
        print("count   %s" % ff.evaluate("globalThis.__ev.length"))
        print("stats   %s" % info["stats"])
        print("lastDrag %s" % info["lastDrag"])
        for tid, text in ff.evaluate(TERMTEXT):
            print("term %s  %s" % (tid, " ".join(text.split())[-220:]))
    httpd.shutdown()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
