#!/usr/bin/env python3
"""DOES A WINDOW'S TEXT HOLD STILL WHILE THE WINDOW IS BEING RESIZED?

THE DEFECT, as a reader meets it: drag the Control Panel's corner grip and every glyph on it
pulses. Reported from a screen recording, so the first job was to find what moves, and three
successive instruments reported that nothing did.

THE MECHANISM. `src/wm/surface.mjs` styles the surface canvas `width: 100%; height: 100%`, which
is a LIVE BINDING to `.window-body`. During a resize drag the body's box changes the instant the
drag handler writes the frame's size, while the backing store only changes when the kernel grants
a new surface and the process repaints — one frame later. The browser spends that frame RESAMPLING
the old pixels into the new box, so for a surface that is meant to be 1:1 the whole picture is
scaled by (box / store) and every baseline on it moves. Measured at dpr 2 on a 5 CSS px per frame
drag: 40 of 136 animation frames scaled, worst 2.10%, in ALTERNATING SINGLE FRAMES — a ~30 Hz
pulse, which is what "undulate" was. (453)

THE RULE. A surface granted EQUAL to its client box intends 1:1 and has its CSS box pinned to its
backing store; a surface granted SMALLER intends scaling and keeps the fill. Nothing is declared:
the host passes a width and a height and has no field for intent, so `src/wm/surface.mjs` measures
the grant against the box after the append and decides. `src/bin/doom.mjs` asks for 320x200 inside
a 960x600 window and `src/bin/imgview.mjs` for a fixed first surface — the stretch IS their
picture, and a rule that pinned them would draw them small in a corner.

WHY THE OBVIOUS READING IS TAUTOLOGICAL, and why this file is longer than one clause. "The store
equals the box times the dpr" samples the canvas's own box against the canvas's own store, and the
fix sets the first from the second — so after the fix it cannot report anything but zero, whether
or not the fix is right. What is NOT tautological, and is what this probe asserts:

  * the settled canvas still FILLS the body — the fill was a live binding and a pin is a snapshot,
    so the way this change fails is a window whose canvas stops short of its client area for good;
  * a SCALING surface is still stretched, read on doom, whose picture a wrong rule destroys;
  * the rule SEPARATES two surfaces on ONE page — `files` pinned and `doom` not, in one document at
    one dpr. A rule that pinned everything, or nothing, satisfies both clauses above and fails this
    one.

AND AN INSTRUMENT NOTE, because three instruments were wrong before this one. A per-sample
`page.evaluate` is a 15-18 ms CDP round trip on this machine, so a Python polling loop takes ONE
SAMPLE PER FRAME and cannot resolve a one-frame artefact; all three early runs printed 0.0% and
could not have printed anything else. The recorder here runs INSIDE the page on
`requestAnimationFrame`, appends to an array, and is read out once at the end. It re-finds the
canvas every frame on purpose: `WinHost.#surface` REPLACES the element on every resize, so a cached
reference reports a detached node's dimensions and shows a stretch that had already ended.

SERIALISE IT LIKE A FULL SWEEP AND NOT LIKE AN `--only` RUN. It opens two pages in one browser,
and `www/m37.html` mounts a 7 MB WAD, so it holds the machine for minutes however much it looks
like an ordinary bench probe — `bench/m35-touch/probe.py`'s class (`docs/PRACTICES.md` P14). A
`scripts/check.py` sweep run beside it is how a tail of BROKEN at 0.00 s with `[Errno 32] Broken
pipe` is produced from ONE worktree, with no other agent involved and no change to the tree.

Usage:
  python3 bench/surface-pin/probe.py                 # both phases, against serve.py
  python3 bench/surface-pin/probe.py --controls      # what controls exist and what each proves
  python3 bench/surface-pin/probe.py --control no-pin
"""
from __future__ import annotations

import argparse
import json
import pathlib
import sys
import time

sys.path.insert(0, str((pathlib.Path(__file__).resolve().parents[2] / "scripts")))
from cdp import Browser  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parents[2]
SURFACE = ROOT / "src" / "wm" / "surface.mjs"
DPR = 2.0
STEP_PX = 5

#: The needle a control patches, and HOW MANY TIMES IT MUST APPEAR. A control whose needle has
#: drifted patches nothing and scores the unmodified tree as the broken one, which is a green run
#: over a world the rig never built.
NEEDLE = "    this.pinned = !surfaceControls.noFill && box.width > 0 && box.height > 0"
NEEDLE_COUNT = 1

#: Each control: what it patches, and the EXACT clause names it is declared to move. A control
#: satisfied by any failure verifies nothing, so a run asserts the moved set equals the declared
#: set — in both directions.
CONTROLS = {
    "no-pin": {
        "why": "the tree as it shipped: `this.pinned` is forced false, so every 1:1 surface keeps "
               "the live fill and the drag resamples again.",
        "moves": {
            "noFrameOfTheDragWasResampled",
            "theOneToOneSurfaceIsPinned",
            "theRuleSeparatedTwoSurfacesOnOnePage",
        },
        "patch": (NEEDLE, "    this.pinned = false && box.width > 0 && box.height > 0"),
    },
}


def click(page, x, y):
    page.call("Input.dispatchMouseEvent", type="mousePressed", x=x, y=y,
              button="left", clickCount=1, buttons=1)
    page.call("Input.dispatchMouseEvent", type="mouseReleased", x=x, y=y,
              button="left", clickCount=1, buttons=0)


#: One window's three rectangles, by the program behind it. `pinned` is read off the Surface
#: object; the CSS `width` and `flex` are read off the element, because the two are the mechanism
#: and the field is only its record.
BOXES = r"""((want) => {
  const host = globalThis.INDEX && globalThis.INDEX.host
  if (!host) return {error: 'no host on the page'}
  for (const [, e] of host.frames) {
    if (!String(e.prog || '').includes(want)) continue
    if (!e.surface) return {error: want + ' is not surfaced'}
    const el = e.win.el
    const c = el.querySelector('canvas')
    const b = el.querySelector('.window-body')
    if (!c || !b) return {error: want + ' has no canvas or body'}
    const cr = c.getBoundingClientRect(), bb = b.getBoundingClientRect()
    return {
      store: [c.width, c.height],
      canvas: [+cr.width.toFixed(2), +cr.height.toFixed(2)],
      body: [+bb.width.toFixed(2), +bb.height.toFixed(2)],
      pinned: !!e.surface.pinned,
      cssWidth: c.style.width || '(none)',
      flex: c.style.flex || '(none)',
    }
  }
  return {error: 'no ' + want + ' window'}
})"""

#: Doom's page keeps its host in a module local and publishes `M37`, which carries no frames, so
#: this half reads the DOM: a canvas's `width`/`height` attributes ARE its backing store and its
#: client rect is its CSS box. Both numbers the rule is about are there, with no page global.
DOM_WINDOWS = r"""(() => [...document.querySelectorAll('.window')].map((w) => {
  const t = ((w.querySelector('.window-title') || {}).textContent || '').trim()
  const c = w.querySelector('canvas')
  if (!c) return {title: t.slice(0, 32), surfaced: false}
  const r = c.getBoundingClientRect()
  return {title: t.slice(0, 32), store: [c.width, c.height],
          canvas: [+r.width.toFixed(2), +r.height.toFixed(2)],
          cssWidth: c.style.width || '(none)', flex: c.style.flex || '(none)'}
}))()"""

RECORDER = r"""((want) => {
  const host = globalThis.INDEX && globalThis.INDEX.host
  if (!host) return 'no host'
  globalThis.__pin = []
  const tick = () => {
    for (const [, e] of host.frames) {
      if (!String(e.prog || '').includes(want)) continue
      /* RE-FOUND EVERY FRAME: `WinHost.#surface` replaces the element on every resize, so a
         cached node would report a detached rectangle. */
      const c = e.win && e.win.el && e.win.el.querySelector('canvas')
      if (!c) break
      const r = c.getBoundingClientRect()
      if (r.width && r.height) {
        globalThis.__pin.push([c.width, c.height, +r.width.toFixed(2), +r.height.toFixed(2)])
      }
      break
    }
    globalThis.__pinRaf = requestAnimationFrame(tick)
  }
  globalThis.__pinRaf = requestAnimationFrame(tick)
  return 'armed'
})"""


class Unreachable(Exception):
    """The rig could not build the world it scores. Never reported as a clause outcome: a clause
    that could not be scored is not a clause that passed, and not one that failed either."""


def boot(page, url, ready, limit=120.0):
    page.emulate_device(width=1280, height=820, scale_factor=DPR, mobile=False)
    page.navigate(url)
    end = time.time() + limit
    while time.time() < end:
        if page.evaluate(ready):
            return
        time.sleep(0.5)
    raise Unreachable("%s never became ready within %.0fs" % (url, limit))


def open_control_panel(page):
    orb = page.evaluate("""(() => { const o = document.querySelector('[data-start]')
      if (!o) return null
      const b = o.getBoundingClientRect()
      return {x: Math.round(b.left+b.width/2), y: Math.round(b.top+b.height/2)} })()""")
    if not orb:
        raise Unreachable("no start orb")
    click(page, orb["x"], orb["y"])
    time.sleep(0.7)
    row = page.evaluate("""(() => { const h = document.querySelector('.start-places')
      if (!h) return null
      const r = [...h.children].find((e) => e.textContent.trim() === 'Control Panel')
      if (!r) return null
      const b = r.getBoundingClientRect()
      return {x: Math.round(b.left+b.width/2), y: Math.round(b.top+b.height/2)} })()""")
    if not row:
        raise Unreachable("no Control Panel row in the start menu")
    click(page, row["x"], row["y"])
    end = time.time() + 30
    while time.time() < end:
        got = page.evaluate(BOXES + "('control')")
        if got and not got.get("error"):
            return got
        time.sleep(0.4)
    raise Unreachable("the control panel never surfaced: %s"
                      % page.evaluate(BOXES + "('control')"))


def phase_panel(page, add):
    """Drag the panel's corner grip and record every frame of it."""
    boot(page, ORIGIN + "/www/", "(globalThis.INDEX || {}).state === 'done' || null")
    at_rest = open_control_panel(page)
    grip = page.evaluate(r"""(() => {
      const host = globalThis.INDEX.host
      for (const [, e] of host.frames) {
        if (!String(e.prog || '').includes('control')) continue
        const g = e.win.el.querySelector('.window-grip.grip-se')
        if (!g) return null
        const b = g.getBoundingClientRect()
        return {x: Math.round(b.left+b.width/2), y: Math.round(b.top+b.height/2)}
      }
      return null })()""")
    if not grip:
        raise Unreachable("the panel has no south-east resize grip")
    if page.evaluate(RECORDER + "('control')") != "armed":
        raise Unreachable("the frame recorder refused to arm")
    time.sleep(0.4)

    page.call("Input.dispatchMouseEvent", type="mousePressed", x=grip["x"], y=grip["y"],
              button="left", clickCount=1, buttons=1)
    #: 40 SMALL STEPS AND NOT 10 BIG ONES. The resample is proportional to how far the box moved
    #: in one frame, so a coarse drag overstates it and a single big step would not be the gesture
    #: a reader makes.
    for i in range(1, 41):
        page.call("Input.dispatchMouseEvent", type="mouseMoved",
                  x=grip["x"] + i * STEP_PX, y=grip["y"] + i * (STEP_PX - 2),
                  button="left", buttons=1)
        time.sleep(0.02)
    page.call("Input.dispatchMouseEvent", type="mouseReleased",
              x=grip["x"] + 40 * STEP_PX, y=grip["y"] + 40 * (STEP_PX - 2),
              button="left", buttons=0)
    time.sleep(0.6)
    page.evaluate("cancelAnimationFrame(globalThis.__pinRaf), 'off'")
    log = page.evaluate("JSON.stringify(globalThis.__pin)")
    if isinstance(log, str):
        log = json.loads(log)
    settled = page.evaluate(BOXES + "('control')")
    if not log:
        raise Unreachable("the recorder logged nothing — it never reached the canvas")

    stretched = [r for r in log
                 if abs(r[0] / r[2] - DPR) > 1e-9 or abs(r[1] / r[3] - DPR) > 1e-9]
    worst = max((abs(r[0] / r[2] - DPR) / DPR for r in stretched), default=0.0)

    add("theRecorderReachedTheCanvas", len(log) > 40,
        "%d animation frames recorded over the drag" % len(log))
    add("noFrameOfTheDragWasResampled", not stretched,
        "%d of %d frames stretched%s" % (
            len(stretched), len(log),
            (", worst %.2f%%" % (worst * 100)) if stretched else ""))
    add("theSettledCanvasStillFillsTheBody",
        not settled.get("error")
        and abs(settled["canvas"][0] - settled["body"][0]) <= 1
        and abs(settled["canvas"][1] - settled["body"][1]) <= 1,
        "canvas %s against body %s" % (settled.get("canvas"), settled.get("body")))
    add("theOneToOneSurfaceIsPinned",
        at_rest.get("pinned") is True and settled.get("pinned") is True
        and settled.get("cssWidth", "").endswith("px") and settled.get("flex") == "0 0 auto",
        "pinned=%s css width %s flex %s" % (settled.get("pinned"), settled.get("cssWidth"),
                                            settled.get("flex")))


def phase_doom(page, add):
    """Doom's own page: a scaling surface, and the two kinds side by side in one document."""
    boot(page, ORIGIN + "/www/m37.html", "document.querySelector('.window') ? true : null")
    end = time.time() + 180
    doom = files = None
    while time.time() < end:
        for row in page.evaluate(DOM_WINDOWS) or []:
            if not row.get("store"):
                continue
            low = row["title"].lower()
            if "doom" in low:
                doom = row
            elif "files" in low:
                files = row
        if doom and files:
            break
        time.sleep(1.5)
    if not doom:
        raise Unreachable("doom never surfaced on www/m37.html")

    add("aScalingSurfaceIsNotPinned",
        doom["store"] == [320, 200] and doom["canvas"][0] > 600
        and doom["cssWidth"] == "100%" and doom["flex"] == "1 1 auto",
        "doom: store %s in a %s box, css width %s, flex %s"
        % (doom["store"], doom["canvas"], doom["cssWidth"], doom["flex"]))
    #: THE CLAUSE A RULE THAT PINS EVERYTHING OR NOTHING FAILS. Both windows are in ONE document at
    #: ONE dpr, so nothing about the environment can account for the difference.
    add("theRuleSeparatedTwoSurfacesOnOnePage",
        bool(files) and files["cssWidth"].endswith("px") and files["flex"] == "0 0 auto"
        and doom["cssWidth"] == "100%",
        ("files css width %s flex %s, doom %s flex %s, one document"
         % (files["cssWidth"], files["flex"], doom["cssWidth"], doom["flex"]))
        if files else "no files window on m37 — THE SEPARATION CANNOT BE READ")


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--origin", default="http://127.0.0.1:8000")
    ap.add_argument("--control", choices=sorted(CONTROLS))
    ap.add_argument("--controls", action="store_true")
    args = ap.parse_args()

    if args.controls:
        for name, spec in sorted(CONTROLS.items()):
            print("--control %s\n    %s\n    moves: %s\n"
                  % (name, spec["why"], ", ".join(sorted(spec["moves"]))))
        return 0

    global ORIGIN
    ORIGIN = args.origin.rstrip("/")

    clauses = []

    def add(name, ok, detail):
        clauses.append((name, bool(ok), detail))
        print("  [%s] %-40s %s" % ("ok " if ok else "RED", name, detail))

    original = SURFACE.read_text()
    patched = False
    try:
        if args.control:
            spec = CONTROLS[args.control]
            needle, into = spec["patch"]
            seen = original.count(needle)
            if seen != NEEDLE_COUNT:
                print("control %s: its needle appears %d time(s), expected %d — it would patch "
                      "nothing and score the unmodified tree" % (args.control, seen, NEEDLE_COUNT),
                      file=sys.stderr)
                return 4
            SURFACE.write_text(original.replace(needle, into))
            patched = True
            print("control %s in force: %s\n" % (args.control, spec["why"]))

        with Browser() as br:
            print("phase 1 — the control panel's corner grip, at dpr %s:" % DPR)
            phase_panel(br.page(), add)
            print("\nphase 2 — doom, and the two kinds of surface in one document:")
            phase_doom(br.page(), add)
    except Unreachable as exc:
        print("\nUNREACHABLE: %s" % exc, file=sys.stderr)
        print("The rig could not build the world it scores, so no clause above is a verdict.",
              file=sys.stderr)
        return 3
    finally:
        if patched:
            SURFACE.write_text(original)
            print("\nreverted src/wm/surface.mjs")

    red = {n for n, ok, _ in clauses if not ok}
    print("\n%d of %d clause(s) failed%s"
          % (len(red), len(clauses), (": " + ", ".join(sorted(red))) if red else ""))

    if args.control:
        want = CONTROLS[args.control]["moves"]
        print("control %s declares it moves: %s" % (args.control, ", ".join(sorted(want))))
        if red != want:
            print("CONTROL REFUSED: it moved %s" % (", ".join(sorted(red)) or "nothing"),
                  file=sys.stderr)
            return 4
        print("control ok: exactly the declared subset moved, and every other clause held")
        return 0
    return 1 if red else 0


if __name__ == "__main__":
    sys.exit(main())
