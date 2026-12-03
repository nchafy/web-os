#!/usr/bin/env python3
"""M25's second survey, TAKEN BEFORE ANYTHING IS MOVED: the half of the two grids that is not
arithmetic.

STALE AS A RIG. THE NUMBERS STAND AND THE RE-RUN CANNOT HAPPEN — and that is a property of this
file's SUBJECT having been deleted, not of its readings. Every clause below drives the page-side
`IconView` on a live page: `shell.desktopEntry().icons`, its `report().grid`, its `.desk-icon`
nodes, a real rubber band over them. M25 deleted that renderer (`docs/DECISIONS.md` D43), so there
is nothing on any page for this to drive: `entry.icons` does not exist
(`grep -c "entry.icons" src/wm/winhost.mjs` -> 0) and `view.report()` would throw on `undefined`.

IT REFUSES RATHER THAN THROWING, which is the difference between stale and broken. The preflight in
`run()` below asks the page whether a page-side icon view is there at all and exits 3 with the
reason named, so a reader meets the staleness instead of a `TypeError` from inside a page script.

WHAT IT MEASURED IS STILL CITED AND STILL TRUE: the 92x77 box against the 86x88 cell, the 6 px of
hit-box overlap, and the 19,947-point quantizer/hit-test split are constraint 320's own figures and
`docs/DECISIONS.md` D43 rests on them. `bench/m19-hover/` is the precedent and the rule is the same
one: a probe can go stale as a rig while every number it read was read correctly, and the staleness
is recorded where a reader meets it rather than hidden by weakening a clause.

WHAT REPLACED IT. The arithmetic half is `bench/m25-arrange/probe.mjs` (37 of 37) over
`FILES_METRICS`, which is the one grid now; the ROLE half is `bench/m25-role/probe.py` on a real
kernel; and the page-side READING of a drawn grid — labels, cells, the selection off the fill
colour — is `www/deskgrid.mjs`, asserted by `check_m14`'s PROOF 7.

WHY IT IS NOT IN `probe.mjs`. `bench/m25-grid/probe.mjs` compares the two grids' exported
arithmetic and that covers the fill order, the inverses and the degenerate boxes. Three facts this
milestone turns on are NOT in any export:

  1. WHAT RECTANGLE A DESKTOP ICON ACTUALLY OCCUPIES. `.desk-icon` declares `width: ICON_CELL_W`
     and lets its HEIGHT follow its content — a CSS grid with two padding values and a label clamped
     to two lines. So the icon's box is not `ICON_CELL_W x ICON_CELL_H`, and the rubber band
     intersects the box rather than the cell. A folder view's cell is declared on both axes. If the
     two differ, moving the desktop onto a declared cell CHANGES WHICH ICONS A BAND TAKES, and that
     is a reader-visible behaviour change rather than a refactor.
  2. WHETHER THE DESKTOP'S BAND IS PREDICTABLE FROM ITS OWN GRID. A check outside the process can
     only assert a band against a rectangle it can compute. This drives a REAL band with real
     Chrome input and compares the view's own selection against the prediction `boxForCell` plus the
     cell size makes.
  3. WHAT `WROLE_DESKTOP` REALLY GIVES A WINDOW, read off the live host rather than off the source:
     which renderer is live, whether the window is surfaced, whether it has a taskbar button, where
     it sits in the stack, and what `overflow` its client area carries.

AND ONE MECHANISM QUESTION, ASKED LAST BECAUSE IT MUTATES THE DESKTOP. `src/wm/winhost.mjs`'s
`#role` says a window is a TEXT window, a SURFACE window or the DESKTOP and that exactly one
renderer is live. M25's shape requires a window that is the DESKTOP *and* surfaced — so the probe
posts a `win-surface` for the desktop window through the host's own public `handle` and reports
whether the icon view survived it. That is the PAGE's half of the mechanism and it is measured here
rather than guessed at.

    python3 bench/m25-grid/probe.py
    python3 bench/m25-grid/probe.py --headed
    python3 bench/m25-grid/probe.py --control        # the prediction made from the MEASURED rects

IT IS 13 OF 14 AND EXITS 1, AND THE RED CLAUSE IS THE ANSWER RATHER THAN A FAULT IN THE PROBE.
`...AND STILL PREDICTABLE FOR A BAND IN THE GAP BETWEEN THE BOX AND THE CELL` asks whether the
desktop's band can be predicted from the grid the view reports. It cannot: a band drawn in the
strip below an icon's measured box and inside its declared cell takes NOTHING while the cell says
it should take that icon. `--control` predicts from the measured rects instead and the clause turns
green, which is what identifies the cause. So the desktop's band is assertable only by a driver
that measures the DOM, and a declared cell changes which icons a band takes.

IT DRIVES THE BARE URL of `www/m14.html`, which is the Windows 7 desktop (constraint 283) — not
`?proofs=1`, whose proofs stage their own windows and move the icons out from under a band.

EVERY FIGURE IS CSS px AT dpr 1. There is no device-px reading here and none is wanted: the error
that cost M16 a milestone was a CSS-px box handed to something that takes device px.
"""
from __future__ import annotations

import argparse
import functools
import json
import pathlib
import sys
import threading
import time

HERE = pathlib.Path(__file__).resolve()
REPO = HERE.parents[2]
sys.path.insert(0, str(REPO / "scripts"))

import cdp  # noqa: E402
import serve as serve_mod  # noqa: E402

#: A viewport wide enough that the desktop's grid has several columns AND tall enough that a column
#: holds several icons, because the fill order is down a column: a band over one column is the
#: gesture that tells an intersection rule from a containment one.
VIEW_W = 1100
VIEW_H = 760


def serve_repo() -> tuple[object, int]:
    """The repo root with COOP/COEP, on a port the OS picks. `serve.Server` and `serve.Handler`,
    because the COOP/COEP headers have one definition and `www/m14.html` needs a SharedArrayBuffer.
    """
    serve_mod.Handler.isolate = True
    handler = functools.partial(serve_mod.Handler, directory=str(REPO))
    httpd = serve_mod.Server(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


def settle(page, ms: int = 250) -> None:
    page.evaluate(f"new Promise(r=>setTimeout(r,{ms}))", await_promise=True)


#: THE DESKTOP, AS THE LIVE HOST HOLDS IT. Everything here is read off the objects the product
#: built: `M14.shell.desktopEntry()` is the shell's own accessor and `entry.icons` is the real
#: `IconView`. Nothing is reconstructed.
#:
#: `boxes` IS THE MEASURED RECT PER ICON and `cells` is what the view DECIDED, which are the two
#: halves of question 1 — a check asserting only the second would pass for a grid whose own
#: cell-to-pixel map is wrong, which is `IconView.report`'s own argument.
STATE = r"""(() => {
  const shell = globalThis.M14 && globalThis.M14.shell
  if (!shell || !shell.desktopEntry) return { error: 'no shell on the page' }
  const entry = shell.desktopEntry()
  if (!entry) return { error: 'no window holds WROLE_DESKTOP' }
  const view = entry.icons
  if (!view) return { error: 'the desktop window has no icon view' }
  const rep = view.report()
  const viewRect = view.el.getBoundingClientRect()
  const body = entry.win.bodyEl
  const boxes = [...view.el.querySelectorAll('.desk-icon')].map((n) => {
    const r = n.getBoundingClientRect()
    const label = n.querySelector('.desk-label')
    return {
      index: Number(n.dataset.index),
      label: label ? label.textContent : '',
      lines: label ? Math.round(label.getBoundingClientRect().height
        / parseFloat(getComputedStyle(label).lineHeight || '0')) : 0,
      x: r.left - viewRect.left, y: r.top - viewRect.top, w: r.width, h: r.height,
    }
  })
  return {
    win: entry.id,
    role: entry.role,
    surfaced: Boolean(entry.surface),
    texty: Boolean(entry.term),
    iconView: Boolean(entry.icons),
    renderers: [entry.term && 'term', entry.surface && 'surface',
      entry.icons && 'icons'].filter(Boolean),
    canvases: body.querySelectorAll('canvas').length,
    bodyOverflow: getComputedStyle(body).overflow,
    bodyRect: (() => { const r = body.getBoundingClientRect()
      return { x: r.left, y: r.top, w: r.width, h: r.height } })(),
    viewRect: { x: viewRect.left, y: viewRect.top, w: viewRect.width, h: viewRect.height },
    zIndex: getComputedStyle(entry.win.el).zIndex,
    lowestZ: Math.min(...[...shell.host.frames.values()]
      .map((e) => Number(getComputedStyle(e.win.el).zIndex) || 0)),
    hasCaption: entry.win.el.querySelector('.window-title')
      ? getComputedStyle(entry.win.el.querySelector('.window-title')).display : 'absent',
    grips: [...entry.win.el.querySelectorAll('.window-grip')]
      .filter((g) => getComputedStyle(g).display !== 'none').length,
    prog: entry.prog,
    /* A SLOT IS KEYED BY PROGRAM NAME — `slot.key` is the group key, which is `progName(prog)` and
       NOT the URL `entry.prog` holds. The first spelling of this compared the key against the URL,
       which can never match: the clause passed over a bar that had a desktop button in it. Keys
       are reported beside it, because a clause over an empty slot list would pass for an empty
       bar. */
    taskbarSlots: shell.report().slots.map((s) => s.key),
    taskbarHasDesktop: null,
    grid: rep.grid,
    cells: rep.cells,
    boxes,
    placed: rep.placed,
    icons: rep.icons,
    labels: rep.labels,
    selected: rep.selected,
    windows: [...shell.host.frames.values()]
      .filter((e) => e.role !== entry.role)
      .map((e) => { const r = e.win.el.getBoundingClientRect()
        return { id: e.id, prog: e.prog, x: r.left, y: r.top, w: r.width, h: r.height } }),
  }
})()"""

#: THE PREDICTION, MADE FROM THE DESKTOP'S OWN EXPORTS. `boxForCell` and the grid the view reports
#: are imported live, so this is what a check outside the process could compute — and the question
#: is whether the band's real answer matches it.
#:
#: `--control` PREDICTS FROM THE MEASURED RECTS INSTEAD, and it is a DIAGNOSIS rather than a
#: breakage: if the cell-based prediction is wrong and the rect-based one is right, then the cause
#: is the divergence between the cell a view assigns and the box CSS gives it — and not anything
#: about the band. A control that only broke something would not say which of those it is.
PREDICT = r"""((band, measured) => import('/bench/m25-grid/iconview.mjs').then(async (D) => {
  const shell = globalThis.M14.shell
  const view = shell.desktopEntry().icons
  const rep = view.report()
  const vr = view.el.getBoundingClientRect()
  const cell = { w: rep.grid.cellW, h: rep.grid.cellH }
  /* THE CELL IS THE VIEW'S OWN, read out of `report().grid`, and the origin is `report().cells` —
     which is what a check outside the process has. The measured world reads the same nodes'
     `getBoundingClientRect`, so the only difference between the two predictions is the EXTENT. */
  const boxes = measured
    ? [...view.el.querySelectorAll('.desk-icon')].map((n) => {
        const r = n.getBoundingClientRect()
        return { index: Number(n.dataset.index),
          x: r.left - vr.left, y: r.top - vr.top, w: r.width, h: r.height }
      })
    : rep.cells.map((c) => ({ index: c.index, x: c.x, y: c.y, w: cell.w, h: cell.h }))
  const hits = []
  for (const box of boxes) {
    if (band.x < box.x + box.w && band.x + band.w > box.x
      && band.y < box.y + box.h && band.y + band.h > box.y) hits.push(box.index)
  }
  return {
    from: measured ? 'measured rects' : 'the declared cell',
    cell,
    predicted: hits.sort((a, b) => a - b),
  }
}))(BAND_JSON, CONTROL_JSON)"""


#: A MULTI-LINE SOURCE AND NOT A CONCATENATION OF LINES. The first spelling of this joined its
#: statements with no separator after a `continue`, which the parser read as `continue e` — a
#: LABELLED continue — and the run died with `Undefined label 'e'`. A `\n` between statements is
#: what lets ASI do its job.
CLEAR_ICONS = r"""(() => {
  const shell = globalThis.M14.shell
  const desk = shell.desktopEntry()
  const moved = []
  for (const e of shell.host.frames.values()) {
    if (!desk || e.id === desk.id) continue
    e.win.box = { ...e.win.box, x: 620, y: 420 }
    e.win.apply()
    moved.push({ id: e.id, prog: e.prog })
  }
  return { moved }
})()"""


#: IS THE ICON'S HEIGHT A FUNCTION OF ITS LABEL? Every name on today's desktop fits one line, so
#: the measured heights are uniform BY LUCK and a probe that reported that as "the box is one
#: number" would be reporting a property of this directory's filenames. This publishes a long name
#: through `IconView.setItems` — the view's own entry, the one the kernel's `win-items` calls — and
#: measures the box again. `WITEM_DESKTOP` is imported rather than spelled.
#:
#: IT LEAVES THE DESKTOP HOLDING ITS OWN ROWS, so it runs after the band and before the mechanism
#: reading. The publishing process is not involved and is not told; nothing is asserted about it.
LABEL_PROBE = r"""import('/src/abi.mjs').then((A) => {
  const view = globalThis.M14.shell.desktopEntry().icons
  const before = view.report()
  const long = 'a name long enough to wrap onto a second line'
  view.setItems([
    { icon: 0, flags: A.WITEM_DESKTOP, label: 'Short' },
    { icon: 0, flags: A.WITEM_DESKTOP, label: long },
  ])
  const vr = view.el.getBoundingClientRect()
  const boxes = [...view.el.querySelectorAll('.desk-icon')].map((n) => {
    const r = n.getBoundingClientRect()
    return { label: n.querySelector('.desk-label').textContent, w: r.width, h: r.height }
  })
  view.setItems(before.labels.map((label) => ({ icon: 0, flags: A.WITEM_DESKTOP, label })))
  return { boxes, restored: view.report().icons }
})"""


#: DOES THE DESKTOP GET A TASKBAR BUTTON? Asked through `progName` — the shell's OWN group key —
#: imported from `src/wm/icons.mjs` rather than derived from the URL here. A comparison against
#: `entry.prog` (a URL) can never match, and that spelling passed over a bar that could have had a
#: desktop button in it.
TASKBAR_CHECK = r"""import('/src/wm/icons.mjs').then((I) => {
  const shell = globalThis.M14.shell
  const entry = shell.desktopEntry()
  const name = I.progName(entry.prog)
  const keys = shell.report().slots.map((s) => s.key)
  return { name, keys, hasDesktop: keys.includes(name) }
})"""


def drag(page, x0: float, y0: float, x1: float, y1: float) -> None:
    """A REAL rubber band: press, two moves, release. Two moves and not one, because
    `IconView.#beginBand` only starts banding after `BAND_PX` of travel and the selection is
    computed on every move — a single move to the far corner would still work, and two is what a
    hand does.
    """
    page.call("Input.dispatchMouseEvent", type="mousePressed", x=x0, y=y0,
              button="left", buttons=1, clickCount=1, pointerType="mouse")
    mx, my = (x0 + x1) / 2, (y0 + y1) / 2
    for (x, y) in ((mx, my), (x1, y1)):
        page.call("Input.dispatchMouseEvent", type="mouseMoved", x=x, y=y,
                  button="left", buttons=1, pointerType="mouse")
    page.call("Input.dispatchMouseEvent", type="mouseReleased", x=x1, y=y1,
              button="left", buttons=0, clickCount=1, pointerType="mouse")


def clear_the_icons(page) -> dict:
    """Move every application window off the icon column, and report what moved.

    IT IS NOT A CONVENIENCE. `www/m14.html`'s own `clearTheIcons` exists for the same measured
    reason: the terminal's default box covers the first icon, so a band drawn over the icon column
    lands on a WINDOW and the desktop never sees the press. A probe that skipped this would read
    an empty selection and call the band broken.
    """
    return page.evaluate(CLEAR_ICONS)


def run(headed: bool, control: bool):
    """The readings, or a STRING naming why this probe cannot run at all.

    A STRING AND NOT AN EXCEPTION, so the staleness arrives as a sentence a reader can act on
    rather than as a traceback out of a page script. `main` prints it and exits 3.
    """
    httpd, port = serve_repo()
    out: dict = {"viewport": {"w": VIEW_W, "h": VIEW_H}, "control": control}
    args = () if headed else ("--headless=new",)
    try:
        with cdp.Browser(extra_args=args) as browser:
            page = browser.page()
            page.emulate_device(width=VIEW_W, height=VIEW_H, scale_factor=1, mobile=False)
            page.navigate(f"http://127.0.0.1:{port}/www/m14.html")
            deadline = time.time() + 90
            while time.time() < deadline:
                st = page.evaluate(
                    "(() => ({ shell: Boolean(globalThis.M14 && globalThis.M14.shell),"
                    " s: String((globalThis.M14||{}).state || '') }))()")
                if st and st.get("shell"):
                    break
                time.sleep(0.4)
            else:
                raise SystemExit("the m14 desktop never published a shell")
            settle(page, 700)
            # THE PREFLIGHT THAT MAKES THIS PROBE STALE RATHER THAN BROKEN. Every clause below
            # drives the page-side `IconView`, and M25 deleted it (D43): `entry.icons` is gone, so
            # `shell.desktopEntry().icons` is `undefined` and `view.report()` throws from inside a
            # page script — which reads as a harness fault rather than as the deletion it is. ASKED
            # OF THE PAGE and not assumed from the source, because a bench that decided this by
            # reading `src/` could be wrong about the tree it is actually serving.
            live = page.evaluate(
                "(() => { const s = globalThis.M14 && globalThis.M14.shell;"
                " const d = s && s.desktopEntry ? s.desktopEntry() : null;"
                " return { frame: Boolean(d), icons: Boolean(d && d.icons),"
                "          surface: Boolean(d && d.surface),"
                "          nodes: document.querySelectorAll('.desk-icon').length } })()")
            if not (live or {}).get("icons"):
                return (
                    "STALE AS A RIG, and refusing rather than throwing: this probe drives the "
                    "PAGE-SIDE `IconView` and M25 deleted it (docs/DECISIONS.md D43). The desktop "
                    "window on this page reports icons=%s surface=%s with %s `.desk-icon` node(s), "
                    "so there is nothing here to band, select or measure a cell box on. THE "
                    "NUMBERS THIS PROBE TOOK STILL STAND and are cited by constraint 320 and D43; "
                    "what cannot happen is the re-run. See this file's header for what replaced "
                    "each half." % ((live or {}).get("icons"), (live or {}).get("surface"),
                                    (live or {}).get("nodes")))
            out["liveView"] = live
            out["isolated"] = page.evaluate("self.crossOriginIsolated === true")
            out["moved"] = clear_the_icons(page)
            settle(page, 300)
            out["state"] = page.evaluate(STATE)
            if out["state"].get("error"):
                raise SystemExit(f"the desktop is not readable: {out['state']['error']}")
            out["taskbar"] = page.evaluate(TASKBAR_CHECK, await_promise=True)

            # ---- THE BAND, over the first column, in the view's own coordinates ----
            st = out["state"]
            vr = st["viewRect"]
            boxes = sorted(st["cells"], key=lambda c: (c["x"], c["y"]))
            if len(boxes) < 3:
                raise SystemExit(f"only {len(boxes)} icon(s) on the desktop; a band over a column "
                                 "needs at least three")
            grid = st["grid"]
            # THE BAND STARTS ON BARE DESKTOP AND IS DRAGGED BACK OVER THE COLUMN, which is not a
            # style choice: `IconView.#press` sends a press that lands on an icon to
            # `#beginIconDrag`, so a band started inside cell 0 DRAGS THAT ICON instead — measured,
            # `bands: 0, clicks: 1`, and the probe read the press's own selection as a band's.
            #
            # The far corner is one column clear of the icons, and the near corner is inside cell 0
            # — so an intersection rule takes the icons the band crosses and a containment rule
            # takes none of them.
            far_x = max(b["x"] for b in boxes) + 2 * grid["cellW"]
            band = {
                "x": boxes[0]["x"] + 4,
                "y": boxes[0]["y"] + 4,
                "w": far_x - (boxes[0]["x"] + 4),
                "h": 2 * grid["cellH"],
            }
            out["band"] = band
            out["band_from"] = {"x": far_x, "y": band["y"]}
            drag(page, vr["x"] + far_x, vr["y"] + band["y"],
                 vr["x"] + band["x"], vr["y"] + band["y"] + band["h"])
            settle(page, 300)
            out["after_band"] = page.evaluate(
                "(() => { const v = globalThis.M14.shell.desktopEntry().icons"
                " ; const r = v.report()"
                " ; return { selected: r.selected, bands: r.bands, banding: r.banding,"
                "            clicks: r.clicks } })()")
            pred = (PREDICT
                    .replace("BAND_JSON", json.dumps(band))
                    .replace("CONTROL_JSON", "true" if control else "false"))
            out["prediction"] = page.evaluate(pred, await_promise=True)

            # ---- AND THE DECISIVE BAND: one drawn in the GAP between the two rectangles ----
            # The band above spans a whole column, so the cell and the box agree about it and the
            # prediction clause is satisfied by either rule — which verifies nothing. This one is a
            # thin strip BELOW each icon's measured box and INSIDE its declared cell, so the two
            # rules give different answers and the real one says which governs.
            mb = sorted(st["boxes"], key=lambda b: (b["x"], b["y"]))
            gap_top = mb[0]["y"] + mb[0]["h"] + 1
            gap_bot = mb[0]["y"] + grid["cellH"] - 1
            out["gap"] = {"top": gap_top, "bottom": gap_bot, "boxH": mb[0]["h"],
                          "cellH": grid["cellH"]}
            if gap_bot <= gap_top:
                out["gap"]["skipped"] = "the measured box is as tall as the cell: no gap to aim at"
            else:
                far_x2 = max(b["x"] for b in boxes) + 2 * grid["cellW"]
                band2 = {"x": mb[0]["x"] + 4, "y": gap_top,
                         "w": far_x2 - (mb[0]["x"] + 4), "h": gap_bot - gap_top}
                out["band2"] = band2
                page.evaluate(
                    "globalThis.M14.shell.desktopEntry().icons.select([])")
                drag(page, vr["x"] + far_x2, vr["y"] + band2["y"],
                     vr["x"] + band2["x"], vr["y"] + band2["y"] + band2["h"])
                settle(page, 300)
                out["after_band2"] = page.evaluate(
                    "(() => { const r = globalThis.M14.shell.desktopEntry().icons.report()"
                    " ; return { selected: r.selected, bands: r.bands } })()")
                pred2 = (PREDICT
                         .replace("BAND_JSON", json.dumps(band2))
                         .replace("CONTROL_JSON", "true" if control else "false"))
                out["prediction2"] = page.evaluate(pred2, await_promise=True)

            out["labels"] = page.evaluate(LABEL_PROBE, await_promise=True)

            # ---- AND THE MECHANISM, LAST, BECAUSE IT CHANGES THE DESKTOP ----
            # `handle` is the host's own public entry for a kernel message, so this is the page's
            # half of `win_surface` reaching a desktop window — the state M25's shape needs.
            out["resurface"] = page.evaluate(
                "(() => { const shell = globalThis.M14.shell"
                " ; const entry = shell.desktopEntry()"
                " ; shell.host.handle({ t: 'win-surface', win: entry.id, w: 320, h: 200 })"
                " ; const body = entry.win.bodyEl"
                " ; return { surfaced: Boolean(entry.surface), iconView: Boolean(entry.icons),"
                "   canvases: body.querySelectorAll('canvas').length,"
                "   iconNodes: body.querySelectorAll('.desk-icon').length,"
                "   views: body.querySelectorAll('.icon-view').length } })()")
    finally:
        httpd.shutdown()
    return out


def score(out: dict) -> list[tuple[str, bool, str]]:
    st = out.get("state") or {}
    grid = st.get("grid") or {}
    boxes = st.get("cells") or []
    after = out.get("after_band") or {}
    pred = out.get("prediction") or {}
    res = out.get("resurface") or {}
    measured = st.get("boxes") or []
    heights = sorted({round(b["h"], 2) for b in measured})
    widths = sorted({round(b["w"], 2) for b in measured})
    selected = sorted(after.get("selected") or [])
    predicted = sorted(pred.get("predicted") or [])
    gap = out.get("gap") or {}
    sel2 = sorted((out.get("after_band2") or {}).get("selected") or [])
    pred2 = sorted((out.get("prediction2") or {}).get("predicted") or [])
    pred2_from = (out.get("prediction2") or {}).get("from", "-")
    bands2 = (out.get("after_band2") or {}).get("bands") or 0
    bar = out.get("taskbar") or {}
    rows = [
        ("isolated", out.get("isolated") is True,
         f"crossOriginIsolated={out.get('isolated')}"),
        ("the desktop window holds the role and an icon view",
         st.get("iconView") is True and st.get("role") == 1,
         f"win={st.get('win')} role={st.get('role')} renderers={st.get('renderers')}"),
        ("IT IS NOT SURFACED AND NOT TEXT, so it receives no WEV_POINTER today",
         st.get("surfaced") is False and st.get("texty") is False,
         f"surface={st.get('surfaced')} term={st.get('texty')} "
         f"canvases in its body={st.get('canvases')} — `#wirePointer` is wired on a SURFACE only"),
        ("the role takes the caption and the grips away",
         st.get("hasCaption") == "none" and st.get("grips") == 0,
         f"window-title display={st.get('hasCaption')!r}, visible grips={st.get('grips')}"),
        ("and it gets NO taskbar button",
         bar.get("hasDesktop") is False and bool(bar.get("keys")),
         f"its program is {bar.get('name')!r} (from {st.get('prog')!r}); the bar's "
         f"{len(bar.get('keys') or [])} slot key(s) are {bar.get('keys')}"),
        ("it sits at the bottom of the stack",
         str(st.get("zIndex")) == str(st.get("lowestZ")),
         f"z-index={st.get('zIndex')} lowest of any frame={st.get('lowestZ')}"),
        ("its client area is `overflow: hidden`, so constraint 308 holds on the desktop too",
         st.get("bodyOverflow") == "hidden",
         f"computed overflow={st.get('bodyOverflow')!r} on a "
         f"{round((st.get('bodyRect') or {}).get('w', 0))}x"
         f"{round((st.get('bodyRect') or {}).get('h', 0))} body"),
        ("AN ICON'S MEASURED BOX IS NOT THE CELL IT WAS GIVEN",
         bool(heights) and bool(widths)
         and all(h != grid.get("cellH") for h in heights)
         and all(w != grid.get("cellW") for w in widths),
         f"cell {grid.get('cellW')}x{grid.get('cellH')}; measured widths {widths}, "
         f"measured heights {heights} over {len(measured)} icon(s)"),
        ("AND IT IS WIDER THAN THE PITCH, so two neighbours' hit boxes OVERLAP",
         bool(widths) and max(widths) > grid.get("cellW", 0),
         f"box {max(widths) if widths else '?'} px wide against an {grid.get('cellW')} px pitch = "
         f"{(max(widths) - grid.get('cellW', 0)) if widths else '?'} px of overlap; "
         "`.desk-icon` declares `width: ICON_CELL_W` as a CONTENT width and adds "
         "`padding: 4px 2px` and a 1 px border"),
        ("and the height follows the LABEL, so today's uniform heights are this directory's luck",
         len({round(b["h"], 2) for b in ((out.get("labels") or {}).get("boxes") or [])}) > 1,
         "published one short name and one that wraps: "
         + ", ".join(f"{round(b['h'])} px for a {len(b['label'])}-char name"
                     for b in ((out.get("labels") or {}).get("boxes") or []))
         + f"; restored {((out.get('labels') or {}).get('restored'))} icon(s)"),
        ("a real band selects BY INTERSECTION and not by containment",
         (after.get("bands") or 0) >= 1 and len(selected) >= 3,
         f"band {out.get('band')} drawn from {out.get('band_from')} took {selected} "
         f"({len(selected)} icon(s)); bands={after.get('bands')} clicks={after.get('clicks')}"),
        ("the band's answer is PREDICTABLE from the view's own grid",
         bool(selected) and selected == predicted,
         f"real={selected}; predicted from {pred.get('from')} "
         f"({(pred.get('cell') or {}).get('w')}x{(pred.get('cell') or {}).get('h')} cell)"
         f"={predicted}"),
        # AN EMPTY SELECTION MATCHING AN EMPTY PREDICTION IS THE AGREEMENT, so the guard is that
        # the BAND RAN and not that it took something. The first spelling required a non-empty
        # selection and scored the control's own agreement as a failure.
        ("...AND STILL PREDICTABLE FOR A BAND IN THE GAP BETWEEN THE BOX AND THE CELL",
         bool(out.get("band2")) and bands2 >= 2 and sel2 == pred2,
         (f"gap y {gap.get('top')}..{gap.get('bottom')} (box {gap.get('boxH')} px tall inside a "
          f"{gap.get('cellH')} px cell): real={sel2}, predicted from {pred2_from}={pred2}, after "
          f"{bands2} band(s)"
          if out.get("band2") else f"NOT ASKED: {gap.get('skipped')}")),
        ("A `win-surface` ON THE DESKTOP LEAVES TWO RENDERERS IN ONE BODY",
         res.get("surfaced") is True and res.get("iconView") is True
         and (res.get("canvases") or 0) >= 1 and (res.get("views") or 0) >= 1,
         f"after host.handle(win-surface): surface={res.get('surfaced')} "
         f"iconView={res.get('iconView')} canvases={res.get('canvases')} "
         f"icon-views={res.get('views')} icons={res.get('iconNodes')} — `#surface` does not tear "
         "the icon view down, so M25 must make it, or `#role` must not install one"),
    ]
    return rows


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--headed", action="store_true", help="show the browser window")
    ap.add_argument("--control", action="store_true",
                    help="predict the band from each icon's MEASURED rect instead of its declared "
                         "cell; the prediction clause MUST turn GREEN, which is what names the "
                         "cause as the cell/box divergence and not the band")
    ap.add_argument("--json", type=pathlib.Path, help="write the raw readings here")
    opts = ap.parse_args(argv)

    out = run(opts.headed, opts.control)
    if isinstance(out, str):
        print(out, file=sys.stderr)
        return 3
    rows = score(out)
    for name, ok, why in rows:
        print(f"[{'ok  ' if ok else 'BAD '}] {name}\n        {why}")
    if opts.json:
        opts.json.write_text(json.dumps(out, indent=1))
        print(f"raw: {opts.json}")
    bad = [name for name, ok, _ in rows if not ok]
    print(f"\n{len(rows) - len(bad)} of {len(rows)} clause(s) ok")
    if opts.control:
        # THE CONTROL'S OWN GATE, AND IT IS THE OTHER WAY ROUND. Predicting from the measured rects
        # must make the prediction clause PASS, because that is what identifies the cause; every
        # other clause reads the live desktop and must be exactly where it was.
        want = "the band's answer is PREDICTABLE from the view's own grid"
        print(f"control: red={bad}")
        if want in bad:
            print("control: predicting from the measured rects STILL does not match the band, so "
                  "the divergence between cell and box is not the whole cause — something else in "
                  "`#beginBand` decides it")
            return 1
        print("control: predicting from the measured rects MATCHES the band, so the cell/box "
              "divergence is the cause and a declared cell would change which icons a band takes")
        return 0
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
