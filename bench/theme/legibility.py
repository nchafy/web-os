#!/usr/bin/env python3
"""CAN A READER READ THE TWO THINGS A LIGHT DEFAULT PUT ON A BACKDROP THAT DID NOT CHANGE WITH IT?

Both defects shipped together and both are the same mistake: a colour was derived from the window
body's ground where the thing it sits on is NOT the window body. A reader reported them from a
screenshot, which is the only instrument either had.

  1. A DESKTOP ICON'S LABEL is drawn over the WALLPAPER, and no scheme changes the wallpaper. Bound
     to `INK`, a light scheme drew near-black names over `.aero-desktop`'s blue gradient — 3.33
     against SC 1.4.3's 4.5 at the gradient's lightest stop and 1.11 at its darkest.
  2. A ROW'S DOG-EARED CORNER is a notch, and a notch has no path op: it is a fill of THE
     BACKGROUND over a fill of the foreground. The background was `surfacePaper()`, which is the
     surface's own clear colour and not what is behind a row that was filled first — so a SELECTED
     row got a white square cut into its icon over the selection's green band.

NEITHER IS ASSERTABLE THE SAME WAY, and the split is the reason this is one probe and not two
clauses in an existing one.

The LABEL is pixels. `Surface.report().runs` records a text run's box, its text and its flags and
NOT its colour (`src/wm/surface.mjs`), so there is no display-list reading of what colour a name was
drawn in — the canvas is the only witness.

AND THE CLAUSE READS BOTH SIDES OFF THE ARTIFACT, at each label's own position, which is what makes
it a contrast measurement and not an assertion over a constant. TWO PHOTOGRAPHS OF ONE LOAD: the
product, and the same page with the desktop frame hidden — `bench/m26-desktop/probe.py`'s own
`HIDE_DESKTOP_FRAME`, which is there for this exact reason. A pixel the label did not touch is
identical in both, so the ink is found BY DIFFERENCE and the backdrop is the second photograph at
the same pixel. A wallpaper that changes moves the floor with it.

TWO CHEAPER READINGS WERE TRIED FIRST AND BOTH MEASURE NOTHING. A RELATIVE reading of the canvas
band: `getImageData` returns UN-premultiplied RGBA, so an antialiased white glyph is `255,255,255`
at every alpha from 8 to 255 — the band's luminance minimum, median and maximum are one number, and
"the ink departs upward from its own skirt" is 0 for a correct drawing and for the defect alike.
And the wallpaper's DECLARED stops, parsed out of `.aero-desktop`'s computed `background-image`:
white measures 3.27 against the top-right radial's composite and 2.45 against its raw stop, so a
clause over every stop is RED over a correct desktop — that layer fades to transparent 74.4% of the
width from its centre at 78%, which is to say it never reaches the icon column the labels are in.
The backdrop of a clause is the backdrop the subject sits on.

The NOTCH is a rect, and so is read off the renderer's own record. `rects` carries `rgba`
(`bench/text-select/editor.py`'s precedent), and the defect is a colour on a surface of nearly the
same brightness in the dark scheme — exactly the case a pixel sample is worst at.

  python3 bench/theme/legibility.py
  python3 bench/theme/legibility.py --controls
  python3 bench/theme/legibility.py --control label-ink-from-the-body
  python3 bench/theme/legibility.py --control notch-in-the-paper

THE TWO CONTROLS MOVE DISJOINT SUBSETS, and `notch-in-the-paper` moving exactly ONE clause is the
precision that matters: `anUnselectedRowStillNotchesInThePaper` must HOLD in that world, because an
unselected row's background IS the paper and a fix that painted every notch in the band's colour
would be the same defect pointing the other way.
"""
from __future__ import annotations

import base64
import pathlib
import statistics
import sys
import time

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "bench" / "m26-desktop"))
sys.path.insert(0, str(REPO / "scripts"))

import probe as M26  # noqa: E402
import cdp  # noqa: E402
import png  # noqa: E402

#: THE LIGHT SCHEME'S OWN VALUES, SPELLED AND NOT IMPORTED — `bench/text-select/editor.py`'s rule: a
#: probe asserting against a constant it imported from its subject asserts nothing. If `PALETTE`
#: changes these, this probe fails and is meant to.
PAPER = 0xFBFDFFFF
SELECT_FILL = 0x3F8F55FF
SELECT_FILL_DIR = 0xB4781AFF

#: A FOLDER FULL OF FILES AND NO DIRECTORIES, so row 0 is certainly a non-directory and therefore
#: certainly NOTCHED: `glyph` draws a tab for a directory and a dog-ear for a file, and a clause
#: aimed at a notch in a listing of folders would be green over any defect at all. `/usr/bin` is the
#: program directory and every row in it is a file.
LISTING = "/usr/bin"

#: THE SQUARE A NOTCH IS, as a SURFACE-px ceiling. `glyph` cuts `3 * k` by `3 * k` CSS px where
#: `k = cell / GLYPH_W`, so in the Details view (`cell === GLYPH_W`) it is 3 CSS px square — 6
#: surface px at the dpr this probe drives. The ceiling is generous and the test that carries the
#: weight is `w === h`: nothing else this listing draws is a small square.
NOTCH_MAX_PX = 12

#: THE FLOOR A LABEL OWES, AND IT IS WCAG 2.2 SC 1.4.3's AND NOT THIS PROBE'S
#: <https://www.w3.org/TR/WCAG22/#contrast-minimum>. A desktop name is body-sized text, so 4.5 and
#: not the 3.0 a large-scale run would get.
LABEL_FLOOR = 4.5

#: HOW FAR THE TWO PHOTOGRAPHS MUST DIFFER FOR A BAND TO CONTAIN AN INK AT ALL, in `png.luma`'s
#: 0..255. A HARNESS GATE AND NOT A CLAUSE: below it the label was not drawn, or was drawn somewhere
#: this script is not looking, and the contrast figure would be of the wallpaper against itself —
#: which is 1.00 and would read as the defect rather than as a probe that measured nothing. The
#: smallest true difference available is the defect's own: near-black ink on the wallpaper's darkest
#: stop, 30 against 37 in luma, so the gate sits under that.
INK_DELTA_MIN = 4

CONTROLS = {
    "label-ink-from-the-body": {
        "what": "a desktop label takes the window body's `INK` again, which is what the light "
                "default shipped: near-black names over a blue wallpaper no scheme changes",
        "file": "src/bin/files.mjs",
        "find": "      : (desktop ? DESKTOP_INK : (cutOut ? INK_DIM : INK));\n",
        "with": "      : (false ? DESKTOP_INK : (cutOut ? INK_DIM : INK));\n",
        "moves": ["theDesktopLabelClearsItsFloorOverTheWallpaper"],
    },
    "notch-in-the-paper": {
        "what": "the dog-ear is cut in the SURFACE's clear colour again rather than in what is "
                "behind the row — a white square on a selected row's green band",
        "file": "src/bin/files.mjs",
        "find": "    fill(ops, x + cell - 6 * k, y + 1 * k, 3 * k, 3 * k, behind);\n",
        "with": "    fill(ops, x + cell - 6 * k, y + 1 * k, 3 * k, 3 * k, surfacePaper());\n",
        "moves": ["theSelectedRowsNotchTakesTheBand"],
    },
}

#: ONE DESKTOP CELL'S LABEL BAND, AS A VIEWPORT RECTANGLE.
#:
#: THE BAND IS DERIVED FROM THE DRAWING. `cellItem` puts a `view.icon` square at the TOP of the cell
#: and the label under it, and `DESKTOP_VIEW` is a 48 px icon in a cell `icon + 2 * LABEL_H` tall —
#: so the icon ends 48 px down and everything below that is label or gutter. The rest of the
#: rectangle is `deskAimAt`'s, which is the published aim every driver here asks
#: (`bench/m26-desktop/probe.py`) rather than a grid this script differenced.
#:
#: VIEWPORT AND NOT CANVAS COORDINATES, because the backdrop is not on the canvas. A desktop's
#: surface is cleared to `DESKTOP_PAPER` — transparent — and the wallpaper is `.aero-desktop`'s own
#: CSS gradient BEHIND it, so `getImageData` sees the ink and nothing under it. The composite a
#: reader reads exists only in the compositor, which is what the two screenshots below are for.
LABEL_BOX = r"""((name) => {
  const I = globalThis.INDEX
  const shell = I && I.shell
  if (!shell || !shell.desktopEntry) return { error: 'no shell' }
  const entry = shell.desktopEntry()
  if (!entry || !entry.surface) return { error: 'no surfaced desktop' }
  const aim = I.deskAimAt(name)
  if (!aim || aim.error) return { error: (aim && aim.error) || 'no aim' }
  const r = aim.rect
  const top = r.top + 48
  const h = (r.top + r.h) - top
  if (h < 6 || r.w < 6) return { error: `the label band is ${r.w}x${h} CSS px` }
  // AND NOTHING MAY BE OVER IT. `www/shell.mjs` stages windows on this desktop and a label under
  // one would be photographed as somebody else's chrome — the same test `BARE` makes, through
  // `elementFromPoint`, because a rectangle that is merely inside the desktop is not visible.
  const cx = Math.round(r.left + r.w / 2)
  const cy = Math.round(top + h / 2)
  const hit = document.elementFromPoint(cx, cy)
  const onDesk = !!hit && !!hit.closest && !!hit.closest('.window.is-desktop')
  return { cell: aim.cell, box: { x: r.left, y: top, w: r.w, h }, onDesk, at: { x: cx, y: cy } }
})"""

#: THE PLAIN `files` WINDOW — the one that is NOT the desktop. Both are `files` processes, so the
#: desktop's own frame is excluded BY IDENTITY through `shell.desktopEntry()` and never by matching
#: `--desktop` in a string: a process's argv is not what `entry.prog` holds.
FILES = r"""(() => {
  const host = globalThis.INDEX && globalThis.INDEX.host
  const shell = globalThis.INDEX && globalThis.INDEX.shell
  if (!host) return { error: 'no host on the page' }
  const desk = shell && shell.desktopEntry ? shell.desktopEntry() : null
  let found = null
  for (const [id, entry] of host.frames) {
    if (desk && entry === desk) continue
    if (!String(entry.prog || '').includes('files')) continue
    found = { id, entry }
  }
  if (!found) return { error: 'no files window besides the desktop' }
  if (!found.entry.surface) return { error: 'the files window is not surfaced' }
  const rep = found.entry.surface.report()
  const box = found.entry.win.bodyEl.getBoundingClientRect()
  return {
    id: found.id,
    box: { x: box.left, y: box.top, w: box.width, h: box.height },
    scale: box.width > 0 ? rep.w / box.width : 0,
    rects: rep.rects.map((q) => ({ fill: q.fill, x: q.x, y: q.y, w: q.w, h: q.h, rgba: q.rgba })),
    runs: rep.runs.map((q) => q.text).slice(0, 6),
  }
})()"""


def squares(state, lo, hi):
    """Every FILLED square rect whose side is within the notch's ceiling, with its y range."""
    out = []
    for q in state.get("rects", []):
        if not q["fill"] or q["w"] != q["h"] or q["w"] <= 0 or q["w"] > NOTCH_MAX_PX:
            continue
        if q["y"] < lo or q["y"] > hi:
            continue
        out.append(q)
    return out


def band_of(state):
    """THE SELECTED ROW'S BAND: the widest filled rect drawn in one of the two selection colours.

    WIDEST AND NOT FIRST, because a selection of several rows draws one band each and any of them
    carries the colour; and the width test is what separates a band from a glyph, since a row's
    icon is never half the client wide.
    """
    cands = [q for q in state.get("rects", [])
             if q["fill"] and q["rgba"] in (SELECT_FILL, SELECT_FILL_DIR)]
    if not cands:
        return None
    return max(cands, key=lambda q: q["w"])


def contrast(a, b):
    """WCAG 2.2's contrast ratio between two sRGB triples.

    AND NOT `scripts/png.local_range`'s, which is the instrument every other glyph clause here uses.
    That one linearizes an already-weighted luma and says so: it is exact for grey and approximate
    for saturated colour, and it answers the RANGE inside one box because a caption over blurred
    glass has no single background. Both halves are wrong for this subject — the backdrop is a
    saturated blue and it IS known, pixel for pixel, from the second screenshot.
    """
    def chan(v):
        c = v / 255.0
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    def rel(p):
        return 0.2126 * chan(p[0]) + 0.7152 * chan(p[1]) + 0.0722 * chan(p[2])

    hi, lo = max(rel(a), rel(b)), min(rel(a), rel(b))
    return (hi + 0.05) / (lo + 0.05)


def ink_and_backdrop(shot, bare, box, dpr):
    """THE LABEL'S INK AND WHAT IS UNDER IT, from one rectangle of two screenshots of one load.

    THE INK IS FOUND BY DIFFERENCE AND NEVER BY COLOUR. `shot` is the product and `bare` is the same
    page with the desktop frame hidden, so a pixel the label did not touch is identical in both and
    a glyph's core is where they differ most. A probe that looked for "the lightest pixel" would be
    assuming the answer, and would report the defect's near-black ink as absent rather than as
    illegible.

    THE CORE AND NOT THE EDGE. Every pixel within a fifth of the largest difference is taken as ink,
    and the median of those is the reading — an antialiased skirt carries the ink's colour blended
    towards the backdrop, so a single extreme pixel is the ink and a mean over the band is neither.
    """
    x0, y0 = int(box["x"] * dpr), int(box["y"] * dpr)
    x1, y1 = int((box["x"] + box["w"]) * dpr), int((box["y"] + box["h"]) * dpr)
    x1 = min(x1, shot.width, bare.width)
    y1 = min(y1, shot.height, bare.height)
    found = []
    for y in range(max(0, y0), max(0, y1)):
        for x in range(max(0, x0), max(0, x1)):
            a = shot.rgb(x, y)
            b = bare.rgb(x, y)
            found.append((abs(png.luma(a) - png.luma(b)), a, b))
    if not found:
        return None
    top = max(d for d, _, _ in found)
    core = [(a, b) for d, a, b in found if d >= top * 0.8]
    if not core:
        return None
    ink = tuple(int(statistics.median([p[0][i] for p in core])) for i in range(3))
    back = tuple(int(statistics.median([p[1][i] for p in core])) for i in range(3))
    return {"ink": ink, "backdrop": back, "delta": round(top, 1), "corePixels": len(core),
            "ratio": round(contrast(ink, back), 2)}


def served(control):
    if not control:
        return M26.served_tree(())
    c = CONTROLS[control]
    text = (REPO / c["file"]).read_text()
    if text.count(c["find"]) != 1:
        raise SystemExit(
            f"STALE AS A RIG: {c['file']} does not contain exactly one\n  {c['find']!r}\n"
            f"so --control {control} cannot be served. Fix the anchor rather than dropping the "
            "clause.")
    return {f"/{c['file']}": text.replace(c["find"], c["with"], 1).encode()}


def main() -> int:
    if "--controls" in sys.argv:
        for name, c in CONTROLS.items():
            print(f"{name}\n  {c['what']}\n  moves: {', '.join(c['moves'])}\n")
        return 0
    control = None
    if "--control" in sys.argv:
        control = sys.argv[sys.argv.index("--control") + 1]
        if control not in CONTROLS:
            print("no such control:", control)
            return 2
    print("control:", control or "(none)")
    httpd, port = M26.serve_repo(served(control))
    try:
        with cdp.Browser(extra_args=("--headless=new",)) as browser:
            page = browser.page()
            page.emulate_device(width=M26.VIEW_W, height=M26.VIEW_H, scale_factor=2, mobile=False)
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
            if phase != "live":
                print(f"FATAL the bare URL never reached 'live' (phase={phase!r})")
                return 4
            M26.settle(page, 1200)

            # ---- 1. THE DESKTOP'S LABELS, BEFORE ANY WINDOW IS OPENED OVER THEM ---------------
            boxes = {}
            for name in M26.ICON_NAMES:
                got = page.evaluate(f"({LABEL_BOX})({name!r})")
                if not got or got.get("error"):
                    print(f"FATAL the label band for {name!r}:", got)
                    return 4
                if not got.get("onDesk"):
                    print(f"FATAL {name!r}'s label band is covered at {got.get('at')}: "
                          "something is over the icon column, so the photograph would be of that.")
                    return 4
                boxes[name] = got["box"]

            shot_b64 = page.call("Page.captureScreenshot", format="png").get("data")
            hidden = page.evaluate(M26.HIDE_DESKTOP_FRAME.replace("$ON", "true"))
            if hidden is not True:
                print("FATAL the desktop frame could not be hidden:", hidden)
                return 4
            M26.settle(page, 300)
            bare_b64 = page.call("Page.captureScreenshot", format="png").get("data")
            page.evaluate(M26.HIDE_DESKTOP_FRAME.replace("$ON", "false"))
            M26.settle(page, 300)
            if not shot_b64 or not bare_b64:
                print("FATAL Page.captureScreenshot returned no data")
                return 4
            shot = png.Image.decode(base64.b64decode(shot_b64))
            bare = png.Image.decode(base64.b64decode(bare_b64))
            dpr = shot.width / M26.VIEW_W
            labels = {}
            for name, box in boxes.items():
                got = ink_and_backdrop(shot, bare, box, dpr)
                if got is None or got["delta"] < INK_DELTA_MIN:
                    print(f"FATAL {name!r}'s label is not on the canvas: the two photographs "
                          f"differ by at most {got and got['delta']} luma over its band, under the "
                          f"{INK_DELTA_MIN} this reads an ink by — so there is no ink to measure "
                          "and a contrast figure would be of the wallpaper against itself.")
                    return 4
                labels[name] = got
                print(f"  {name:12s} ink {got['ink']} on {got['backdrop']}  "
                      f"contrast {got['ratio']:5.2f}  (delta {got['delta']}, "
                      f"{got['corePixels']} core px)")
            clears = all(v["ratio"] >= LABEL_FLOOR for v in labels.values())
            print(f"  every label clears {LABEL_FLOOR} : {clears}")

            # ---- 2. A ROW'S NOTCH, UNSELECTED AND THEN SELECTED -------------------------------
            r = M26.focus_prompt(page)
            if r.get("error"):
                print("FATAL could not reach the prompt:", r)
                return 4
            M26.typed(page, f"files {LISTING}")
            time.sleep(2.0)
            before = page.evaluate(FILES)
            if before.get("error"):
                print("FATAL", before["error"])
                return 4
            print("  the listing drew           :", before["runs"][:4])
            lo, hi = 0, 10 ** 9
            bare_notches = [q for q in squares(before, lo, hi) if q["rgba"] == PAPER]
            unselected_notch = len(bare_notches) > 0
            print("  an unselected row notches in the paper :", unselected_notch,
                  f"({len(bare_notches)} square paper fills)")

            # A REAL PRESS ON ROW 0, aimed through the program's own `FILES_METRICS.rowMid` — the
            # arithmetic a driver outside the process is told to ask for rather than restate.
            box = before["box"]
            mid = page.evaluate(
                "import('/src/bin/files.mjs').then((m) => m.FILES_METRICS.rowMid(0, 0))",
                await_promise=True)
            x = box["x"] + min(160, box["w"] / 2)
            y = box["y"] + float(mid)
            for kind in ("mousePressed", "mouseReleased"):
                page.call("Input.dispatchMouseEvent", type=kind, x=x, y=y, button="left",
                          buttons=1, clickCount=1)
                time.sleep(0.1)
            time.sleep(0.8)
            after = page.evaluate(FILES)
            band = band_of(after)
            if band is None:
                print("FATAL the press selected nothing: no selection band was drawn at "
                      f"({x:.0f}, {y:.0f}).")
                return 4
            print(f"  the press selected a row   : band rgba {band['rgba']:#010x}, "
                  f"{band['w']}x{band['h']} at y {band['y']}")
            inside_lo, inside_hi = band["y"], band["y"] + band["h"]
            inside = [q for q in after.get("rects", [])
                      if inside_lo <= q["y"] < inside_hi and q["y"] + q["h"] <= inside_hi]
            paper_inside = [q for q in inside if q["rgba"] == PAPER]
            notch_inside = [q for q in squares(after, inside_lo, inside_hi - 1)
                            if q["rgba"] == band["rgba"]]
            selected_notch = len(notch_inside) > 0 and len(paper_inside) == 0
            print("  the selected row's notch takes the band:", selected_notch,
                  f"({len(notch_inside)} band-coloured squares, {len(paper_inside)} paper fills "
                  "inside the band)")

            readings = {
                "theDesktopLabelClearsItsFloorOverTheWallpaper": clears,
                "anUnselectedRowStillNotchesInThePaper": unselected_notch,
                "theSelectedRowsNotchTakesTheBand": selected_notch,
            }
            print()
            if control:
                c = CONTROLS[control]
                moved = sorted(n for n, v in readings.items() if not v)
                print("moved:", moved)
                print("declared:", sorted(c["moves"]))
                good = moved == sorted(c["moves"])
                print("VERDICT:", "the proof SUCCEEDED" if good else "the control proved nothing")
                return 0 if good else 4
            bad = [n for n, v in readings.items() if not v]
            print("VERDICT:", "ok" if not bad else f"BAD: {bad}")
            return 0 if not bad else 1
    finally:
        httpd.shutdown()


if __name__ == "__main__":
    raise SystemExit(main())
