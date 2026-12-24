#!/usr/bin/env python3
"""DOES THE WINDOW FLASH WHEN A READER PRESSES A KEY THAT CANNOT MOVE THE PAGE?

    python3 bench/pdf/blink.py
    python3 bench/pdf/blink.py --controls
    python3 bench/pdf/blink.py --control the-tree-as-it-shipped

SERIALISE IT LIKE A FULL SWEEP, not like an `--only` run. It launches its own Chrome and holds the
machine for a minute or two, which is `bench/m35-touch/probe.py`'s class: four of its Chromes
beside a `scripts/check.py` sweep took the CDP channel down and the suite reported 32 BROKEN from
ONE worktree (`docs/PRACTICES.md` P14).

THE DEFECT, as a reader met it: open the Resume on the desktop, press Down, and the window blinks
and nothing happens. `bench/pdf/viewer.mjs` scores the mechanism -- that no key redraws an
unchanged picture and that no `DL_CLEAR` is emitted while a page is on screen. What it cannot score
is the thing the word "blink" names, because a blink is FRAMES and node has none.

THE MECHANISM, so the reading below can be checked against it. A repaint is not one frame. The
program's clear went out in its own `win_draw`, the page's six strips in six more and the status
band in a seventh; `WinMgr.draw` is a `K.post` and `WinHost.#draw` handles each as its own task, so
between the clear landing and the first strip landing the browser is free to present a canvas that
has been wiped to paper. Every arrow press was therefore a flash, and on a ONE-PAGE document at
fit -- which `src/skel/Desktop/Resume.pdf` is, 612x792 points in a 560x700 window -- the flash was
the only thing that happened.

WHY THE SAMPLER RUNS INSIDE THE PAGE. A per-sample `page.evaluate` is a 15-18 ms CDP round trip on
this machine, so a Python polling loop takes about one sample per frame and cannot resolve a
one-frame artefact: three harnesses in `bench/surface-pin/probe.py`'s history printed 0.0% and
could not have printed otherwise (453). The recorder here is a `requestAnimationFrame` loop that
appends to an array and is read out once at the end.

WHAT IS SAMPLED, AND WHY TWO READINGS. Per frame it records
  * `batches` -- `Surface.replay`'s own count, so "the program drew" is the renderer's record and
    not an inference from pixels; and
  * `ink` -- the pixels on eight rows across the PAGE AREA that are not that row's modal colour.
A key that cannot move the page owes an IDENTICAL picture, so the assertion is that the ink does
not move across the recording -- `lo == hi` -- rather than that it never reaches zero. `score`
carries the two measurements that rule the zero test out. The two readings are kept apart because
they fail differently: a rig that reached no program draws nothing and has no ink either, which is
why the positive control below is not optional.

THE POSITIVE CONTROL IS A KEY THAT MUST REDRAW. `+` zooms, so it moves the picture in every world,
and it is asserted to draw batches AND to move the ink. Without it "the page held still" is equally
consistent with a rig that never started the viewer, or with a sampler that cannot see a change at
all -- the fourth species of inert lever in `CLAUDE.md`, a measurement over a world the rig never
built.
"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import sys
import threading
import time

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parent.parent
sys.path.insert(0, str(REPO / "scripts"))

import serve  # noqa: E402
from cdp import Browser  # noqa: E402

VIEWER = REPO / "src" / "bin" / "pdfview.mjs"

#: The document a reader reported against: one page, so a Down at fit has nowhere to go. Opened
#: from the session's own Desktop, which is where `src/skel/Desktop/Resume.pdf` is seeded to.
DOC = "~/Desktop/Resume.pdf"

DPR = 2.0
#: How many presses of the key under test. Enough that a one-in-three flash cannot read as zero.
PRESSES = 8

#: Each control: the needles it patches in the SERVED `src/bin/pdfview.mjs`, and what it is for.
#: `serve.py` reads from disk per request and sends `Cache-Control: no-store`, so patching the file
#: and reloading the page is enough -- no build step stands between the two.
CONTROLS = {
    "the-tree-as-it-shipped": {
        "why": "THE WORLD THE READER MET, and it takes three needles rather than one because the "
               "blink is two mechanisms and neither is visible without the other. Removing the "
               "repaint guard alone redraws the SAME picture, so nothing on screen changes and "
               "the reading is 56 wasted batches with the ink constant at 2026 -- measured. "
               "Putting the `DL_CLEAR` back alone is unreachable, because with the guard in place "
               "a key that cannot move the page draws nothing at all, so the clear never fires. "
               "Only together do they produce a frame in which the reader sees no page.",
        "needles": [
            ("    if (viewKey() === was) return false;", "    if (false) return false;"),
            ('    if (dy > 0 && atBottom) return turn(1, "top");\n'
             '    if (dy < 0 && atTop) return turn(-1, "bottom");', ""),
            ("    let placed = null;\n    const fit = fitNow();",
             "    let placed = null;\n    const fit = fitNow();\n"
             "    b.push([{ op: DL_CLEAR, a0: pal.PAPER }]);"),
        ],
        "expect": "batches on a key that cannot move the page, AND the ink dipping while they land",
    },
}


class Unreachable(Exception):
    """The rig could not build the world it scores. Never reported as a clause outcome: a clause
    that could not be scored is not one that passed, and not one that failed either."""


TERM_AT = """(() => {
  const t = document.querySelector('.terminal')
  if (!t) return null
  const r = t.getBoundingClientRect()
  return { x: Math.round(r.left + 30), y: Math.round(r.top + 20) }
})()"""

#: The viewer's own window, found by the program behind it rather than by its title: `INDEX.host`
#: carries `prog` per frame, which is what `bench/surface-pin/probe.py` keys on too.
CANVAS_AT = """(() => {
  const host = globalThis.INDEX && globalThis.INDEX.host
  if (!host) return null
  for (const [, e] of host.frames) {
    if (!String(e.prog || '').includes('pdfview')) continue
    const c = e.win && e.win.el && e.win.el.querySelector('canvas')
    if (!c) return {found: true, canvas: false}
    const r = c.getBoundingClientRect()
    return {found: true, canvas: true, w: c.width, h: c.height,
            x: Math.round(r.left), y: Math.round(r.top),
            batches: e.surface ? e.surface.batches : -1}
  }
  return null
})()"""

#: ARMED ONCE AND READ OUT ONCE. `band` is the status strip's height in device px, passed in so the
#: page area this samples is the program's own and not a fraction guessed here.
RECORDER = """((band) => {
  const host = globalThis.INDEX && globalThis.INDEX.host
  if (!host) return 'no host'
  globalThis.__blink = []
  const find = () => {
    for (const [, e] of host.frames) {
      if (String(e.prog || '').includes('pdfview')) return e
    }
    return null
  }
  const tick = () => {
    const e = find()
    /* RE-FOUND EVERY FRAME: `WinHost.#surface` replaces the element on a resize, so a cached
       reference reports a detached node. */
    const c = e && e.win && e.win.el && e.win.el.querySelector('canvas')
    if (c && c.width > 0) {
      const g = c.getContext('2d')
      const above = Math.max(1, c.height - band)
      let ink = 0
      /* EIGHT ROWS AND NOT THE WHOLE AREA. A full `getImageData` of a 1076x1312 page is 5.6 MB a
         frame and would itself cost the frames this is trying to count. Eight rows spread down the
         page is 8 small reads, and a page of text crosses all of them. */
      for (let i = 1; i <= 8; i += 1) {
        const y = Math.floor((above * i) / 9)
        const d = g.getImageData(0, y, c.width, 1).data
        const tally = new Map()
        for (let p = 0; p < d.length; p += 4) {
          const k = (d[p] << 16) | (d[p + 1] << 8) | d[p + 2]
          tally.set(k, (tally.get(k) || 0) + 1)
        }
        let most = -1
        let paper = 0
        for (const [k, n] of tally) if (n > most) { most = n; paper = k }
        for (const [k, n] of tally) if (k !== paper) ink += n
      }
      globalThis.__blink.push([e.surface ? e.surface.batches : -1, ink])
    }
    globalThis.__blinkRaf = requestAnimationFrame(tick)
  }
  globalThis.__blinkRaf = requestAnimationFrame(tick)
  return 'armed'
})"""


def boot(page, url, limit=120.0):
    page.emulate_device(width=1280, height=820, scale_factor=DPR, mobile=False)
    page.navigate(url)
    end = time.time() + limit
    while time.time() < end:
        if page.evaluate("(globalThis.INDEX || {}).state === 'done' || null"):
            return
        time.sleep(0.5)
    raise Unreachable("%s never finished staging within %.0fs" % (url, limit))


def open_viewer(page):
    at = None
    end = time.time() + 60
    while time.time() < end:
        at = page.evaluate(TERM_AT)
        if at:
            break
        time.sleep(0.4)
    if not at:
        raise Unreachable("no terminal on the page")
    page.call("Input.dispatchMouseEvent", type="mousePressed", x=at["x"], y=at["y"],
              button="left", clickCount=1, buttons=1)
    page.call("Input.dispatchMouseEvent", type="mouseReleased", x=at["x"], y=at["y"],
              button="left", clickCount=1, buttons=0)
    time.sleep(0.3)
    page.type_keys("pdfview -f %s &\n" % DOC)
    end = time.time() + 60
    while time.time() < end:
        got = page.evaluate(CANVAS_AT)
        if got and got.get("canvas") and got.get("batches", 0) > 0:
            # The window exists AND has been drawn into. A canvas with zero batches is a surface
            # the program has not reached yet, and arming the recorder there records a blank
            # canvas as though it were a flash.
            time.sleep(0.6)
            return got
        time.sleep(0.4)
    raise Unreachable("the viewer never drew: %s" % json.dumps(page.evaluate(CANVAS_AT)))


def samples_during(page, press, times, band):
    """Arm, make the `press` gesture `times` times, and return the recorded frames.

    `press` is a callable and not a key name because the two keys under test are delivered by
    different CDP verbs: `scripts/cdp.py`'s `press` is a table of named keys and has no row for
    `+`, which reaches a program as a BYTE (`type_keys`) rather than as a keysym.
    """
    if page.evaluate(RECORDER + "(%d)" % band) != "armed":
        raise Unreachable("the frame recorder refused to arm")
    time.sleep(0.5)
    for _ in range(times):
        press()
        # Spaced, because a press is answered in one task: eight in a row is one repaint's worth of
        # frames and would hide exactly the artefact this counts.
        time.sleep(0.22)
    time.sleep(0.5)
    got = page.evaluate("JSON.stringify(globalThis.__blink || [])")
    page.evaluate("cancelAnimationFrame(globalThis.__blinkRaf), 1")
    return json.loads(got)


def score(label, frames):
    """Frames, the batches drawn across them, and the ink's range over them.

    THE READING FOR A KEY THAT CANNOT MOVE THE PAGE IS THAT THE INK NEVER MOVES, and not that it
    never reaches zero. Two reasons, both measured. A fully cleared frame is rare -- the clear and
    the first strips often land in one browser frame, so what a sampler catches is a PARTLY drawn
    page: 352 of 2222 on one run, five sixths of the page missing and `ink == 0` scoring it clean.
    And a threshold against a settled maximum cannot be used either, because a ZOOM legitimately
    changes the ink: the clean tree's zoom phase ranges 1427..3013, which any fraction-of-maximum
    test reads as torn. A key that moves nothing owes an IDENTICAL picture, so `lo == hi` is the
    whole assertion and it needs no constant.
    """
    if not frames:
        raise Unreachable("%s recorded no frames" % label)
    inks = [f[1] for f in frames]
    drew = frames[-1][0] - frames[0][0]
    lo, hi = min(inks), max(inks)
    print("%-28s %4d frames  %4d batches  ink %5d..%-5d  %s"
          % (label, len(frames), drew, lo, hi, "steady" if lo == hi else "MOVED"))
    return {"frames": len(frames), "batches": drew, "lo": lo, "hi": hi, "steady": lo == hi}


def phase(page, url, band):
    boot(page, url)
    open_viewer(page)
    # THE FIRST DOWN IS A REAL CHANGE AND IS SPENT BEFORE THE RECORDING STARTS. It is what puts
    # `page 1 is the last page` on the status band, which a reader must see -- a refusal they
    # cannot is the live-looking-button defect, so that press owes exactly one repaint. The subject
    # here is the REPEATED press: the second and every one after it must cost nothing at all.
    page.press("ArrowDown")
    time.sleep(0.4)
    quiet = samples_during(page, lambda: page.press("ArrowDown"), PRESSES, band)
    live = samples_during(page, lambda: page.type_keys("+"), 3, band)
    return {"quiet": score("Down, repeated", quiet),
            "zoom": score("+ (must move)", live)}


def patch(control):
    before = VIEWER.read_text()
    after = before
    for needle, instead in CONTROLS[control]["needles"]:
        hits = after.count(needle)
        if hits != 1:
            raise Unreachable("%s: a needle appears %d times in src/bin/pdfview.mjs, not once; "
                              "the control would patch nothing and score the unmodified tree as "
                              "the broken one" % (control, hits))
        after = after.replace(needle, instead)
    VIEWER.write_text(after)
    return before


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--controls", action="store_true")
    ap.add_argument("--control", default="")
    args = ap.parse_args(argv)

    if args.controls:
        for name, c in CONTROLS.items():
            print("%s\n  %s\n  expect: %s" % (name, c["why"], c["expect"]))
        return 0
    if args.control and args.control not in CONTROLS:
        print("no such control: %s" % args.control)
        return 4

    os.chdir(REPO)
    httpd = serve.Server(("127.0.0.1", 0), serve.Handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    # `/www/` AND NOT A PROOF PAGE: it publishes `globalThis.INDEX` with a `host` and a terminal,
    # which is the shape `bench/surface-pin/probe.py` and `bench/theme/switch.py` both read. A
    # proof page publishes its own `M14`-shaped report instead and this rig would find no host.
    url = "http://127.0.0.1:%d/www/" % httpd.server_address[1]
    print("url      %s" % url)
    # The band's height in DEVICE px, from the program's own constant rather than from a figure
    # typed here: a cut guessed at 0.85 of the canvas put 78 rows of page inside the band once
    # already (`bench/pdf/firefox-pdf.py`).
    band_css = int(VIEWER.read_text().split("const BAND_H_CSS = ")[1].split(";")[0])
    band = int(round(band_css * DPR))
    print("band     %d CSS px, %d device px" % (band_css, band))

    restore = None
    bad: list[str] = []
    try:
        if args.control:
            restore = patch(args.control)
            print("control  %s" % args.control)
        with Browser(headless=not args.headed) as br:
            got = phase(br.page(), url, band)

        # THE POSITIVE CONTROL, AND IT RUNS IN EVERY WORLD. Without it a steady page below is
        # equally consistent with a rig that never started the viewer.
        if got["zoom"]["batches"] <= 0:
            bad.append("the zoom key drew nothing, so this run measured no viewer at all")
        if got["zoom"]["hi"] <= 0:
            bad.append("no ink was ever found on the page area; the sampler is not reading a page")
        if got["zoom"]["steady"]:
            bad.append("the zoom did not change the picture, so the sampler cannot see a change "
                       "at all and a steady page proves nothing")

        if args.control:
            if got["quiet"]["batches"] <= 0:
                bad.append("the shipped world drew nothing on a REPEATED key that cannot move the "
                           "page, so the control reached nothing")
            if got["quiet"]["steady"]:
                bad.append("the shipped world redrew the page %d time(s) and the reader saw no "
                           "change, so the clear needle reached nothing"
                           % got["quiet"]["batches"])
        else:
            if got["quiet"]["batches"] != 0:
                bad.append("a REPEATED key that cannot move the page drew %d batch(es)"
                           % got["quiet"]["batches"])
            if not got["quiet"]["steady"]:
                bad.append("a key that cannot move the page moved the picture: ink %d..%d"
                           % (got["quiet"]["lo"], got["quiet"]["hi"]))
    finally:
        if restore is not None:
            VIEWER.write_text(restore)
        httpd.shutdown()

    for line in bad:
        print("  BAD  %s" % line)
    print("blink: %d problem(s)" % len(bad))
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
