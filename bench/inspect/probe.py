#!/usr/bin/env python3
"""Can a reader double-click the desktop icon and get the Inspector?

The whole route a reader actually takes, end to end: the bare URL, the icon the base installs, the
double-click on it, the window that opens, and the four tab labels drawn into that window's own
surface. Nothing here types a command.

Why this is not covered by anything else. `bench/m26-desktop/probe.py` asserts the icon is drawn and
samples its pixels, and `bench/m31-bin/probe.py` asserts `inspect` can be RUN at a prompt without
taking the session -- but neither joins the two, and the join is the product. A launcher whose
`Exec=` naming a program that did not exist would satisfy both of them: the icon draws from the
`.desktop` file's own `Name=` and `Icon=`, and the program runs fine when typed.

The volume is fresh by construction, and that is load-bearing rather than convenient. The skel copy
runs under a once-only `mkdir` gate (`ensureDeskDir` in `src/bin/desktop.mjs`, constraint 28), so a
reader whose `~/Desktop` already exists never receives a shortcut added later. `cdp.Browser`'s
profile is a throwaway, so this measures the NEW reader and says nothing about the returning one --
`bench/shell-landing/stale-volume.py` is the probe for that half, and this does not pretend to be.

The tabs are read off `Surface.runs`, the renderer's own record of what it put on the canvas, and
not off the DOM: the strip is painted into a process's surface and has no elements to query.
"""

from __future__ import annotations

import argparse
import json
import pathlib
import re
import sys
import threading
import time

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "scripts"))

import cdp  # noqa: E402
import serve as serve_mod  # noqa: E402

VIEW_W, VIEW_H = 1280, 900
REPO = pathlib.Path(__file__).resolve().parents[2]

#: The label the launcher carries. Read from the `.desktop` file rather than written twice, so a
#: renamed entry fails here as a missing icon instead of passing against a stale constant.
ENTRY = (REPO / "src" / "skel" / "Desktop" / "inspect.desktop").read_text()
LABEL = next(l.split("=", 1)[1].strip() for l in ENTRY.splitlines() if l.startswith("Name="))
EXEC = next(l.split("=", 1)[1].strip() for l in ENTRY.splitlines() if l.startswith("Exec="))
ICON = next(l.split("=", 1)[1].strip() for l in ENTRY.splitlines() if l.startswith("Icon="))

#: The mono advance, read out of the ABI. A second copy of 0.603 here would agree with a renderer
#: that had stopped using it (302).
MONO_ADVANCE_PER_PX = float(
    next(l.split("=")[1].strip().rstrip(";")
         for l in (REPO / "src" / "abi.mjs").read_text().splitlines()
         if l.startswith("export const MONO_ADVANCE_PER_PX")))

#: The filesystem tab's five view heads, read out of the view module for `WANT_TABS`' reason. They
#: are the names a reader presses, and `src/views/debugfs.mjs` derives its tab pitch from the
#: longest of them -- so a head that grows past the pitch is drawn clipped AND answers a press for
#: the tab beside it, and a probe carrying its own copy of the list would agree with the clip.
VIEW_FILE = (REPO / "src" / "views" / "debugfs.mjs").read_text()
#: `"<digit> <head>"`, which is the run the strip draws -- the digit and the name are ONE text run
#: (`${row.digit} ${row.head}`), so a clause looking for the bare name finds nothing and reports a
#: correct strip as five clipped heads. That is what it did first.
#: The metadata tab's view heads, split by whether the row declares itself a LEARNING view. Parsed
#: per `Object.freeze({...})` block and not per line, because `learn: true` sits on the row's second
#: line: a line-wise scan sees the head and not the flag, so every head would read as shown and the
#: clause below would assert five names over a strip that draws three.
#:
#: This probe drives the bare command, so `WANT_VIEWS` is the three it must draw and `HIDDEN_VIEWS`
#: the two it must NOT. Both are asserted -- a strip missing two names and a strip drawing two it
#: should not are the same clause failing in opposite directions, and only naming the first would
#: let `--learn`'s views leak into every run unnoticed.
def _view_heads():
    shown, hidden = [], []
    for block in VIEW_FILE.split("Object.freeze({")[1:]:
        block = block.split("}),")[0]
        if 'head: "' not in block or 'digit: "' not in block:
            continue
        label = (f"""{block.split('digit: "')[1].split('"')[0]} """
                 f"""{block.split('head: "')[1].split('"')[0]}""")
        (hidden if "learn: true" in block else shown).append(label)
    return shown, hidden


WANT_VIEWS, HIDDEN_VIEWS = _view_heads()

#: The tab labels, read out of the program so this file holds no second copy of them.
PROGRAM = (REPO / "src" / "bin" / "inspect.mjs").read_text()
WANT_TABS = [line.split('"')[1] for line in PROGRAM.splitlines()
             if line.strip().startswith("label:")]

#: Where to aim, in viewport px, which is the unit `Input.dispatchMouseEvent` takes. `deskAimAt` is
#: the page's own reader of the grid the desktop process drew (`www/deskgrid.mjs`), so the point this
#: clicks is derived from the picture rather than from this file's arithmetic.
ICON_BOX = r"""((want) => {
  const idx = globalThis.INDEX;
  if (!idx || !idx.deskAimAt) return { error: 'no deskAimAt published' };
  const aim = idx.deskAimAt(want);
  if (!aim || aim.error) {
    return { error: (aim && aim.error) || 'no aim for ' + want,
             names: idx.deskText ? idx.deskText() : [] };
  }
  return { box: { x: aim.rect.left, y: aim.rect.top, w: aim.rect.w, h: aim.rect.h } };
})"""

#: The cell's dominant opaque colour, read off the DESKTOP's own canvas rather than a screenshot,
#: beside the SAME reading over the committed PNG decoded independently in the page. Two readings of
#: one fact: the OS decodes the artwork out of its `/usr/icons` mount, and the probe decodes the
#: file in the repository, and a row wired to the wrong artwork makes them disagree.
#:
#: A colour and NOT a colour count, measured. The count was the first attempt and it cannot
#: discriminate: the fallback read 204 colours against the artwork's 313, both decoded PNGs, because
#: `iconForName` answering `null` falls back to `iconForPath`'s artwork and never to `glyph()`'s
#: rectangles -- so the premise the count rested on, that a wrong name draws a rectangle, is false.
#: The control refusing to move its clause is what said so.
#:
#: The dominant colour survives the scale `thumbFit` applies, because resampling a flat-filled
#: region reproduces its colour in the interior whatever the ratio, so this restates none of
#: `FILES_METRICS` -- the hazard `CLAUDE.md` records against reading `cellBox` on a desktop. The
#: rect is `deskAimAt`'s, which is the program's own published geometry.
DOMINANT = r"""((data) => {
  const tally = new Map();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 200) continue;
    const k = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    tally.set(k, (tally.get(k) || 0) + 1);
  }
  let best = -1, at = -1;
  for (const [k, n] of tally) { if (n > best) { best = n; at = k; } }
  return at < 0 ? null : { rgb: at, share: best / Math.max(1, data.length / 4) };
})"""

CELL_ART = r"""(async (box, href) => {
  const dom = DOMINANT_FN;
  const idx = globalThis.INDEX;
  const shell = idx && idx.shell;
  if (!shell || !shell.desktopEntry) return { error: 'no shell published' };
  const entry = shell.desktopEntry();
  if (!entry || !entry.surface) return { error: 'no surfaced desktop' };
  const el = entry.surface.el;
  const g = el.getContext ? el.getContext('2d') : null;
  if (!g) return { error: 'the desktop canvas has no 2d context' };
  const r = el.getBoundingClientRect();
  /* Two ratios and NOT one, which is `bench/m26-desktop/probe.py`'s measured reason: a surface
   * smaller than its client box is CSS-stretched to it on purpose, so `el.width / r.width` is not
   * `el.height / r.height` and one of them applied to both axes reads the wrong rows. */
  const sx = el.width / r.width, sy = el.height / r.height;
  const x0 = Math.round((box.x - r.left) * sx), y0 = Math.round((box.y - r.top) * sy);
  const w = Math.round(box.w * sx), h = Math.round(box.h * sy);
  /* The picture's region and NOT the whole cell. The fractions and their derivation are
   * `bench/m26-desktop/probe.py`'s `ICON_PIXELS`, which measured the correction: the cell includes
   * the LABEL, whose glyphs are fully opaque and so enter this tally beside the artwork. The
   * annulus is about 707 device px at dpr 2, so a long enough `Name=` can carry the cell's
   * dominant colour and send this clause red over a correct desktop. `cellItem` puts the icon
   * square at the TOP of the cell, centred, so the middle half by the top half is strictly inside
   * it for any cell whose icon is at least half its height. */
  const data = g.getImageData(x0 + Math.floor(w * 0.25), y0,
                              Math.max(1, Math.floor(w * 0.5)),
                              Math.max(1, Math.floor(h * 0.5))).data;
  const cell = dom(data);
  if (!cell) return { error: 'the icon region holds no opaque pixel' };
  let file = null;
  try {
    const bmp = await createImageBitmap(await (await fetch(href)).blob());
    const oc = new OffscreenCanvas(bmp.width, bmp.height);
    const og = oc.getContext('2d');
    og.drawImage(bmp, 0, 0);
    file = dom(og.getImageData(0, 0, bmp.width, bmp.height).data);
  } catch (e) {
    return { error: 'could not decode ' + href + ': ' + String(e && e.message || e) };
  }
  if (!file) return { error: href + ' has no opaque pixel' };
  const d = (a, b, sh) => Math.abs(((a >> sh) & 255) - ((b >> sh) & 255));
  return {
    cell: cell.rgb, file: file.rgb,
    cellShare: Math.round(cell.share * 1000) / 1000,
    fileShare: Math.round(file.share * 1000) / 1000,
    delta: Math.max(d(cell.rgb, file.rgb, 16), d(cell.rgb, file.rgb, 8),
                    d(cell.rgb, file.rgb, 0)),
  };
})""".replace("DOMINANT_FN", DOMINANT)

#: The artwork the launcher's `Icon=` names, as a path in THIS repository, DERIVED from the entry
#: for `LABEL`'s reason -- a hand-written leaf here would send the clause red over a correctly
#: rewired launcher and name the OS for it. `scripts/serve.py` roots at the repository, so the
#: probe reads the same bytes `src/kernel/providerfs.mjs` mounts: it is the DECODE and the ROUTE
#: that differ between the two readings, never the file. `--control icon-wrong-artwork` patches the
#: SERVED entry and this reads the one on disk, which is what lets the two disagree.
ICON_HREF = f"/src/icons/{ICON}.png"

#: How far apart the two dominant colours may be, per channel. Not zero: the cell is a resample, so
#: the dominant colour can land on a neighbouring quantisation step. MEASURED both ways by
#: `icon-wrong-artwork`, which reads 103 against this run's 0.
DOMINANT_DELTA_MAX = 8

WINDOW_RUNS = r"""((title) => {
  const host = (globalThis.INDEX || {}).host;
  if (!host) return { error: 'no host published' };
  for (const e of host.frames.values()) {
    if (e && e.win && e.win.titleText === title) {
      if (!e.surface || !Array.isArray(e.surface.runs)) return { error: 'window has no surface' };
      return {
        title: e.win.titleText,
        runs: e.surface.runs.map((r) => ({ text: String(r.text), x: r.x | 0, y: r.y | 0,
                                           size: r.size | 0 })),
        w: e.surface.w, h: e.surface.h, ops: e.surface.ops | 0,
      };
    }
  }
  return {
    error: 'no window titled ' + title,
    open: [...host.frames.values()].map((e) => (e && e.win) ? e.win.titleText : '?'),
  };
})"""


#: The census stack, sampled where the view says it drew it. Every coordinate comes out of
#: `SYSCOUNT_METRICS` in the page and none is spelled here: the stack is four PANELS down the
#: right-hand column and a panel is a label, a graph, its numerals and a warning, so a probe
#: holding its own copy of any of those y would be asserting its own layout against the drawn one.
#:
#: The graph is read as PIXELS and not as a run, because a column is a `DL_FILL_RECT` and the
#: renderer's `runs` record text only. Three samples a panel, all in device px off the window's own
#: canvas, all inside the NEWEST column: its bottom row, the row just above the hairline, and its
#: top. What the clause is about is that a tiny reading still shows -- the ring on a live desktop
#: holds a few hundred records of 524,288, which rounds to no pixels at all without a floor.
METER_BAND = r"""((title) => {
  const host = (globalThis.INDEX || {}).host;
  if (!host) return { error: 'no host published' };
  let entry = null;
  for (const e of host.frames.values()) {
    if (e && e.win && e.win.titleText === title) { entry = e; break; }
  }
  if (!entry || !entry.surface || !entry.surface.el) return { error: 'no surface for ' + title };
  return Promise.all([import('/src/views/syscount.mjs'), import('/src/bin/inspect.mjs')])
    .then(([m, ins]) => {
    const M = m.SYSCOUNT_METRICS;
    const s = entry.surface;
    const ctx = s.el.getContext('2d', { willReadFrequently: true });
    /* `devicePixelRatio`, which is what `strip_h_device` uses and for its reason: the view's
       numbers are CSS px and a surface is DEVICE px (constraint 297's shape). It was
       `s.w / entry.win.clientW` first, and that is 1 at every ratio -- `WEV_CLIENT`'s box is
       already device px -- so every sample landed in the title row one band up. The clause then
       PASSED, on the title's own glyphs: bright at one x and dim at the other, which is exactly
       the two-colours test it makes. A lever attached to nothing reports the same green as a
       passing check (`CLAUDE.md` Verification), and only the label clause saw it. */
    const dpr = globalThis.devicePixelRatio || 1;
    const px = (v) => Math.round(v * dpr);
    const at = (x, y) => {
      const d = ctx.getImageData(Math.max(0, Math.min(s.w - 1, x)),
                                 Math.max(0, Math.min(s.h - 1, y)), 1, 1).data;
      return [d[0], d[1], d[2], d[3]];
    };
    /* The column's own geometry, at the LIVE client box: the stack is anchored to the bottom of
       the right-hand column, so every y depends on the height the window actually has.
       `viewH` is NOT the client box -- the tab strip takes a band off the bottom -- and it comes
       from the PROGRAM's own `viewHFor` rather than being derived here. Deriving it as
       `s.h / dpr` put every wanted baseline 52 device px low, found no text at any of them, and
       reported the whole stack missing over a window that was drawing it correctly. */
    const wCss = s.w / dpr;
    const viewH = ins.INSPECT_METRICS.viewHFor(s.h / dpr);
    const paneLeft = M.paneLeftFor(wCss);
    const cenTop = M.censusTopFor(viewH);
    const panels = M.censusPanelsFor(viewH);
    const innerW = M.cenInnerW(M.PANE_W);
    /* The room the stack divides, which is what every panel's height comes out of. A panel is not
       a constant any more: the seam above it moves, and the panels divide what is left so that
       dragging it up makes the graphs taller rather than leaving paper behind. */
    const room = M.cenRoomFor(viewH, {});
    /* The midpoint of the newest column's own boundary pair, which is the only x guaranteed to be
       inside it at every panel width: the view tiles with `round(k * w / SPARK_COLS)`. */
    const graphW = px(innerW);
    const graphX = px(paneLeft + M.CEN_PAD);
    const nowX = graphX
      + Math.round((Math.round(((M.SPARK_COLS - 1) * graphW) / M.SPARK_COLS) + graphW) / 2);
    return {
      dpr,
      paneLeft: px(paneLeft),
      cenTop: px(cenTop),
      colheadY: px(M.COLHEAD_Y),
      footTop: px(viewH - M.FOOT_H),
      panels,
      innerW,
      room,
      graphH: M.cenGraphHFor(room),
      headH: px(M.HEAD_H),
      meters: M.METERS.slice(0, panels).map((meter, i) => {
        const top = cenTop + M.cenPanelTop(i, room);
        const graphTop = px(M.cenGraphTop(top));
        const graphH = px(M.cenGraphHFor(room));
        return {
          id: meter.id,
          label: meter.label,
          labelX: px(paneLeft + M.CEN_PAD),
          labelY: px(M.cenLabelY(top)),
          valueY: px(M.cenValueY(top, room)),
          nowX,
          nowBottomAt: at(nowX, graphTop + graphH - 1),
          /* The row just ABOVE the hairline, which is what pins the ORIENTATION. A column grown
             from the top instead of the bottom satisfies "the bottom differs from the top" exactly
             as well as a correct one does -- the same two colours, swapped -- so that pair alone
             says a column was drawn and not which way up. `hair` and not 1, because the floor is
             `Math.max(1, px(1))` and that is TWO device px at dpr 2: a sample one row up is inside
             the hairline at every ratio above 1, which reads as ink and fails over a correct
             graph. Measured: [188,200,214] at both. */
          nowNextAt: at(nowX, graphTop + graphH - 1 - Math.max(1, px(1))),
          nowTopAt: at(nowX, graphTop),
        };
      }),
    };
  });
})"""


#: The strip's height in DEVICE px. It is the program's own `STRIP_H` times the ratio the page
#: drives at, and both are read rather than assumed: `INSPECT_METRICS.STRIP_H` is CSS px and the
#: surface is device px, so a constant here is right at dpr 1 and wrong by the ratio everywhere
#: else -- which is the mistake constraint 297 records for a driven wheel.
def strip_h_device(page) -> int:
    got = page.evaluate(
        "import('/src/bin/inspect.mjs').then(m => m.INSPECT_METRICS.STRIP_H * devicePixelRatio)",
        await_promise=True)
    return int(round(float(got)))


#: The one key the strip itself keeps, as the byte it arrives as. Tab is BYTES and not a keysym
#: (constraint 299), which is why it is spelled here as a character and not as a `WKEY_*`.
TAB_KEY = "\t"


def press_key(page, text: str) -> None:
    """One character at the focused window, as a real key down and up."""
    if text == TAB_KEY:
        key, code, vk = "Tab", "Tab", 9
    elif text.isdigit():
        key, code, vk = text, f"Digit{text}", ord(text)
    else:
        key, code, vk = text, f"Key{text.upper()}", ord(text.upper())
    for kind in ("keyDown", "keyUp"):
        page.call("Input.dispatchKeyEvent", type=kind, text=text if kind == "keyDown" else "",
                  key=key, code=code, windowsVirtualKeyCode=vk, nativeVirtualKeyCode=vk)


def run_texts(page, title: str):
    """What the window has drawn, as text only."""
    win = page.evaluate(f"({WINDOW_RUNS})({json.dumps(title)})") or {}
    return [r["text"] for r in (win.get("runs") or [])]


def run_records(page, title: str):
    """What the window has drawn, with each run's `x` and `size`. `run_texts`' partner, for a clause
    that needs where a run sits and not only that it exists."""
    win = page.evaluate(f"({WINDOW_RUNS})({json.dumps(title)})") or {}
    return list(win.get("runs") or [])


def focus_window(page, title: str) -> None:
    """Press the window's own CANVAS, which is what puts the keyboard in it.

    THE CAPTION IS THE WRONG TARGET and that is the finding, not a detail of the rig: the caption
    bar is `tabIndex = 0` (`src/wm/window.mjs`) and so takes focus itself, while the key listener
    for a surfaced window is on the CANVAS, which is `tabIndex = 0` too (`src/wm/surface.mjs`) and
    is focused by a press's default action. A caption click raises the window, reports it active,
    and sends the process no key at all -- which reads exactly like a view ignoring its keys.
    """
    at = page.evaluate(f"""((title) => {{
      const host = (globalThis.INDEX || {{}}).host;
      if (!host) return null;
      for (const e of host.frames.values()) {{
        if (e && e.win && e.win.titleText === title) {{
          const el = (e.surface && e.surface.el) || e.win.bodyEl;
          const r = el.getBoundingClientRect();
          return {{ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + 8) }};
        }}
      }}
      return null;
    }})({json.dumps(title)})""")
    if not at:
        return
    page.call("Input.dispatchMouseEvent", type="mousePressed", x=at["x"], y=at["y"],
              button="left", clickCount=1, buttons=1)
    page.call("Input.dispatchMouseEvent", type="mouseReleased", x=at["x"], y=at["y"],
              button="left", clickCount=1, buttons=0)


#: The two marks the blocking tab's transport draws. Read off the view rather than spelled here, so
#: the probe cannot assert a string the window stopped drawing.
def transport_mark(page, title: str) -> str:
    texts = run_texts(page, title)
    for t in texts:
        if t.strip() in ("> live", "|| paused"):
            return t.strip()
    return ""


def track_point(page, title: str, frac: float):
    """A point on the trace tab's timeline TRACK, in viewport px, from the view's own metrics.

    `xOfStep` is the half that DRAWS the thumb, so aiming through it aims at the track the window
    drew. `frac` is how far along, as a fraction of the records held -- the probe does not know how
    many there are, so it asks for the step at that fraction and converts.

    The y is the middle of the band `pressVerb` declares for the track, derived from the view's own
    `CENSUS_H` and `STEPS_TOP` rather than read off the picture.
    """
    return page.evaluate(f"""import('/src/views/strace.mjs').then((m) => {{
      const host = (globalThis.INDEX || {{}}).host;
      if (!host) return null;
      for (const e of host.frames.values()) {{
        if (e && e.win && e.win.titleText === {json.dumps(title)}) {{
          const el = (e.surface && e.surface.el) || e.win.bodyEl;
          const r = el.getBoundingClientRect();
          const wCss = Math.max(r.width, m.TABLE_W);
          const track = m.STRACE_METRICS.trackWidthFor(wCss);
          const yMid = (m.CENSUS_H + (m.STEPS_TOP - m.COLHEAD_H)) / 2;
          return {{ x: Math.round(r.left + m.PAD + track * {frac}),
                   y: Math.round(r.top + yMid), trackW: track, yMid }};
        }}
      }}
      return null;
    }})""", await_promise=True)


def seam_point(page, title: str, seam_id: str, dx: int = 0,
               view: str = "syscount", metrics: str = "SYSCOUNT_METRICS", extra: str = "",
               heads=None):
    """A point ON one of a tab's seams, in viewport px, from that view's own frame.

    The seam's position comes from `seamFrameFor` -- the same answer the drawing and the hit test
    read -- so this aims at the divider the window drew rather than at a remembered offset. `dx` is
    how far along the seam's own axis to aim, in CSS px, which is what makes a drag expressible.

    It asks `src/bin/inspect.mjs` for the view height for `INSPECT_METRICS.viewHFor`'s reason: the
    view is drawn into the client box LESS the tab strip, and a y derived from the client box alone
    is 13 CSS px low on every horizontal seam.

    `extra` is the fourth argument a view's `seamFrameFor` takes, as an expression, and the trace
    tab is why it exists: a horizontal seam's default is the band's own height, so asking for the
    frame without it answers for the LEARN band while the tab draws the plain one -- a point 148
    CSS px above the hairline, which is the press this clause set out to score.

    `heads` is the column heads the view actually DREW, and a column boundary needs it. The view
    resolves its boundaries against the columns it drew, not against its whole table: `columnsFor`
    drops the four `timedOnly` columns whenever no call carries a duration, which is every call on
    this kernel. Asking for the frame without the list answers for eight columns where the window
    has four, and `col:COUNT` then comes back 130 CSS px from the live hairline -- the press lands
    on the surface, the grab never takes, and the drag reads as a column that did not resize.
    Measured, and it is the same class as `extra` above: a stage of a frame that depends on state
    the page cannot see has to be told.
    """
    cols = ""
    if heads is not None:
        cols = (f", undefined, m.{metrics}.COLUMNS.filter((c) => "
                f"{json.dumps(sorted(heads))}.includes(c.head))")
    return page.evaluate(f"""Promise.all([import('/src/views/{view}.mjs'),
      import('/src/bin/inspect.mjs')]).then(([m, ins]) => {{
      const host = (globalThis.INDEX || {{}}).host;
      if (!host) return null;
      for (const e of host.frames.values()) {{
        if (e && e.win && e.win.titleText === {json.dumps(title)}) {{
          const el = (e.surface && e.surface.el) || e.win.bodyEl;
          const r = el.getBoundingClientRect();
          const viewH = ins.INSPECT_METRICS.viewHFor(r.height);
          const f = m.{metrics}.seamFrameFor(r.width, viewH, {{}}{extra}{cols});
          const seam = f.find((row) => row.id === {json.dumps(seam_id)});
          if (!seam) return null;
          const mid = seam.from + (seam.to - seam.from) / 2;
          const x = seam.axis === "x" ? seam.pos + {dx} : mid;
          const y = seam.axis === "x" ? mid : seam.pos + {dx};
          return {{ x: Math.round(r.left + x), y: Math.round(r.top + y),
                   pos: seam.pos, axis: seam.axis, lo: seam.lo, hi: seam.hi }};
        }}
      }}
      return null;
    }})""", await_promise=True)


def step_shown(page, title: str):
    """The step the trace tab says it is at, read off its own title line: `step N of M`."""
    for text in run_texts(page, title):
        if "step " in text and " of " in text:
            parts = text.split("step ", 1)[1].split()
            try:
                return int(parts[0])
            except (ValueError, IndexError):
                return None
    return None


def transport_box(page, title: str):
    """Where the transport button was DRAWN, in viewport px, from the view's own metrics.

    `transportBoxFor` is the declaring half of `inTransport`, so aiming through it is aiming at the
    box the window drew -- not at a box this probe computed, which would agree with a broken hit
    test by construction.
    """
    return page.evaluate(f"""import('/src/views/wchan.mjs').then((m) => {{
      const host = (globalThis.INDEX || {{}}).host;
      if (!host) return null;
      for (const e of host.frames.values()) {{
        if (e && e.win && e.win.titleText === {json.dumps(title)}) {{
          const el = (e.surface && e.surface.el) || e.win.bodyEl;
          const r = el.getBoundingClientRect();
          const wCss = r.width;
          const box = m.WCHAN_METRICS.transportBoxFor(Math.max(wCss, m.TABLE_W));
          if (!box) return null;
          return {{ x: Math.round(r.left + box.x + box.w / 2),
                   y: Math.round(r.top + box.y + box.h / 2) }};
        }}
      }}
      return null;
    }})""", await_promise=True)


#: `SEAM_INK`'s three colours from `src/views/seams.mjs`, as the bytes a canvas reads back, and
#: `DLT_RIGHT`/`DLT_CENTER` from `src/abi.mjs`. Read out of the files for `MONO_ADVANCE_PER_PX`'s
#: reason: a second copy here would agree with a renderer that had stopped using them.
SEAM_FILE = (REPO / "src" / "views" / "seams.mjs").read_text()
SEAM_RGB = tuple(
    tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))
    for h in re.findall(r"(?:LINE|HELD|GRIP):\s*0x([0-9a-f]{8})", SEAM_FILE))
DLT_RIGHT, DLT_CENTER = (
    int(next(l.split(":")[1].strip().rstrip(",")
             for l in (REPO / "src" / "abi.mjs").read_text().splitlines()
             if l.strip().startswith(f"{name}:")))
    for name in ("DLT_RIGHT", "DLT_CENTER"))

#: One scan line of the window's own canvas, as the x of every pixel drawn in a seam's colour. The
#: hairline is read as PIXELS because a boundary is a `DL_FILL_RECT` and `Surface.runs` records text
#: only -- `METER_BAND` reads the census the same way and for the same reason.
SEAM_PIXELS = r"""((title, want) => {
  const host = (globalThis.INDEX || {}).host;
  let entry = null;
  for (const e of host.frames.values()) {
    if (e && e.win && e.win.titleText === title) { entry = e; break; }
  }
  if (!entry || !entry.surface || !entry.surface.el) return { error: 'no surface for ' + title };
  const s = entry.surface;
  const dpr = globalThis.devicePixelRatio || 1;
  const d = s.el.getContext('2d', { willReadFrequently: true })
    .getImageData(0, 0, s.w, s.h).data;
  const hit = (i) => {
    for (const c of want) if (d[i] === c[0] && d[i + 1] === c[1] && d[i + 2] === c[2]) return true;
    return false;
  };
  /* The row carrying the most SEPARATE marks, found rather than derived. A column boundary is
     drawn across the head gutter only -- two device pixels deep in one view -- and each of the four
     tabs puts that gutter at its own y, so a probe spelling the row would be spelling four numbers
     out of three modules. The count is of groups and not of pixels, because a long horizontal rule
     in the same palette would otherwise win every row. */
  let best = { row: -1, groups: 0 };
  for (let y = 0; y < s.h; y += 1) {
    let groups = 0;
    let prev = -9;
    for (let x = 0; x < s.w; x += 1) {
      if (!hit((y * s.w + x) * 4)) continue;
      if (x - prev > 2) groups += 1;
      prev = x;
    }
    if (groups > best.groups) best = { row: y, groups };
  }
  const xs = [];
  if (best.row >= 0) {
    for (let x = 0; x < s.w; x += 1) {
      if (hit((best.row * s.w + x) * 4)) xs.push(x / dpr);
    }
  }
  /* The TOP of the band those marks are drawn in, walked up from the winning row while a row still
     carries two separate marks. Measured rather than offset from `best.row` by a constant: a
     boundary is now drawn across the whole head band rather than in the gutter under it, so
     `best.row` is somewhere inside a band a dozen pixels deep and a fixed offset above it reaches
     the view-name row of `debugfs`. Two groups and not one, because the horizontal rule under the
     heads is a single contiguous run in the same palette and would walk this to the rule. */
  let bandTop = best.row;
  for (let y = best.row - 1; y >= 0; y -= 1) {
    let groups = 0;
    let prev = -9;
    for (let x = 0; x < s.w; x += 1) {
      if (!hit((y * s.w + x) * 4)) continue;
      if (x - prev > 2) groups += 1;
      prev = x;
    }
    if (groups < 2) break;
    bandTop = y;
  }
  return { xs, row: best.row, bandTop, groups: best.groups, dpr,
    runs: s.runs.map((r) => ({ text: String(r.text), x: r.x | 0,
      y: r.y | 0, size: r.size | 0, flags: r.flags | 0 })) };
})"""


#: One CSS pixel of slack under the mark band's own top, so a run whose anchor rounds to the same
#: device row as the topmost mark is still read as table ink. The bound itself is MEASURED off the
#: drawn marks (`bandTop`) and is not a constant: the previous 20 px offset was derived against a
#: boundary drawn in the gutter BELOW the heads, and once the mark spanned the whole head band that
#: offset reached `debugfs`' own view-name row -- which has five runs on one line and so crosses
#: every boundary in the table.
HEAD_BAND_SLACK_CSS = 1


def boundary_clearance(page, title, bottom_css):
    """Each drawn boundary's x, and the paper between it and the ink on either side, in CSS px.

    The reading the owner's report is about, and the drag is not: a boundary resting ON the first
    glyph of the column beside it is what "these two columns are together" means, and one resting in
    the middle of a gap belonging to neither is what they called a phantom. Both worlds answer a
    drag, measured over a pre-fix checkout, so a clause scoring movement says nothing about either.

    The lines come off the CANVAS and the ink off `Surface.runs`, so neither reading is the
    geometry's own arithmetic: a boundary placed by a correct rule over the wrong column table still
    lands on a glyph here, where a rule and a picture that merely agree with each other cannot.

    A run's `x` is its ANCHOR and not its left edge -- `Surface.replay` sets `textAlign` from
    `DLT_RIGHT`, and a right-flush column's head is drawn with it -- so the ink of a right-aligned
    run extends LEFT. Reading every run as `[x, x + w]` put five of the owner's thirteen boundaries
    inside a glyph that was nowhere near them.

    The band it reads ink in bounds what counts as the table: the tab strip is drawn BELOW the view
    and carries four labels on one line, each spanning most of the width, so a row-count test alone
    admits them and they cross every boundary there is.
    """
    got = page.evaluate(f"({SEAM_PIXELS})({json.dumps(title)},"
                        f" {json.dumps([list(c) for c in SEAM_RGB])})") or {}
    if got.get("error"):
        return None, got
    dpr = got.get("dpr") or 1
    groups = []
    for x in got.get("xs") or []:          # one hairline is several pixels wide above dpr 1
        if not groups or x - groups[-1][-1] > 2:
            groups.append([x])
        else:
            groups[-1].append(x)
    lines = [sum(g) / len(g) for g in groups]
    #: The table starts where the boundary marks themselves start. `debugfs` draws its own five
    #: view names in a row ABOVE the column heads, each spanning a tab's whole pitch, so a top bound
    #: loose enough to reach that row admits `1 Mount table` as table ink and it crosses every
    #: boundary in the table.
    top = max(0.0, (got.get("bandTop") or got.get("row") or 0) / dpr - HEAD_BAND_SLACK_CSS)
    per_y = {}
    for r in got.get("runs") or []:
        per_y[r["y"]] = per_y.get(r["y"], 0) + 1
    spans = []
    for r in got.get("runs") or []:
        #: A row of the table, told from the title, the tabs and the footer by how many runs
        #: share its y: a cell row has one run per column and the prose lines have one or two.
        if per_y[r["y"]] < 3 or not top <= r["y"] / dpr <= bottom_css:
            continue
        w = len(r["text"]) * MONO_ADVANCE_PER_PX * r["size"] / dpr
        at = r["x"] / dpr
        lo = at - w if r["flags"] & DLT_RIGHT else (
            at - w / 2 if r["flags"] & DLT_CENTER else at)
        spans.append((lo, lo + w, r["text"]))
    rows = []
    for c in lines:
        ends = [(hi, t) for lo, hi, t in spans if hi <= c + 0.5]
        starts = [(lo, t) for lo, hi, t in spans if lo >= c - 0.5]
        left = max(ends, default=(None, None), key=lambda p: p[0])
        right = min(starts, default=(None, None), key=lambda p: p[0])
        rows.append({
            "at": round(c, 1),
            "left": None if left[0] is None else round(c - left[0], 1),
            "right": None if right[0] is None else round(right[0] - c, 1),
            "between": [left[1], right[1]],
            "over": sorted({t for lo, hi, t in spans if lo + 0.5 < c < hi - 0.5}),
        })
    return rows, {"row": got.get("row"), "groups": got.get("groups"), "top": round(top, 1),
                  "lines": len(lines), "inked": len(spans)}


def settle(page, ms: int = 400) -> None:
    page.evaluate(f"new Promise(r=>setTimeout(r,{ms}))", await_promise=True)


def double_click(page, x: int, y: int) -> None:
    """Two presses with `clickCount` 1 then 2, which is what the platform sends.

    `clickCount: 2` on the SECOND press only: constraint 300 -- the count is the browser's and
    rides the down record, and `files` opens a row on the down of a double click.
    """
    for n in (1, 2):
        page.call("Input.dispatchMouseEvent", type="mousePressed", x=x, y=y,
                  button="left", clickCount=n, buttons=1)
        page.call("Input.dispatchMouseEvent", type="mouseReleased", x=x, y=y,
                  button="left", clickCount=n, buttons=0)


#: What each control serves, and the clauses it declares it will move. `bad-exec` is the defect this
#: probe's docstring names as the one nothing else catches: a launcher pointing at a program that is
#: not there. It must leave `theBaseInstallsTheIcon` ALONE -- the icon still draws, from the entry's
#: own `Name=` and `Icon=` -- which is precisely why the icon clause is not evidence about launching.
CONTROLS = {
    "bad-exec": {
        "why": "the launcher's Exec= names a program the base does not install",
        "patch": ("/src/skel/Desktop/inspect.desktop",
                  b"[Desktop Entry]\nType=Application\nName=Inspector\n"
                  b"Icon=system-search\nExec=nosuchprogram\n"),
        "moves": {"aDoubleClickOpensAWindow", "everyTabLabelIsDrawnInIt",
                  "andEveryViewNameShownFitsSideBySide",
                  "andTheViewBehindItDrewAsWell", "andNoLabelSpillsItsStrip",
                  "aDigitReachesTheViewAndNotTheStrip", "aPressOnTheTransportHitsIt",
                  "theRowsReachTheBandBelowThem", "aDragAlongTheTimelineScrubs",
                  "theTraceNamesAProcessWhereItChanges",
                  "everyCensusMeterIsDrawnWhereTheViewSaysItIs",
                  "aNearlyEmptyBarStillDrawsItsFill",
                  "theSyscallsTabDrawsNoColumnItCannotFill"},
        #: Four clauses this control does NOT move, and the reason is the same for all four:
        #: `run` returns early when no window opens, so `aDragOnTheSeamMovesBothSections`,
        #: `aDragOnTheTraceTabsBandSeamRefitsTheRows`, `theParkedPaneStillHasRoomForItsRows` and
        #: `everyColumnBoundaryRestsClearOfTheInkBesideIt` are never RECORDED -- and an absent
        #: clause is not a failed one. Naming them read as a declaration the control could not
        #: honour, and it was wrong in that direction at every revision this gate has had:
        #: measured BAD at a87ae55 with the same three missing, before this clause existed.
    },
    #: The only control that reaches the ICON, and it stands for three defects with one picture: an
    #: `Icon=` name no id claims, a `providerfs` mount row that was never added, and a PNG that was
    #: never generated all end with the row drawing some OTHER artwork. The name is the one of the
    #: three a served-bytes patch can reach, and `iconForName` answering `null` falls back to
    #: `iconForPath` -- so this serves exactly the world where the wiring was forgotten.
    "icon-wrong-artwork": {
        "why": "the launcher's Icon= names an icon this ABI cannot draw, so the row falls back",
        "patch": ("/src/skel/Desktop/inspect.desktop",
                  b"[Desktop Entry]\nType=Application\nName=Inspector\n"
                  b"Icon=no-such-icon-name\nExec=inspect\n"),
        "moves": {"andTheIconDrawnIsTheArtworkItsEntryNames"},
    },
    #: `bad-exec` moves the two newest clauses by taking the WINDOW away, so it says nothing about
    #: whether either is coupled to its own subject -- a clause asserting a constant would move the
    #: same way. These two are the couplings: each replaces ONE expression in the REAL
    #: `src/bin/inspect.mjs` and must move ONE clause.
    "strip-label-nudge": {
        "why": "the tab label's y is measured up from the strip's bottom edge, as it shipped",
        "replace": ("/src/bin/inspect.mjs",
                    "const LABEL_DY = Math.round((STRIP_H - LABEL_PX) / 2);",
                    "const LABEL_DY = STRIP_H - 8;", 1),
        "moves": {"andNoLabelSpillsItsStrip"},
    },
    #: The defect a critic found and this clause now holds: the hit test was handed a state object
    #: with no `tableW`, so the view fell back to its own module constant and tested a box 140 px
    #: left of the drawn one.
    "no-table-width": {
        "why": "the hit test is handed no width, so it falls back to the view's module constant",
        #: The hit test only. Blanking `tab.tableW` in `relayout` moved five clauses, because the
        #: DRAWING reads that same field now and an undefined width renders nothing -- informative,
        #: but it proves the sharing rather than the hit test. This strips the field at the press
        #: call site alone, which is the world as it shipped: drawn at one width, tested at another.
        "replace": ("/src/bin/inspect.mjs",
                    "        const verb = tab.spec.view.pressVerb(tab, at.x, at.y, down);",
                    "        const verb = tab.spec.view.pressVerb("
                    "{ ...tab, tableW: undefined }, at.x, at.y, down);", 1),
        #: TWO presses and not one, measured: `pressVerb` is handed the tab object for every
        #: target it tests, so the pane grip is resolved from the same missing width. It was
        #: declared as one and has been BAD since the pane clause existed -- at a87ae55 too.
        "moves": {"aPressOnTheTransportHitsIt", "aDragOnTheSeamMovesBothSections"},
    },
    #: The world this rename came from, twice over. Both caps were hand-set numbers that happened to
    #: fit the names of the day, so neither could fail until a name grew -- which is the whole class
    #: `CLAUDE.md` calls a lever that cannot move.
    "label-cap-ten": {
        "why": "a tab label is clipped to ten glyphs, as it was before the labels were renamed",
        "replace": ("/src/bin/inspect.mjs",
                    "const LABEL_MAX = Math.max(...TABS.map((t) => t.label.length));",
                    "const LABEL_MAX = 10;", 1),
        #: TWO clauses and not one, and the second is a consequence rather than an over-reach:
        #: `andNoLabelSpillsItsStrip` measures the runs whose text IS a label, and a clipped label
        #: is not one -- so it has nothing left to measure and goes red beside the clause about the
        #: clipping itself.
        "moves": {"everyTabLabelIsDrawnInIt", "andNoLabelSpillsItsStrip"},
    },
    "tab-pitch-ninetysix": {
        "why": "the filesystem tab's pitch is the hand-set 96 the longest view name outgrew",
        "replace": ("/src/views/debugfs.mjs",
                    #: `Math.ceil(` is KEPT on the dead binding. Replacing it with a bare `(`
                    #: leaves the real argument list's trailing comma inside plain parentheses,
                    #: which is a syntax error -- the module then publishes nothing and the boot
                    #: never reaches `live`, so the control refuses instead of moving a clause.
                    "const TAB_W = Math.ceil(",
                    "const TAB_W = 96; const TAB_W_DERIVED = Math.ceil(", 1),
        "moves": {"andEveryViewNameShownFitsSideBySide"},
    },
    #: The three census worlds, one expression each: where the stack is, whether a column that
    #: rounds to nothing is still drawn, and which way up a column grows. Each is patched in the
    #: SERVED `src/views/syscount.mjs` and each must move exactly one clause.
    #:
    #: Patched at a derivation and never at `METERS`, because dropping a meter from the table would
    #: also drop the clause's own subject -- the clause asks for four.
    "census-over-the-pane": {
        "why": "the census stack is anchored to the TOP of the right-hand column instead of its "
               "bottom, so four panels are drawn over the processes parked in a call. It is the "
               "obvious anchor -- the pane starts at the heads, so a second section starting there "
               "too looks like one rule -- and the symptom is a column of two readings over each "
               "other, neither of them legible, with nothing thrown anywhere",
        #: The needle is the `of:` HEAD alone, because the resting stack is a share now and the
        #: expression runs over four lines. The replacement leaves the remainder as a second,
        #: unread property rather than cutting it -- `tab-pitch-ninetysix` carries why: a needle
        #: that ends mid-expression leaves a trailing comma inside bare parentheses, the module
        #: fails to parse, and the control refuses where it should move a clause. The previous
        #: needle named a one-line `of` this file has not carried since the share landed, so it
        #: matched nothing and the refusal above is what caught it.
        "replace": ("/src/views/syscount.mjs",
                    "  of: (box) => box.h - FOOT_H - PANE_GAP / 2 - Math.min(",
                    "  of: (box) => HEAD_H + 0 * box.h,\n"
                    "  ofUnread: (box) => box.h - FOOT_H - PANE_GAP / 2 - Math.min(", 1),
        "moves": {"theParkedPaneStillHasRoomForItsRows"},
    },
    #: The boundary clause's own world, and the only control here that patches `src/views/`
    #: arithmetic rather than a program: `src/views/columns.mjs` holds the mark off the ink it came
    #: to rest against, and this is that line without the hold. A BOUND is not a resting place --
    #: where a flush edge wins, the division lands exactly ON it -- so the served tree then draws
    #: `names`' `col:BYTES` through `FOUND`'s last digit at every width, which is the owner's "these
    #: two columns are together" at the one pair where the bound bites.
    #:
    #: It must move ONE clause, and `aDragOnAColumnBoundaryNarrowsThatColumn` is the informative
    #: half it leaves alone: the boundary still moves, and the tree the owner reported answered
    #: every drag too. Measured over a pre-fix checkout, 12 of 13 boundaries they named moved a
    #: clean 24 px while 8 of them rested against a glyph -- which is why a drag clause cannot
    #: stand in for this one.
    "boundary-on-the-first-glyph": {
        "why": "the gutter is spent entirely at a box's END instead of being split either side of "
               "the boundary, so a column's ink begins exactly where its own boundary is drawn and "
               "the hairline lands on that column's first glyph. It is the arithmetic a "
               "content-sized table invites -- a box is its content plus one gutter, and putting "
               "the gutter after the content is the obvious reading -- and it reproduces the "
               "owner's report word for word: \"INO and T are together\", with every geometry "
               "self-consistent and nothing thrown",
        "replace": ("/src/views/columns.mjs",
                    "const padsOf = (columns, size) => columns.map(() => colGutter(size) / 2);",
                    "const padsOf = (columns, size) => columns.map(() => 0 * colGutter(size));", 1),
        #: TWO clauses, and the second is this probe's own measurement moving rather than a second
        #: product defect. `theRowsReachTheBandBelowThem` counts rows by the runs sharing the RECORD
        #: head's x, and with no pad the first column's ink begins at the table's left inset itself
        #: -- the same x the title and the footer are drawn at -- so those runs join the row set:
        #: measured, 31 "rows" at a 14 px pitch against 27 at 32, and a blank of 3.14 pitches
        #: against 0.44. It is declared rather than narrowed because an x-keyed column reading is
        #: what this rig has, and a clause rewritten to dodge one control stops scoring the picture.
        "moves": {"everyColumnBoundaryRestsClearOfTheInkBesideIt",
                  "theRowsReachTheBandBelowThem"},
    },
    "seam-press-only": {
        "why": "the host takes only the DOWN record and drops every motion sample while the "
               "button is held, which is the bare `continue` this branch was before the seams "
               "existed and is right for every other target in the window: none of them holds "
               "state across samples. The seam is then grabbed and never moved -- the line turns "
               "its held colour under the pointer and stays where it was, which reads as a "
               "divider with a clamp at zero",
        "replace": ("/src/bin/inspect.mjs",
                    "        const held = Boolean(ev.c | 0);",
                    "        const held = false && Boolean(ev.c | 0);", 1),
        #: BOTH drags, declared rather than narrowed. The needle is the host's one route for a
        #: held move, so the timeline's scrub dies with the seam's -- and that breadth is the
        #: finding: one branch carries every drag in this window, which is why it is worth a
        #: control at all.
        #: EVERY drag in this file, which is what dropping the motion samples means. Two of the
        #: four were declared and the set has been BAD since the other two were written -- at
        #: a87ae55 as well, with the same two missing.
        "moves": {"aDragOnTheSeamMovesBothSections", "aDragAlongTheTimelineScrubs",
                  "aDragOnAColumnBoundaryNarrowsThatColumn",
                  "aDragOnTheTraceTabsBandSeamRefitsTheRows"},
    },
    "learning-views-always-shown": {
        "why": "the metadata tab draws all five view tabs with no `--learn`, which is the tree as "
               "it shipped. The two extra are prose about two on-disk formats -- a lesson, not a "
               "reading of the live system -- and the owner asked for them behind the flag. This "
               "is the half a browser can see: the strip draws two names the bare command should "
               "not offer",
        "replace": ("/src/views/debugfs.mjs",
                    "export const shownViews = (learn) => (learn ? SHOWN.all : SHOWN.plain);",
                    "export const shownViews = (learn) => (learn ? SHOWN.all : SHOWN.all);", 1),
        #: ONE clause. The digit clause holds: it presses a digit this tree shows in both worlds,
        #: and the gate is read by the hit test too, so in this world five tabs are drawn AND five
        #: are hittable -- consistent, and wrong only against what was asked for. That is why the
        #: clause had to assert the hidden pair is ABSENT rather than only that the shown ones fit.
        "moves": {"andEveryViewNameShownFitsSideBySide"},
    },
    "band-without-its-height": {
        "why": "the host publishes every other field a hit test reads -- the width, the view "
               "height, the band's top edge -- and not WHICH band is drawn, so the view's "
               "horizontal seam falls back to its LEARN band and hit-tests the divider 148 CSS "
               "px above the hairline it drew. Both the line and its grip are drawn correctly "
               "and the press lands in the step rows, so the divider looks draggable and the row "
               "under the pointer takes the press: \"the bottom bit does not drag even though it "
               "looks like it should\"",
        "replace": ("/src/bin/inspect.mjs",
                    "      tab.bandH = bandHOf(tab);",
                    "      tab.bandH = undefined;", 1),
        #: ONE clause, and that it is one is the measurement. Every other reading of the trace tab
        #: survives: the rows are fitted, the band is drawn, the scrub works and the transport
        #: answers, because this field is read by NOTHING but the seam's own default. A host field
        #: whose absence is invisible in four of five readings is why the fifth needed a clause.
        "moves": {"aDragOnTheTraceTabsBandSeamRefitsTheRows"},
    },
    #: The column grid that is drawn over a resolved boundary and FITTED to the declared one. The
    #: hairline tracks the pointer, the press is routed, the reducer counts the drag and the view
    #: repaints -- and every cell keeps the width the table shipped with, because the fit asks the
    #: frame for a position and is handed none. It is the live-looking control again, one level
    #: deeper than `seam-not-routed`: that control breaks the press, this one breaks the only thing
    #: the press was for. A reader drags, the line follows, nothing re-fits.
    "columns-ignore-the-frame": {
        "why": "the column fit falls back to every column's declared anchor, so a dragged "
               "boundary is drawn where the pointer left it and the grid under it never moves",
        #: The patch takes the frame READ out of `colFrame` and leaves every floor, pad and budget
        #: expression standing, so what it produces is exactly the undragged layout: valid,
        #: drawable, and immune to every drag. Patching further in -- making the row lookup answer
        #: null -- left the room NaN, clipped every cell to the mark alone and killed the window
        #: before the page reached `live`, and a control that cannot be measured proves nothing.
        #:
        #: Re-pointed for the width model. It named `at = ordered.map(...posOf(c.head))`, which was
        #: the anchor model's one-line fit and no longer exists; the fit is now a loop that copies
        #: each boundary's resolved position out of the frame. The guard caught it rather than the
        #: control silently scoring a tree it had not patched.
        "replace": ("/src/views/columns.mjs",
                    "    const row = frame.find((s) => s.id === `col:${ordered[i].head}`);\n"
                    "    if (row && Number.isFinite(row.pos)) at[i] = row.pos;",
                    "    const row = null;\n"
                    "    if (row && Number.isFinite(row.pos)) at[i] = row.pos;", 1),
        "moves": {"aDragOnAColumnBoundaryNarrowsThatColumn"},
    },
    "seam-not-routed": {
        "why": "the seam is drawn and the press that lands on it is answered by the ROW test "
               "instead, because the seam is tested after it rather than before. A press on the "
               "divider then moves the table's cursor, so the divider is a live-looking control "
               "that does nothing and the row under it jumps instead",
        "replace": ("/src/views/syscount.mjs",
                    "  const seam = seamPressVerb(st, frame, xCss, yCss, down);\n"
                    "  if (seam) return seam;",
                    "  const seam = \"\";\n  if (seam) return seam;", 1),
        #: TWO clauses now, and the widening is the finding rather than a slip: `seamPressVerb` is
        #: the one route for every seam this view has, and a column boundary is one of them. A
        #: control that still declared the section seam alone would be scoring a tree where the
        #: column grips had also stopped answering and calling it unchanged.
        "moves": {"aDragOnTheSeamMovesBothSections",
                  "aDragOnAColumnBoundaryNarrowsThatColumn"},
    },
    #: And the floor under a graph column, which is what makes a reading of a fraction of a percent
    #: visible at all. `Math.max(hair, ...)` is the whole patch: the ring on a live desktop is at
    #: 0.1% of its capacity, so `Math.round(18 * 0.001)` is 0 device px and the column is not drawn.
    #: The zero branch keeps its hairline either way, so this moves the NEAR-zero reading and not
    #: the measured zero -- two different claims, and the patch is narrow on purpose.
    "no-hairline-fill": {
        "why": "a graph column rounds to whole pixels with no floor, so a tiny reading draws none",
        "replace": ("/src/views/syscount.mjs",
                    "      const h = v > 0 ? Math.max(hair, Math.min(graphH,"
                    " Math.round(graphH * v))) : hair;",
                    "      const h = v > 0 ? Math.min(graphH, Math.round(graphH * v)) : hair;", 1),
        "moves": {"aNearlyEmptyBarStillDrawsItsFill"},
    },
    #: And which way up a column grows, which `no-hairline-fill` cannot reach: that control takes
    #: the column away entirely, so it says nothing about the orientation of one that is drawn. This
    #: is the mirror -- the column is drawn at exactly the right height and hung from the ceiling --
    #: and it is a world a reader cannot tell from the correct one at a glance, because three of the
    #: four meters sit near a share of one and a full column looks the same either way up. Only the
    #: ring, at a fraction of a percent, has a column short enough for the direction to show.
    "graph-hangs-from-the-top": {
        "why": "a graph column grows down from the top of its track instead of up from the floor",
        "replace": ("/src/views/syscount.mjs",
                    "        op: DL_FILL_RECT, a0: x0, a1: graphTop + (graphH - h),",
                    "        op: DL_FILL_RECT, a0: x0, a1: graphTop,", 1),
        "moves": {"aNearlyEmptyBarStillDrawsItsFill"},
    },
    #: The two trace-tab worlds a reader reported. Each is the code as it shipped, one expression
    #: each, and each must move exactly its own clause.
    "rows-under-learn-band": {
        "why": "the rows are fitted under the lesson band while the plain band is the one drawn",
        "replace": ("/src/bin/inspect.mjs",
                    #: The band's height is a LOCAL now and no longer `tab.spec.bandH`, so the
                    #: needle was matching nothing and this control was scoring a correct tree as
                    #: the broken one -- the species CLAUDE.md calls "attached to nothing", and the
                    #: refusal above is what caught it.
                    "      const want = tab.spec.metrics.maxRows(viewHOf(), bandH);",
                    "      const want = tab.spec.metrics.maxRows(viewHOf());", 1),
        #: And the band seam's own drag, because a band drawn under the rows is a band whose
        #: seam the rows are measured against. Declared as one clause; measured as two here and as
        #: THREE at a87ae55, where it also took the pane seam.
        "moves": {"theRowsReachTheBandBelowThem",
                  "aDragOnTheTraceTabsBandSeamRefitsTheRows"},
    },
    #: `drag-samples-dropped` was here and is DELETED rather than repointed. Its needle --
    #: `if (!down && !held) continue;` -- stopped matching when that branch grew the release body,
    #: and the only expression left that builds the same world is `const held = Boolean(ev.c | 0);`,
    #: which is `seam-press-only`'s own needle. Two controls on one expression prove one fact twice,
    #: and `seam-press-only` declares the superset: it moves `aDragAlongTheTimelineScrubs` as
    #: well as
    #: the seam's own clause, which is the breadth its comment is about.
    #: The world before the empty columns were dropped, patched at the RENDER CALL SITE and not at
    #: `columnsFor`: `selfTest` asserts the drop happens, so a control that stopped `columnsFor`
    #: dropping would throw at module load, the window would never open, and every clause would go
    #: red -- a control that over-reaches, which is a species `CLAUDE.md` names. This replaces one
    #: expression, leaves `selfTest` satisfied, and reproduces the shipped picture exactly: the four
    #: heads are drawn, every cell under them is the unknown mark, and `bar` is null.
    "timed-columns-never-dropped": {
        "why": "the four timed columns are drawn whether or not any call carries a duration",
        "replace": ("/src/views/syscount.mjs",
                    "  const cols = columnsFor(table, fmt);",
                    "  const cols = COLUMNS;", 1),
        "moves": {"theSyscallsTabDrawsNoColumnItCannotFill"},
    },
    #: The trace tab's process column, drawn on every row as it was before. One expression in the
    #: REAL view, and it must move the one clause: a `switched` predicate stuck either way leaves
    #: every other clause green, because the readings behind the column do not change.
    "process-name-on-every-row": {
        "why": "the trace repeats the process name down every row, as it did before",
        "replace": ("/src/views/strace.mjs",
                    '      if (col.head === "COMMAND" && !switched) continue;',
                    '      if (col.head === "COMMAND" && false) continue;', 1),
        "moves": {"theTraceNamesAProcessWhereItChanges"},
    },
    "digits-eat-the-view": {
        "why": "the strip takes every bare digit for its own tab switch, as it shipped",
        "replace": ("/src/bin/inspect.mjs",
                    "          if (text === \"\\t\") {",
                    "          if (text >= \"1\" && text <= \"9\") {\n"
                    "            if (switchTo(Number(text) - 1)) paint();\n"
                    "            continue;\n"
                    "          }\n"
                    "          if (text === \"\\t\") {", 1),
        "moves": {"aDigitReachesTheViewAndNotTheStrip"},
    },
}


def run(headed: bool, control: str = "") -> dict:
    override = {}
    if control:
        spec = CONTROLS[control]
        if "patch" in spec:
            path, body = spec["patch"]
            override[path] = body
        else:
            #: A NEEDLE IN THE REAL FILE, and the count is asserted rather than assumed. A control
            #: that re-implements its subject locally would pass over a module that had been
            #: DELETED, and a needle that silently stops matching scores a correct tree as the
            #: broken one -- both are species CLAUDE.md names. The refusal is the control on the
            #: control.
            path, needle, repl, want = spec["replace"]
            src = (REPO / path.lstrip("/")).read_text()
            found = src.count(needle)
            if found != want:
                raise SystemExit(
                    f"control {control}: its needle appears {found} time(s) in {path}, "
                    f"not {want}. The control is not attached to the code it names.")
            override[path] = src.replace(needle, repl, want).encode()

    class Patched(serve_mod.Handler):
        def send_head(self):  # noqa: N802 - BaseHTTPRequestHandler's own name
            body = override.get(self.path.split("?")[0])
            if body is None:
                return super().send_head()
            import io
            self.send_response(200)
            #: A `.mjs` served as `text/plain` is refused by the module loader with no
            #: window and no error a clause can read, so the type is per suffix.
            self.send_header("Content-Type", "text/javascript"
                             if self.path.endswith(".mjs") else "text/plain")
            self.send_header("Content-Length", str(len(body)))
            for key, value in serve_mod.ISOLATION_HEADERS:
                self.send_header(key, value)
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            return io.BytesIO(body)

    httpd = serve_mod.Server(("127.0.0.1", 0), Patched if override else serve_mod.Handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    out: dict = {"clauses": {}, "readings": {}}
    args = () if headed else ("--headless=new",)
    try:
        with cdp.Browser(extra_args=args) as browser:
            page = browser.page()
            page.emulate_device(width=VIEW_W, height=VIEW_H, scale_factor=2, mobile=False)
            page.navigate(f"http://127.0.0.1:{port}/www/")
            deadline = time.time() + 120
            phase = ""
            while time.time() < deadline:
                st = page.evaluate(
                    "(() => ({ phase: String((globalThis.INDEX||{}).phase||'') }))()") or {}
                phase = st.get("phase") or ""
                if phase == "live":
                    break
                time.sleep(0.5)
            out["readings"]["phase"] = phase
            if phase != "live":
                out["fatal"] = f"the bare URL never reached phase 'live' (phase={phase!r})"
                return out
            settle(page, 1500)

            got = page.evaluate(f"({ICON_BOX})({json.dumps(LABEL)})") or {}
            out["readings"]["icon"] = got
            if got.get("error"):
                out["fatal"] = (f"the base installed no {LABEL!r} icon: {got['error']}. "
                                f"Names on the desktop: {got.get('names')}")
                return out
            box = got["box"]
            #: Kept under its own name: `box` is rebound to the transport's box
            #: further down, and the last clause opens a second window from the
            #: icon.
            icon_box = dict(box)
            out["clauses"]["theBaseInstallsTheIcon"] = True

            cell = page.evaluate(
                f"({CELL_ART})({json.dumps(box)}, {json.dumps(ICON_HREF)})",
                await_promise=True) or {}
            out["readings"]["iconCell"] = cell
            out["clauses"]["andTheIconDrawnIsTheArtworkItsEntryNames"] = (
                not cell.get("error") and cell.get("delta") is not None
                and int(cell["delta"]) <= DOMINANT_DELTA_MAX)

            before = page.evaluate(f"({WINDOW_RUNS})({json.dumps(LABEL)})") or {}
            out["clauses"]["andNoSuchWindowIsOpenYet"] = bool(before.get("error"))

            double_click(page, int(box["x"] + box["w"] / 2), int(box["y"] + box["h"] / 2))
            win = {}
            deadline = time.time() + 30
            while time.time() < deadline:
                settle(page, 400)
                win = page.evaluate(f"({WINDOW_RUNS})({json.dumps(LABEL)})") or {}
                if not win.get("error"):
                    break
            out["readings"]["window"] = {k: v for k, v in win.items() if k != "runs"}
            out["clauses"]["aDoubleClickOpensAWindow"] = not win.get("error")
            if win.get("error"):
                # Recorded false and NOT skipped. A clause that vanishes when the window does
                # not open is an undeclared skip, and a control cannot declare a clause that is
                # not there -- which is what `--control bad-exec` reported first. There is no
                # window, so nothing was drawn into one: these are measurable, and false.
                out["readings"]["openWindows"] = win.get("open")
                out["clauses"]["everyTabLabelIsDrawnInIt"] = False
                out["clauses"]["andEveryViewNameShownFitsSideBySide"] = False
                out["clauses"]["andTheViewBehindItDrewAsWell"] = False
                out["clauses"]["andNoLabelSpillsItsStrip"] = False
                out["clauses"]["theSyscallsTabDrawsNoColumnItCannotFill"] = False
                out["clauses"]["aDigitReachesTheViewAndNotTheStrip"] = False
                out["clauses"]["aPressOnTheTransportHitsIt"] = False
                out["clauses"]["theRowsReachTheBandBelowThem"] = False
                out["clauses"]["aDragAlongTheTimelineScrubs"] = False
                out["clauses"]["theTraceNamesAProcessWhereItChanges"] = False
                out["clauses"]["everyCensusMeterIsDrawnWhereTheViewSaysItIs"] = False
                out["clauses"]["aNearlyEmptyBarStillDrawsItsFill"] = False
                return out

            runs = win.get("runs") or []
            texts = [r["text"] for r in runs]
            out["readings"]["runCount"] = len(runs)
            joined = " | ".join(texts)
            missing = [t for t in WANT_TABS if t not in texts]
            out["readings"]["tabsWanted"] = WANT_TABS
            out["readings"]["tabsMissing"] = missing
            out["clauses"]["everyTabLabelIsDrawnInIt"] = bool(WANT_TABS) and not missing
            #: The view drew too, and not only the strip. A batch over `DL_MAX_OPS` draws nothing,
            #: and the strip is appended last -- so a strip with no table behind it is exactly the
            #: over-budget failure, and it would look like a working tab bar.
            out["clauses"]["andTheViewBehindItDrewAsWell"] = len(runs) > len(WANT_TABS) + 4
            out["readings"]["sample"] = joined[:300]

            #: EVERY TAB LABEL FITS INSIDE THE STRIP, in device px off the renderer's own record.
            #: `textBaseline` is "top" in `src/wm/surface.mjs`, so a run's `y` is the TOP of its
            #: glyph box and `y + size` is the bottom. A label measured up from the strip's bottom
            #: edge drew at 18..29 of a 26 px band and lost its bottom third in both engines, with
            #: every text clause above green -- the text is in `runs` whether or not it is legible,
            #: which is why a clause about the WORDS cannot be a clause about the PICTURE.
            tab_runs = [r for r in runs if r["text"] in WANT_TABS]
            strip_top = win.get("h", 0) - strip_h_device(page)
            spills = [r for r in tab_runs
                      if r["y"] < strip_top or r["y"] + r["size"] > win.get("h", 0)]
            out["readings"]["stripBand"] = {"top": strip_top, "bottom": win.get("h", 0),
                                            "labels": [[r["y"], r["y"] + r["size"]]
                                                       for r in tab_runs]}
            out["readings"]["labelsSpilling"] = [r["text"] for r in spills]
            out["clauses"]["andNoLabelSpillsItsStrip"] = bool(tab_runs) and not spills

            #: No column is drawn whose every cell is the unknown mark, which is the invariant
            #: and not "four named columns are absent". The difference is what the clause can see:
            #: on this kernel `reply` stamps an exit with its call's own entry time, so four of
            #: syscount's eight columns hold the mark in every row -- 286 of the table's 434 CSS px
            #: of figures spent on nothing -- and the view withholds them and puts a magnitude bar
            #: in the room. A kernel that stamped a real exit would fill those columns and drawing
            #: them would be right, so a clause asserting their ABSENCE would go red over a better
            #: system. Stated as the invariant, both worlds pass and the broken one does not.
            #:
            #: A cell is attributed to its column by the x the renderer recorded, not by any
            #: here: every figure column is right-aligned, so a cell and its head share an anchor
            #: exactly. The first version of this clause gated on the drawn caveat instead, and
            #: under `--control timed-columns-never-dropped` that caveat falls back to the
            #: `live processes:` baseline where its budget is 8 characters -- so the gate failed,
            #: the clause took its REFUSAL branch, the declared move was satisfied, and the run
            #: printed a diagnosis that was false. The control was attached to the caveat's
            #: clipping and not to the drop, which is a lever attached to the wrong thing.
            sc = page.evaluate(
                "import('/src/views/syscount.mjs').then(m => ({"
                " all: m.SYSCOUNT_METRICS.COLUMNS.map(c => c.head),"
                " dropped: m.SYSCOUNT_METRICS.COLUMNS.filter(c => c.timedOnly).map(c => c.head),"
                " unknown: m.SYSCOUNT_METRICS.UNKNOWN_CELL }))", await_promise=True) or {}
            sc_all = sc.get("all") or []
            sc_dropped = sc.get("dropped") or []
            sc_kept = [h for h in sc_all if h not in sc_dropped]
            unknown_cell = sc.get("unknown") or ""
            #: Read after a settle, because the table is empty until the first sample lands and a
            #: column with no rows under it is vacuously empty.
            settle(page, 2500)
            sc_win = page.evaluate(f"({WINDOW_RUNS})({json.dumps(LABEL)})") or {}
            sc_runs = sc_win.get("runs") or []
            sc_texts = [r["text"] for r in sc_runs]
            heads_at = {r["text"]: r["y"] for r in sc_runs if r["text"] in sc_all}
            anchors = {r["text"]: r["x"] for r in sc_runs if r["text"] in sc_all}

            def cells_under(head):
                """Every run sharing that head's x, below it. The renderer's own record."""
                if head not in anchors:
                    return []
                return [r["text"] for r in sc_runs
                        if r["x"] == anchors[head] and r["y"] > heads_at[head]]

            empty_drawn = {h: cells_under(h) for h in sc_dropped if h in sc_texts}
            all_mark = {h: c for h, c in empty_drawn.items()
                        if c and all(t.strip() == unknown_cell for t in c)}
            out["readings"]["syscallColumns"] = {
                "kept": sc_kept, "droppable": sc_dropped, "unknownCell": unknown_cell,
                "drawn": sorted(set(sc_texts) & set(sc_all)),
                "droppableDrawnWithCells": {h: len(c) for h, c in empty_drawn.items()},
                "drawnAndEntirelyUnknown": sorted(all_mark),
            }
            if not (sc_dropped and sc_kept):
                out["clauses"]["theSyscallsTabDrawsNoColumnItCannotFill"] = False
                out["readings"]["dropClauseRefused"] = (
                    "the view declares no timedOnly column, so there is no column this clause "
                    "could be about")
            else:
                #: The kept columns MUST be drawn, or a window that drew no table at all would
                #: satisfy the invariant vacuously.
                out["clauses"]["theSyscallsTabDrawsNoColumnItCannotFill"] = (
                    all(h in sc_texts for h in sc_kept) and not all_mark)

            #: The census is four meters, every one of them drawn, as four panels down
            #: the right-hand column, below the parked pane, each panel a label over a graph over
            #: its numerals. The one defect the move can introduce is a stack drawn over the pane
            #: or over the footer, so what is asserted is WHERE each panel's two text runs landed:
            #: inside the right-hand column, on the baselines the view derived, below the seam the
            #: view publishes. `census-over-the-pane` is the world where the anchor is wrong.
            #:
            #: Asserted on the LABEL and on the NUMERALS at the x and y the view derived, not on
            #: the text alone. A run present at the wrong y is a run drawn over the panel above it,
            #: which reads as a corrupt window and which a membership test cannot see.
            band = page.evaluate(f"({METER_BAND})({json.dumps(LABEL)})", await_promise=True) or {}
            meters = band.get("meters") or []
            by_base = {}
            for r in sc_runs:
                by_base.setdefault(r["y"], []).append(r)
            placed, unplaced = [], []
            pane_left = band.get("paneLeft") or 0
            cen_top = band.get("cenTop") or 0
            for meter in meters:
                label_row = by_base.get(meter["labelY"]) or []
                value_row = by_base.get(meter["valueY"]) or []
                label_at = any(r["text"] == meter["label"] and r["x"] == meter["labelX"]
                               for r in label_row)
                value_at = any(r["x"] == meter["labelX"] and r["text"] for r in value_row)
                #: In the right-hand column and below the seam, which is what says the stack is
                #: where the view puts it and not where it used to be. Both are the view's own
                #: numbers, read back out of the page.
                in_column = meter["labelX"] >= pane_left and meter["labelY"] >= cen_top
                (placed if (label_at and value_at and in_column) else unplaced).append(
                    {"id": meter["id"], "labelAtXY": label_at, "valueAtXY": value_at,
                     "inColumn": in_column, "labelY": meter["labelY"],
                     "drew": [r["text"] for r in label_row + value_row]})
            out["readings"]["censusMeters"] = {
                "count": len(meters), "panels": band.get("panels"),
                "placed": [m["id"] for m in placed], "unplaced": unplaced,
                "paneLeft": pane_left, "cenTop": cen_top, "innerW": band.get("innerW"),
            }
            out["clauses"]["everyCensusMeterIsDrawnWhereTheViewSaysItIs"] = (
                len(meters) >= 4 and not unplaced)

            #: And the parked pane still has ROOM for its rows. The clause above cannot say this:
            #: it reads the stack's own `censusTopFor`, so it asks whether the view drew where the
            #: view SAYS, which is satisfied by any anchor at all -- `census-over-the-pane` moved
            #: nothing against it, measured. The two sections share one column, so the property
            #: that matters is about BOTH: a stack anchored wrongly either covers the pane or
            #: starves it, and the pane's row bound is derived from the seam.
            #:
            #: Asserted on the pane's own rows, at the x the pane draws them and between its
            #: heading and the footer -- neither of which the anchor can move. The desktop always
            #: has parked processes (this window's own reader is one, parked in `read`), so a pane
            #: with no row under its heading is a pane that was given no room.
            pane_rows = [r for r in sc_runs
                         if r["x"] == pane_left
                         and band.get("colheadY", 0) < r["y"] < band.get("footTop", 0)]
            out["readings"]["parkedPaneRows"] = {
                "count": len(pane_rows), "paneLeft": pane_left,
                "colheadY": band.get("colheadY"), "footTop": band.get("footTop"),
                "drew": [[r["y"], r["text"][:20]] for r in pane_rows[:6]],
            }
            out["clauses"]["theParkedPaneStillHasRoomForItsRows"] = len(pane_rows) >= 1

            #: A column boundary is a seam too, and this is the one press that proves it from
            #: outside the process. `col:COUNT` divides `SYSCALL` from `COUNT`, and `SYSCALL` is the
            #: only column in the table anchored to the left edge -- so its own x is untouched by
            #: the pane drag two blocks above, and what a narrowing does to it is visible in the
            #: TEXT alone.
            #:
            #: Scored on the drawn cells and never on the hairline, for the band seam's reason: a
            #: view told its seam moved redraws the divider from the offset it was handed, so the
            #: line agrees with a grid that did not re-fit. The reading that cannot be faked is a
            #: cell that lost characters and gained the clip mark.
            #:
            #: Three conjuncts, because two of them hold in a world where the drag reached the
            #: wrong thing. A cell that merely got shorter is also what a different sample of
            #: syscalls looks like; a cell carrying the mark is what only a narrowed column can
            #: draw. And `COUNT` keeping its anchor is the other half of the model -- the boundary
            #: resizes the column to its LEFT and the one to its right stays where the view put it.
            #: BEFORE the pane drag below, and the order is load-bearing. `seam_point` resolves
            #: the frame with NO offsets, because a process's `seamOffset` lives in its own account
            #: and the page cannot read it -- so it aims at the UNDRAGGED position of whatever it
            #: is asked for. `col:COUNT` is `fromRight: 390`, so once the pane has been dragged
            #: 120 CSS px left every right-anchored boundary has moved with the table's edge and
            #: this point is 120 px off the live hairline. Measured: the press landed on the
            #: surface, the grab never took, and `posAfter` came back equal to `pos` -- which is
            #: why that figure is recorded beside the clause rather than inferred from the cells.
            #: 64 and not 130, gated against the boundary's own room for the pane seam's reason.
            #: A drag past the floor is clamped, and the clause then reads as a boundary that did
            #: not track the pointer over a view that refused correctly. The gate is what makes a
            #: floor RISE a refusal rather than a silent clamp, and it has fired once: under the
            #: content-sized table `col:COUNT` admits 85.8 CSS px of leftward travel where it
            #: admitted 93, and the refusal named the figure rather than the clause going red over
            #: a clamp. 80 px also left `SYSCALL` at exactly `COL_MIN_CHARS`, which the floor test
            #: below reads as a snap; 64 leaves it 7 characters of 14. The drag is NOT derived from
            #: `lo`, which would hide the next such rise.
            COL_DRAG_CSS = 64
            COL_MARGIN_CSS = 8
            focus_window(page, LABEL)
            settle(page, 300)
            #: The heads the window actually drew, read out of the renderer's own record, so the
            #: frame this aims at is the one the view's hit test answers from. See `seam_point`.
            drawn_heads = sorted(set(sc_texts) & set(sc_all))
            col_grip = seam_point(page, LABEL, "col:COUNT", heads=drawn_heads)
            pre_runs = (page.evaluate(f"({WINDOW_RUNS})({json.dumps(LABEL)})")
                        or {}).get("runs") or []

            foot_top = band.get("footTop") or 0

            def col_cells(runs, head):
                """That head's cells: the runs at its x, below it and above the footer.

                The footer bound is not tidiness. `SYSCALL` is the one left-anchored column, and the
                footer line sits at the same x under it -- `rows 1-26 of 31`, fifteen characters,
                which is longer than any cell the column can hold once it is narrowed. Without the
                bound the longest "cell" is the footer in both worlds, so the clause reads a run
                the drag cannot touch and holds whatever the grid did. It is the same filter the
                parked-pane clause above uses, for the same reason.
                """
                at = next((r for r in runs if r["text"] == head), None)
                if not at or not foot_top:
                    return []
                return [r["text"] for r in runs
                        if r["x"] == at["x"] and at["y"] < r["y"] < foot_top]

            pre_cells = col_cells(pre_runs, "SYSCALL")
            pre_right = next((r["x"] for r in pre_runs if r["text"] == "COUNT"), None)
            #: Read off `src/abi.mjs` and not written out, because the mark is the ABI's and a
            #: literal here would agree with a view that stopped using it.
            clip_mark = page.evaluate(
                "import('/src/abi.mjs').then((m) => m.CLIP_MARK)", await_promise=True)
            col_room = ((col_grip["pos"] - col_grip["lo"])
                        if col_grip and col_grip.get("lo") is not None else None)
            if (not col_grip or not pre_cells or pre_right is None or not clip_mark
                    or col_room is None or col_room < COL_DRAG_CSS + COL_MARGIN_CSS):
                out["clauses"]["aDragOnAColumnBoundaryNarrowsThatColumn"] = False
                out["readings"]["columnClauseRefused"] = (
                    f"grip {col_grip!r}, {len(pre_cells)} cell(s) under CALL, "
                    f"CALLS at {pre_right!r}, mark {clip_mark!r}, "
                    f"room {col_room!r} CSS px for a {COL_DRAG_CSS} px drag")
            else:
                page.call("Input.dispatchMouseEvent", type="mousePressed",
                          x=col_grip["x"], y=col_grip["y"], button="left",
                          clickCount=1, buttons=1)
                settle(page, 300)
                for n in (1, 2, 3, 4):
                    page.call("Input.dispatchMouseEvent", type="mouseMoved",
                              x=col_grip["x"] - COL_DRAG_CSS * n // 4, y=col_grip["y"],
                              button="left", buttons=1)
                settle(page, 500)
                page.call("Input.dispatchMouseEvent", type="mouseReleased",
                          x=col_grip["x"] - COL_DRAG_CSS, y=col_grip["y"], button="left",
                          clickCount=1, buttons=0)
                settle(page, 600)
                post_runs = (page.evaluate(f"({WINDOW_RUNS})({json.dumps(LABEL)})")
                             or {}).get("runs") or []
                post_cells = col_cells(post_runs, "SYSCALL")
                post_right = next((r["x"] for r in post_runs if r["text"] == "COUNT"), None)
                marked = [t for t in post_cells if t.endswith(clip_mark)]
                dpr_col = band.get("dpr") or 1
                want_col = round(COL_DRAG_CSS * dpr_col)
                moved_right = (pre_right - post_right) if post_right is not None else None
                out["readings"]["columnDrag"] = {
                    #: What the press landed on, for the pane seam's reason: a boundary that did
                    #: not move and a press that reached another window are otherwise one reading.
                    "hitEl": page.evaluate(
                        f"((p) => {{ const el = document.elementFromPoint(p.x, p.y);"
                        f" return el ? `${{el.tagName}}.${{el.className}}`.slice(0, 24) : null;"
                        f" }})({json.dumps({'x': col_grip['x'], 'y': col_grip['y']})})"),
                    "grip": col_grip, "dragCss": COL_DRAG_CSS, "mark": clip_mark,
                    "roomCss": col_room,
                    "wantPx": want_col, "dpr": dpr_col, "callsMovedPx": moved_right,
                    "longestBefore": max((len(t) for t in pre_cells), default=0),
                    "longestAfter": max((len(t) for t in post_cells), default=0),
                    "cellsBefore": len(pre_cells), "cellsAfter": len(post_cells),
                    "markedAfter": marked[:4],
                }
                #: A second reading, because the first is the clause's figures and this is what a
                #: red one needs: which heads the narrowed table still draws, and the texts sitting
                #: at the leftmost x. A clause that reports zero cells and nothing about the
                #: picture sends its reader back to the browser.
                pre_x = next((r["x"] for r in pre_runs if r["text"] == "SYSCALL"), None)
                out["readings"]["columnAfter"] = {
                    "callXBefore": pre_x,
                    "headsAfter": [r["text"] for r in post_runs if r["text"] in sc_all],
                    "atCallX": [r["text"] for r in post_runs if r["x"] == pre_x][:6],
                    "leftmost": sorted({r["x"] for r in post_runs})[:4],
                }
                #: The BOUNDARY moves by exactly the drag and `SYSCALL` loses characters: the two
                #: halves of the model, asserted separately. The boundary's displacement is the one
                #: that cannot be produced by anything but a tracked drag -- a boundary that snapped
                #: to a floor also moves, and only one that followed the pointer moves by the
                #: distance it was dragged. The cell reading is the one that cannot be produced by
                #: moving a line without re-fitting the grid.
                #:
                #: Read off the seam and not off `COUNT`' head, which is this clause's own
                #: correction. It asserted that the head moved by the drag, which was true of the
                #: anchor model: the boundary WAS the anchor of the column to its right, so moving
                #: it moved that column's ink. Under the width model the boundary is `SYSCALL`'s
                #: right edge and `COUNT`' left edge, and `COUNT` is right-aligned -- its ink is
                #: flush to
                #: the far side of its box, so its own head does not move at all. Measured:
                #: `callsMovedPx` 0 against a wanted 160, while `SYSCALL`'s longest cell went 14
                #: characters to 7. The clause was reporting the model it was written for, over a
                #: drag that had done exactly what the new model promises.
                #: The displacement is NOT read back here, and that is a limit of this rig rather
                #: than a thing left undone. `seam_point` resolves the frame with no offsets, so it
                #: reports where an UNDRAGGED boundary rests and reports it identically before and
                #: after -- `moved_seam` is 0 in every world, which is the inert-lever species. The
                #: stored displacement lives in the process and no reading here reaches it.
                #:
                #: What stands in for it is the FLOOR test, which is a different measurement and not
                #: a weaker one: `COL_MIN_CHARS` is the clamp a snap would land on, so a post-drag
                #: budget strictly above it says the boundary stopped where the pointer was and not
                #: at a bound. A snap to the floor and a tracked drag are otherwise one reading, and
                #: that is the discrimination the displacement was there to make.
                #: `bench/columns/probe.mjs` scores the displacement itself over the real module.
                floor_chars = page.evaluate(
                    "import('/src/views/columns.mjs').then((m) => m.COL_MIN_CHARS)",
                    await_promise=True)
                longest_after = max(len(t) for t in post_cells) if post_cells else 0
                out["readings"]["columnDrag"]["floorChars"] = floor_chars
                out["readings"]["columnDrag"]["aboveFloorBy"] = (
                    longest_after - floor_chars if floor_chars else None)
                out["clauses"]["aDragOnAColumnBoundaryNarrowsThatColumn"] = bool(
                    post_cells and pre_cells
                    and longest_after < max(len(t) for t in pre_cells)
                    and floor_chars and longest_after > floor_chars
                    and marked)

            #: And a reader can DRAG the divider between the two columns, which is the half no
            #: node probe can reach: `bench/seams/probe.mjs` scores every property of the seam over
            #: the real module, and none of it says that a real press at the drawn hairline reaches
            #: the view at all. A seam the host never routes a press to is a seam that is correct
            #: and inert.
            #:
            #: Measured on the census labels as they were DRAWN, read out of `Surface.runs`
            #: before and after -- NOT on the x the view would derive. `METER_BAND` resolves
            #: `paneLeftFor` with no offsets, so it reports where an undragged seam puts the
            #: labels, and reports it identically in both worlds: the first version of this
            #: clause read 0 px moved against a wanted 240 over a window whose picture had in fact
            #: moved. An expectation derived from the subject is one the subject cannot fail.
            #:
            #: The window is RAISED first, measured: `term` is staged last and the kernel cascades
            #: it down-right, so a point in the lower half of this window is under another frame.
            #: The timeline drag two blocks down aims near the top, where nothing covers it, which
            #: is why that clause never needed this.
            #:
            #: The drag is several samples with the button held, for the timeline's reason:
            #: `WPTR_DOWN` rides the down record alone and a held move carries `event.buttons` in
            #: `ev.c`, so a host testing the bit drops every sample.
            #: 80 and not 120, and the room is GATED rather than the drag being derived from it.
            #: `SEAM_PANE.lo` is the table's own minimum width as well as the section's floor, so
            #: the seam admits only `pos - lo` px of leftward travel -- measured at 97 here. A 120
            #: px drag is clamped to 97, every label moves 194 device px against a wanted 240, and
            #: the clause reads as a seam that did not track the pointer when in fact the view
            #: refused correctly. Deriving the drag FROM `lo` would hide a floor that rose wrongly,
            #: so the rig refuses a window it cannot drag the whole distance in and says so.
            #: 60 and the direction chosen by where the room IS, which is a change of rig and not a
            #: weakened clause: the assertion is still that EVERY label moves by the whole drag
            #: within one device pixel. Since the table's right-anchored columns are packed off the
            #: window's edge, the seam RESTS at the table's own content width -- 44 CSS px above
            #: `SEAM_PANE.lo`, where it used to rest 97 above it -- so the leftward travel this
            #: clause was written around no longer exists at any window width. `lo` is the table's
            #: minimum and `pos` is its resting width, and neither grows with the window; only `hi`
            #: does. Deriving the distance FROM the room would hide a floor that rose wrongly, which
            #: is why it is a constant and only the SIDE is chosen.
            DRAG_CSS = 60
            DRAG_MARGIN_CSS = 8
            focus_window(page, LABEL)
            settle(page, 300)
            grip = seam_point(page, LABEL, "pane")
            label_names = [m["label"] for m in meters]
            drawn_x = lambda runs: {r["text"]: r["x"] for r in runs if r["text"] in label_names}
            before_x = drawn_x(sc_runs)
            rooms = ((grip["pos"] - grip["lo"], -1), (grip["hi"] - grip["pos"], 1)) if (
                grip and grip.get("lo") is not None and grip.get("hi") is not None) else ()
            room, way = max(rooms, default=(None, -1))
            if not grip or not before_x or room is None or room < DRAG_CSS + DRAG_MARGIN_CSS:
                out["clauses"]["aDragOnTheSeamMovesBothSections"] = False
                out["readings"]["seamClauseRefused"] = (
                    f"grip {grip!r}, {len(before_x)} census label(s) drawn of {label_names}, "
                    f"room {room!r} CSS px for a {DRAG_CSS} px drag")
            else:
                page.call("Input.dispatchMouseEvent", type="mousePressed",
                          x=grip["x"], y=grip["y"], button="left", clickCount=1, buttons=1)
                settle(page, 300)
                for n in (1, 2, 3, 4):
                    page.call("Input.dispatchMouseEvent", type="mouseMoved",
                              x=grip["x"] + way * DRAG_CSS * n // 4, y=grip["y"],
                              button="left", buttons=1)
                settle(page, 500)
                page.call("Input.dispatchMouseEvent", type="mouseReleased",
                          x=grip["x"] + way * DRAG_CSS, y=grip["y"], button="left",
                          clickCount=1, buttons=0)
                settle(page, 600)
                after_runs = (page.evaluate(f"({WINDOW_RUNS})({json.dumps(LABEL)})")
                              or {}).get("runs") or []
                after_x = drawn_x(after_runs)
                dpr = band.get("dpr") or 1
                want = round(DRAG_CSS * dpr)
                #: Signed BY the direction dragged, so the wanted figure stays positive whichever
                #: side the room was on. Leaving it as `before - after` would compare a rightward
                #: drag's -120 against a wanted +120 and report a tracking seam as a dead one.
                shifts = {k: way * (after_x[k] - before_x[k]) for k in before_x if k in after_x}
                out["readings"]["seamDrag"] = {
                    #: What the press actually landed on, recorded beside the figure. Without it a
                    #: seam that did not move and a press that reached another window are the same
                    #: reading, and the first sends a reader into the view's hit test.
                    "hitEl": page.evaluate(
                        f"((p) => {{ const el = document.elementFromPoint(p.x, p.y);"
                        f" return el ? `${{el.tagName}}.${{el.className}}`.slice(0, 48) : null;"
                        f" }})({json.dumps({'x': grip['x'], 'y': grip['y']})})"),
                    "grip": grip, "wantPx": want, "dpr": dpr, "shifts": shifts,
                    "roomCss": room, "way": way,
                    "labelsBefore": len(before_x), "labelsAfter": len(after_x),
                }
                #: EVERY label moves by the drag, within one device pixel -- not "something moved".
                #: A seam that jumps to a floor also moves, and only a seam that tracked the
                #: pointer moved by the distance it was dragged. The tolerance is the CSS-to-device
                #: rounding and nothing else.
                out["clauses"]["aDragOnTheSeamMovesBothSections"] = (
                    len(shifts) == len(before_x) and len(shifts) >= 4
                    and all(abs(v - want) <= dpr for v in shifts.values()))

            #: And the newest reading is drawn, at the right edge of its own track, however small
            #: it is. The band is a graph over time: a meter's current figure is the HEIGHT of the
            #: rightmost column, so the ring on a live desktop -- a few hundred records of 524,288,
            #: under 0.2% of a nine-pixel band -- rounds to zero and draws nothing at all without a
            #: one-pixel floor. An empty column says the ring is EMPTY rather than nearly so, which
            #: is the reading `src/views/strace.mjs`' census is built to refuse. `no-hairline-fill`
            #: is the code without that floor and it moves this clause alone.
            #:
            #: Read as pixels, in two places inside ONE column, because the distinction is between
            #: a column one pixel tall and a column of none and no text run carries it. The bottom
            #: row must be ink and the top row must not: that pair is what tells a hairline from an
            #: empty track, since the track and a full column are each one flat colour and either
            #: sample alone reads the same in both worlds.
            #:
            #: It is also the clause on the TIME axis. The x comes from the view's own tiling --
            #: the midpoint of the last column's boundary pair -- so a graph that drew `now` at the
            #: left, or that drew the columns at a pitch the view does not use, leaves the right
            #: edge of the track empty and this goes red.
            def opaque(c):
                return bool(c) and c[3] > 0

            ring = next((m for m in meters if m["id"] == "ring"), None)
            fills = [{"id": m["id"], "nowX": m["nowX"], "nowBottomAt": m["nowBottomAt"],
                      "nowNextAt": m["nowNextAt"], "nowTopAt": m["nowTopAt"]} for m in meters]
            out["readings"]["meterFills"] = fills
            if ring is None:
                out["clauses"]["aNearlyEmptyBarStillDrawsItsFill"] = False
                out["readings"]["fillClauseRefused"] = "the view publishes no meter called `ring`"
            else:
                #: Every sample opaque -- the track itself is painted, so transparency is not the
                #: test -- the bottom row different from the top, and the row just above the
                #: bottom the SAME as the top. The first pair says a column was drawn where a
                #: reading near zero would otherwise round away; the second says it was drawn
                #: upward from the floor and is exactly the floor's own height, which is the only
                #: arrangement a 0.2% reading of a nine-pixel band has.
                out["clauses"]["aNearlyEmptyBarStillDrawsItsFill"] = (
                    opaque(ring["nowBottomAt"]) and opaque(ring["nowTopAt"])
                    and opaque(ring["nowNextAt"])
                    and ring["nowBottomAt"] != ring["nowTopAt"]
                    and ring["nowNextAt"] == ring["nowTopAt"])

            #: THE ACTIVE VIEW ANSWERS ITS OWN KEYS. A press of `2` on the filesystem tab asks
            #: `debugfs` for its NAMES view, which is the button the recording showed doing
            #: nothing: the window's strip had taken every bare digit for its own tab switch one
            #: layer out, so five drawn tabs answered nothing. Asserted through the COLUMN HEADS
            #: the view draws, which is what a reader sees -- an account field would have agreed
            #: with a view that never redrew. The heads are read out of the view module in the
            #: page, so this probe holds no second copy of them.
            #: `dropWhenUniform` columns are EXCLUDED, and the exclusion is the clause's own
            #: honesty: such a column is drawn only where two rows disagree about it, so a head a
            #: view may legitimately withhold cannot be the evidence that the view redrew. Reading
            #: the raw `v.columns` made this clause red over a window that was correct -- `NAMEMAX`
            #: is one ABI constant on every mount here, so the view drops it and the probe asked
            #: for it anyway.
            heads = page.evaluate(
                "import('/src/views/debugfs.mjs').then(m => Object.fromEntries("
                "m.VIEWS.map(v => [v.id, v.columns.filter(c => !c.dropWhenUniform)"
                ".map(c => c.head)])))",
                await_promise=True) or {}
            only_mounts = [h for h in heads.get("mounts", []) if h not in heads.get("names", [])]
            only_names = [h for h in heads.get("names", []) if h not in heads.get("mounts", [])]
            out["readings"]["headsOnlyIn"] = {"mounts": only_mounts, "names": only_names}
            if not (only_mounts and only_names):
                # The two views share every column head, so this clause has nothing to tell them
                # apart and MUST NOT report a pass. A probe that cannot host its own subject
                # refuses rather than reporting green over a world it never built.
                out["clauses"]["aDigitReachesTheViewAndNotTheStrip"] = False
                out["clauses"]["andEveryViewNameShownFitsSideBySide"] = False
                out["readings"]["keyClauseRefused"] = "mounts and names share all column heads"
            else:
                #: THE WINDOW MUST BE FOCUSED FIRST, and this is not a detail of the rig: a key
                #: reaches the window the shell has focused, and the desktop still holds focus
                #: after a double click on an icon. Without this the presses go nowhere and both
                #: readings come back empty, which reads exactly like a view that ignores its
                #: keys -- it was the first result this clause gave.
                focus_window(page, LABEL)
                settle(page, 300)
                #: ONE Tab, and not the digit `3`. The strip keeps Tab and nothing else, which is
                #: the whole fix: a bare digit belongs to the view. Pressing `3` here would leave
                #: the syscalls tab up and report this clause red over a correct window, which is
                #: what it did first.
                press_key(page, TAB_KEY)  # syscalls -> filesystem
                settle(page, 500)
                before = run_texts(page, LABEL)
                press_key(page, "2")      # debugfs' own NAMES view
                settle(page, 500)
                after = run_texts(page, LABEL)
                out["readings"]["beforeSample"] = " | ".join(before)[:200]
                out["readings"]["afterSample"] = " | ".join(after)[:200]
                out["readings"]["beforeKey"] = sorted(set(before) & set(only_mounts))
                out["readings"]["afterKey"] = sorted(set(after) & set(only_names))
                out["clauses"]["aDigitReachesTheViewAndNotTheStrip"] = (
                    all(h in before for h in only_mounts)
                    and all(h in after for h in only_names)
                    and not any(h in after for h in only_mounts))

                #: All five view names are drawn, AND none of them runs into the next one. The
                #: strip is still up, so this reads the same frame the clause above did.
                #:
                #: The second half is the one the PITCH is about, and the first half alone was the
                #: wrong property: nothing clips a view head -- `DLT_ELLIPSIS` is declared and
                #: implemented by nothing (355), and the head is drawn with no `clipTo` -- so a
                #: pitch too small for its names does not truncate them, it OVERLAPS them and
                #: sends a press on a drawn name to the tab beside it. The first version of this
                #: clause asserted the names were drawn whole, which stayed green at the hand-set
                #: 96 the rename outgrew, and `--control tab-pitch-ninetysix` refusing to move is
                #: what said so.
                #:
                #: The ink is measured with the ABI's own advance against the run's own size, both
                #: in device px, so the figure needs no ratio of the probe's own.
                head_runs = sorted(
                    (r for r in run_records(page, LABEL) if r["text"] in WANT_VIEWS),
                    key=lambda r: r["x"])
                overlaps = [
                    {"left": a["text"], "right": b["text"],
                     "inkEnd": round(a["x"] + len(a["text"]) * MONO_ADVANCE_PER_PX * a["size"], 1),
                     "nextAt": b["x"]}
                    for a, b in zip(head_runs, head_runs[1:])
                    if a["x"] + len(a["text"]) * MONO_ADVANCE_PER_PX * a["size"] > b["x"]
                ]
                leaked = [h for h in HIDDEN_VIEWS if h in after]
                out["readings"]["viewHeads"] = {
                    "wanted": WANT_VIEWS, "hidden": HIDDEN_VIEWS,
                    "missing": [h for h in WANT_VIEWS if h not in after],
                    "leaked": leaked,
                    "drawn": len(head_runs), "overlaps": overlaps,
                }
                out["clauses"]["andEveryViewNameShownFitsSideBySide"] = (
                    bool(WANT_VIEWS) and bool(HIDDEN_VIEWS)
                    and len(head_runs) == len(WANT_VIEWS) and not overlaps and not leaked)

            #: A press on a drawn button hits the button that was drawn. The blocking tab's
            #: transport is positioned from the view's `tableW`, and the window passed its hit test
            #: a state object with no such field -- so the view fell back to its own module
            #: `TABLE_W` and tested a box 140 px left of the one on screen. The drawn button
            #: answered nothing and blank chrome beside it toggled the tail, which is exactly the
            #: pairing `transportBoxFor`'s docstring exists to prevent. Aimed at the box the
            #: RENDERER's own metrics put on screen, and scored on the drawn `> live` / `|| paused`
            #: mark, because that mark is now the same field the timed read tests.
            press_key(page, TAB_KEY)      # filesystem -> blocking
            settle(page, 600)
            mark_before = transport_mark(page, LABEL)
            box = transport_box(page, LABEL)
            out["readings"]["transportBox"] = box
            if not box or not mark_before:
                out["clauses"]["aPressOnTheTransportHitsIt"] = False
                out["readings"]["transportRefused"] = "no box or no mark drawn"
            else:
                page.call("Input.dispatchMouseEvent", type="mousePressed",
                          x=box["x"], y=box["y"], button="left", clickCount=1, buttons=1)
                page.call("Input.dispatchMouseEvent", type="mouseReleased",
                          x=box["x"], y=box["y"], button="left", clickCount=1, buttons=0)
                settle(page, 600)
                mark_after = transport_mark(page, LABEL)
                out["readings"]["transportMark"] = {"before": mark_before, "after": mark_after}
                out["clauses"]["aPressOnTheTransportHitsIt"] = (
                    mark_before != mark_after and bool(mark_after))

            #: The trace names a process where the process changes, and the rows between carry no
            #: name. A trace is mostly runs of one process, so the column was the same sixteen
            #: glyphs repeated down thirty rows -- and the rows where it differs are exactly the
            #: context switches, the one thing a trace shows that no other view in this system can.
            #:
            #: Asserted as a COUNT and in both directions: strictly fewer names than rows, and at
            #: least one. A predicate stuck at "always suppress" leaves rows belonging to a process
            #: the window names nowhere, and one stuck at "never suppress" is the wall this removed;
            #: an assertion of only one bound passes over the other. Cells are attributed to their
            #: column by the x the renderer recorded, which is the same reading the syscalls clause
            #: above takes.
            press_key(page, TAB_KEY)       # blocking -> trace
            settle(page, 1500)
            tr = (page.evaluate(f"({WINDOW_RUNS})({json.dumps(LABEL)})") or {}).get("runs") or []
            tr_texts = [r["text"] for r in tr]
            #: `RECORD` is the trace table's leftmost column and the one every row carries, so it
            #: is what the row count is keyed by. It was `STEP` -- the window's own contiguous
            #: counter, removed because it said nothing beside the kernel's own number -- and a head
            #: this rig cannot find leaves `tr_anchor` short, which the refusal below reports.
            tr_anchor = {h: r["x"] for h in ("RECORD", "COMMAND")
                         for r in tr if r["text"] == h}
            tr_head_y = {h: r["y"] for h in ("RECORD", "COMMAND")
                         for r in tr if r["text"] == h}

            def tr_cells(head):
                if head not in tr_anchor:
                    return []
                return [r["text"] for r in tr
                        if r["x"] == tr_anchor[head] and r["y"] > tr_head_y[head]]

            recnos = tr_cells("RECORD")
            names = tr_cells("COMMAND")
            out["readings"]["traceColumn"] = {
                "rows": len(recnos), "namesDrawn": len(names),
                "sample": names[:4], "headsFound": sorted(tr_anchor),
            }
            if len(tr_anchor) != 2 or len(recnos) < 4:
                out["clauses"]["theTraceNamesAProcessWhereItChanges"] = False
                out["readings"]["traceClauseRefused"] = (
                    f"the trace tab drew {len(recnos)} row(s) under {sorted(tr_anchor)}, which is "
                    "too few for a suppression to be visible either way")
            else:
                out["clauses"]["theTraceNamesAProcessWhereItChanges"] = (
                    0 < len(names) < len(recnos))

            #: The rows reach the band, so there is no strip of blank paper under the last call.
            #:
            #: Measured in the PICTURE's own pitch and not in any constant: the gap from the last
            #: row to whatever is drawn below it, over the row pitch this probe differences out of
            #: the RECORD column itself. `strace` has two bottom bands and `maxRows` defaults to the
            #: taller, so this window fitted 35 rows under a 176 px lesson band and then drew the
            #: 26 px plain one -- 10 rows of empty table, which looks like a trace that ran out of
            #: records. 0.25 pitches after the fix against 10.25 before, so the bound sits far from
            #: both readings rather than beside either.
            row_ys = sorted({r["y"] for r in tr if r["x"] == tr_anchor.get("RECORD")})
            gaps = [b - a for a, b in zip(row_ys, row_ys[1:])]
            pitch = min(gaps) if gaps else 0
            below = [r["y"] for r in tr if row_ys and r["y"] > row_ys[-1]]
            blank = (min(below) - row_ys[-1]) if below and pitch else None
            out["readings"]["rowsToBand"] = {
                "rows": len(row_ys), "pitchPx": pitch, "blankPx": blank,
                "pitches": round(blank / pitch, 2) if blank and pitch else None,
            }
            if blank is None:
                out["clauses"]["theRowsReachTheBandBelowThem"] = False
                out["readings"]["blankClauseRefused"] = (
                    f"{len(row_ys)} RECORD row(s), {len(below)} run(s) below them, pitch {pitch}")
            else:
                out["clauses"]["theRowsReachTheBandBelowThem"] = blank <= 2.5 * pitch

            #: A drag along the timeline scrubs, and the MOVE is what this measures -- not the
            #: press. The press is taken first and its step recorded, so the only thing that can
            #: move the step again is the motion sample, which is the half that was unreachable:
            #: `WPTR_DOWN` rides the down record alone and a held move carries `event.buttons` in
            #: `ev.c`, so a host testing the bit dropped every sample and the footer's own
            #: "drag bar to scrub" was a click and nothing more.
            left = track_point(page, LABEL, 0.15)
            right = track_point(page, LABEL, 0.85)
            out["readings"]["trackPoints"] = {"left": left, "right": right}
            if not left or not right:
                out["clauses"]["aDragAlongTheTimelineScrubs"] = False
                out["readings"]["dragClauseRefused"] = "the view published no track"
            else:
                page.call("Input.dispatchMouseEvent", type="mousePressed",
                          x=left["x"], y=left["y"], button="left", clickCount=1, buttons=1)
                settle(page, 400)
                after_press = step_shown(page, LABEL)
                #: Several samples, because one move is a jump and a drag is a stream -- and the
                #: button stays down through all of them, which is the state `ev.c` reports.
                for n in (1, 2, 3, 4):
                    page.call("Input.dispatchMouseEvent", type="mouseMoved",
                              x=left["x"] + (right["x"] - left["x"]) * n // 4,
                              y=left["y"], button="left", buttons=1)
                settle(page, 500)
                after_drag = step_shown(page, LABEL)
                page.call("Input.dispatchMouseEvent", type="mouseReleased",
                          x=right["x"], y=left["y"], button="left", clickCount=1, buttons=0)
                out["readings"]["dragSteps"] = {
                    "afterPress": after_press, "afterDrag": after_drag,
                }
                out["clauses"]["aDragAlongTheTimelineScrubs"] = (
                    after_press is not None and after_drag is not None
                    and after_drag > after_press)

            #: The trace tab's own band seam, pressed where the window DREW it.
            #:
            #: `seam_point` is asked with the plain band's height, which is the whole clause: the
            #: host handed the view no `bandH`, so the view's horizontal seam fell back to the
            #: LEARN band and hit-tested the divider 148 CSS px up among the step rows. Both the
            #: hairline and the grip were drawn correctly, which is why nothing looked wrong --
            #: *"the bottom bit does not drag even though it looks like it should"*.
            #:
            #: Scored on the ROWS and not on the hairline. A view told its seam moved redraws the
            #: line from the offset it was handed, so a clause reading the line reads the offset
            #: back and would pass over a host that moved the divider and refitted nothing. The
            #: rows are the section the seam divides, so they are the reading a reader has.
            focus_window(page, LABEL)
            rows_before = len({r["y"] for r in tr if r["x"] == tr_anchor.get("RECORD")})
            band_pt = seam_point(page, LABEL, "band", 0, "strace", "STRACE_METRICS",
                                 ", m.PLAIN_BAND_H")
            out["readings"]["traceBandSeam"] = {"point": band_pt, "rowsBefore": rows_before}
            if not band_pt or not rows_before:
                out["clauses"]["aDragOnTheTraceTabsBandSeamRefitsTheRows"] = False
                out["readings"]["bandClauseRefused"] = (
                    f"seam point {band_pt}, {rows_before} row(s) before the drag")
            else:
                #: UP, so the band grows and the rows must give some back. Down would be bounded by
                #: the band's own floor on a short window and could legitimately move nothing.
                lift = 90
                page.call("Input.dispatchMouseEvent", type="mousePressed",
                          x=band_pt["x"], y=band_pt["y"], button="left", clickCount=1, buttons=1)
                for n in (1, 2, 3, 4):
                    page.call("Input.dispatchMouseEvent", type="mouseMoved",
                              x=band_pt["x"], y=band_pt["y"] - lift * n // 4,
                              button="left", buttons=1)
                settle(page, 600)
                page.call("Input.dispatchMouseEvent", type="mouseReleased",
                          x=band_pt["x"], y=band_pt["y"] - lift, button="left",
                          clickCount=1, buttons=0)
                settle(page, 600)
                after = (page.evaluate(
                    f"({WINDOW_RUNS})({json.dumps(LABEL)})") or {}).get("runs") or []
                head_x = next((r["x"] for r in after if r["text"] == "RECORD"), None)
                rows_after = len({r["y"] for r in after if r["x"] == head_x}) if head_x else 0
                out["readings"]["traceBandSeam"]["rowsAfter"] = rows_after
                out["readings"]["traceBandSeam"]["lostRows"] = rows_before - rows_after
                out["clauses"]["aDragOnTheTraceTabsBandSeamRefitsTheRows"] = (
                    0 < rows_after < rows_before)

            # ── where every boundary RESTS, in all four tabs ────────────────────────────────
            #: A FRESH window, because this clause is about the resting layout and the clauses
            #: above have dragged three seams in it. `q` ends the process, so the re-open is the
            #: same gesture a reader makes.
            press_key(page, "q")
            settle(page, 900)
            double_click(page, int(icon_box["x"] + icon_box["w"] / 2),
                         int(icon_box["y"] + icon_box["h"] / 2))
            settle(page, 2500)
            #: Each view's own table, reached the way a reader reaches it: Tab walks the strip and
            #: a digit picks a view inside the filesystem tab. The three `debugfs` tables are
            #: separate readings -- `names` and `blobs` end in a left-anchored column where
            #: `mounts` ends in a `fromRight: 0` one, and that is the pair `colSeams` bounds
            #: differently.
            TABLES = (("syscalls", 0, None), ("fs/mounts", 1, "1"), ("fs/names", 1, "2"),
                      ("fs/blobs", 1, "3"), ("parked", 2, None), ("trace", 3, None))
            rest = {}
            tight = {}
            at_tab = 0
            for name, tab_i, digit in TABLES:
                focus_window(page, LABEL)
                while at_tab != tab_i:
                    press_key(page, TAB_KEY)
                    at_tab = (at_tab + 1) % len(WANT_TABS)
                    settle(page, 400)
                if digit:
                    press_key(page, digit)
                    settle(page, 600)
                view_h = page.evaluate(
                    "import('/src/bin/inspect.mjs').then((m) => {"
                    " const host = (globalThis.INDEX || {}).host;"
                    f" for (const e of host.frames.values()) {{ if (e && e.win"
                    f" && e.win.titleText === {json.dumps(LABEL)}) {{"
                    " const el = (e.surface && e.surface.el) || e.win.bodyEl;"
                    " return m.INSPECT_METRICS.viewHFor(el.getBoundingClientRect().height); } }"
                    " return null; })", await_promise=True)
                rows, how = boundary_clearance(page, LABEL, view_h or 1e9)
                rest[name] = {"how": how, "bounds": rows}
                #: A boundary is TIGHT when a glyph is within a pixel of it on either side, or over
                #: it. One pixel and not zero: a line resting exactly on a column's first glyph
                #: reads as the two columns having no boundary at all, which is the owner's report,
                #: and the arithmetic that places it has no reason to land on 0.0 rather than -0.2.
                tight[name] = [b for b in (rows or [])
                               if b["over"] or any(g is not None and g < 1
                                                  for g in (b["left"], b["right"]))]
            out["readings"]["restingBoundaries"] = {
                k: {"row": v["how"].get("row") if v["how"] else None,
                    "lines": len(v["bounds"] or []), "tight": tight[k]}
                for k, v in rest.items()}
            #: Every table must HAVE boundaries and none of them may touch. The first half is not
            #: decoration: a view that drew none at all would otherwise pass this with nothing to
            #: measure, which is the lever-attached-to-nothing `CLAUDE.md` names.
            out["clauses"]["everyColumnBoundaryRestsClearOfTheInkBesideIt"] = (
                all(len(v["bounds"] or []) >= 3 for v in rest.values())
                and not any(tight.values()))
    finally:
        httpd.shutdown()
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--control", choices=sorted(CONTROLS),
                    help="serve a patched tree; the run MUST move exactly the declared clauses")
    args = ap.parse_args(argv)
    out = run(args.headed, args.control or "")
    print(f"launcher  Name={LABEL!r}  Exec={EXEC!r}")
    print(f"tabs      {', '.join(WANT_TABS)}")
    for k, v in out["readings"].items():
        print(f"  {k:<14} {json.dumps(v)[:240]}")
    if out.get("fatal"):
        print(f"\nCANNOT MEASURE: {out['fatal']}")
        return 3
    print("")
    failed = [k for k, ok in out["clauses"].items() if not ok]
    for clause, ok in out["clauses"].items():
        print(f"  [{'ok ' if ok else 'BAD'}] {clause}")
    print(f"\n{len(out['clauses']) - len(failed)} of {len(out['clauses'])} clause(s) ok")
    if not args.control:
        return 1 if failed else 0
    want = CONTROLS[args.control]["moves"]
    print(f"control {args.control}: {CONTROLS[args.control]['why']}")
    if set(failed) != want:
        print(f"control did not move what it declares.\n  declared: {sorted(want)}"
              f"\n  moved:    {sorted(failed)}")
        return 4
    print(f"it moved exactly what it declares: {sorted(want)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
