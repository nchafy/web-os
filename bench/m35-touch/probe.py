#!/usr/bin/env python3
"""M35's GATE: CAN A READER USE THIS OPERATING SYSTEM WITH A FINGER?

THE BARE URL IN A PHONE VIEWPORT, WITH REAL TOUCH EVENTS. No proof page and no query parameter:
`www/index.html` is the product (constraint 283), and what this asks is whether the product works
on the device most readers are holding.

NOT `Input.dispatchMouseEvent`. Every gesture here is `Input.dispatchTouchEvent` with
`Emulation.setTouchEmulationEnabled`, because the whole subject is the translation between the two
and a mouse event would be testing the path that already worked. The one exception is declared
where it occurs.

WHAT IT FOUND, BEFORE ANY OF M35's CODE EXISTED (the readings are in MILESTONES.md §M35):
  - a caption drag delivered `pointerdown`, ONE `pointermove`, then `pointercancel`: the window
    moved 2 px of a 150 px swipe, because the browser claimed the gesture for panning (365)
  - the terminal booted at x 176 w 390 on a 390 px viewport, with four of its eight resize grips
    off-screen (369)
  - the eight grips measured 4, 6, 6, 6 px on the edges and 10x10 at the corners (366)
  - a 1.2 s hold raised NO context menu: `stats.contextmenus` 0 (367)
  - a swipe inside a window body produced NO scroll: `stats.wheels` 0
  - the document contained ZERO editable elements, so NO on-screen keyboard could ever appear and
    the terminal was unreachable by hand (370)

   python3 bench/m35-touch/probe.py
   python3 bench/m35-touch/probe.py --headed
   python3 bench/m35-touch/probe.py --control no-touch-action
   python3 bench/m35-touch/probe.py --control no-soft-keys
   python3 bench/m35-touch/probe.py --control no-fill
   python3 bench/m35-touch/probe.py --control long-press-off
"""
from __future__ import annotations

import argparse
import json
import pathlib
import re
import sys
import time

HERE = pathlib.Path(__file__).resolve()
REPO = HERE.parents[2]
sys.path.insert(0, str(REPO / "scripts"))
sys.path.insert(0, str(REPO / "bench" / "m26-desktop"))

import cdp  # noqa: E402
# THE SERVER, THE SETTLE AND THE SCREEN READER ARE `bench/m26-desktop`'s, imported and not rewritten
# — the COOP/COEP headers, the process realm's CSP and the RANGED-REQUEST answer have one definition
# and a second copy here would be a world that differs from the product in a way no clause sees.
# `bench/m30-term/` set this precedent.
import probe as m26  # noqa: E402

#: A PHONE, AND THE NUMBERS ARE A REAL ONE'S. 390x844 at dpr 3 is the iPhone 14/15/16 class viewport
#: and the narrowest mainstream device; `mobile=True` sets the initial containing block, which is
#: what makes a layout that cannot fit widen the viewport rather than silently crop
#: (`scripts/cdp.py`'s `emulate_device`).
VIEW_W, VIEW_H, VIEW_DPR = 390, 844, 3

#: A TABLET, AND IT IS THE OTHER HALF OF THE SUBJECT RATHER THAN A SECOND OPINION.
#:
#: 1024x1366 at dpr 2 is the iPad Pro class viewport: a COARSE primary pointer with a work area wide
#: enough that `mustFillWorkArea` answers false, so windows FLOAT. That is the only device on which a
#: resize grip or a caption drag exists at all — a phone's windows are maximized and
#: `.is-maximized .window-grip` is `display: none` — so `src/wm/aero.mjs`'s coarse-pointer grip rule
#: is unreachable from the phone phase and would be scoring a hidden element.
TABLET_W, TABLET_H, TABLET_DPR = 1024, 1366, 2

#: HOW LONG A HOLD IS DRIVEN FOR. Half again the 500 ms threshold, so the clause is not scoring the
#: scheduler: a hold driven at exactly the threshold is a coin toss on whether the timer fired.
HOLD_S = 0.9

#: THE WCAG FLOOR THE CORNER GRIPS MUST CLEAR, read from the module rather than written here.
sys.path.insert(0, str(REPO))


def _target_min() -> int:
    """`TARGET_MIN_PX` out of `src/wm/touch.mjs`, by regex.

    THE NUMBER IS NOT COPIED, for `bench/m19-advance/probe.py`'s reason: a gate carrying its own
    copy of a constant stops testing the product the moment the product's copy changes. A regex and
    not an import because this is Python and that is an ES module; it FAILS LOUDLY if the
    declaration stops being a plain `export const`.
    """
    text = (REPO / "src" / "wm" / "touch.mjs").read_text()
    m = re.search(r"^export const TARGET_MIN_PX = (\d+);", text, re.M)
    if not m:
        raise SystemExit(
            "bench/m35-touch/probe.py is STALE AS A RIG: src/wm/touch.mjs no longer declares\n"
            "  export const TARGET_MIN_PX = <n>;\n"
            "so the grip clause cannot read its own floor. Fix the anchor, not the clause.")
    return int(m.group(1))


#: THE FOUR CONTROLS, AS PATCHES OVER THE REAL TREE, each with the clauses it MUST move and no
#: others. `(path, find, replace)` — and the `find` is asserted present, so a control whose anchor
#: has drifted is a loud failure and never a world that was not served.
PATCHES = {
    "no-touch-action": (
        "src/wm/aero.mjs",
        "  touch-action: none;\n  /* POSITIONED, and this is load-bearing",
        "  /* POSITIONED, and this is load-bearing",
    ),
    "no-soft-keys": (
        "src/wm/winhost.mjs",
        "    this.#softKeys(entry, win);",
        "    void win;",
    ),
    "no-fill": (
        "src/wm/winhost.mjs",
        "    if (entry.role === WROLE_NORMAL\n"
        "        && screenMustFill(this.workArea(), DEFAULT_W, DEFAULT_H, MIN_VISIBLE)) {",
        "    if (false) {",
    ),
    "long-press-off": (
        "src/wm/touch.mjs",
        "export const LONG_PRESS_MS = 500;",
        "export const LONG_PRESS_MS = 3600000;",
    ),
    # ONE ANCHOR FOR BOTH CALL SITES, which is why it patches the function and not the two callers:
    # `src/wm/winhost.mjs` wires the caption and `src/wm/taskbar.mjs` wires the button, and a
    # control that had to name both would be two patches for one world.
    # THE SUPERSEDED STYLESHEET, which grew the grips INWARD. One anchor: the four outward offset
    # rules go, the sizes stay, which is exactly the world that shipped (376).
    "grips-grow-inward": (
        "src/wm/aero.mjs",
        "  .aero-desktop .window-grip.grip-nw,\n"
        "  .aero-desktop .window-grip.grip-ne { top: ",
        "  .aero-desktop .window-grip.grip-SUPPRESSED-nw,\n"
        "  .aero-desktop .window-grip.grip-SUPPRESSED-ne { top: ",
    ),
    # AND THE TAP'S UP, REMOVED. The branch goes and the DOWN stays, so a tap still works and only
    # the pairing counter can see the difference (378).
    "no-tap-pair": (
        "src/wm/winhost.mjs",
        "      if (!entry.pointerLive) {",
        "      if (false) {",
    ),
    "no-chrome-hold": (
        "src/wm/touch.mjs",
        "export function wireLongPress(el, onHold = null) {",
        "export function wireLongPress(el, onHold = null) { if (el || onHold) return () => {};",
    ),
}

MOVES = {
    "no-touch-action": {
        "why": "`touch-action: none` comes off the frame, so the browser claims a one-finger drag "
               "for panning and cancels the pointer stream — constraint 365's world",
        # THREE AND NOT ONE. The first declaration named the caption drag alone and the run
        # reported two more: without the stream the long-press DRAG cannot happen either (so no
        # rubber band), and the pointer suppression never runs because there is no committed scroll
        # to suppress (`touchSuppressed` 0 against 9). Both are the SAME cause one step downstream,
        # so this is an incomplete declaration rather than an over-broad control — the thing the
        # subset scoring exists to tell apart.
        "clauses": ["a finger drags a window by its caption",
                    "a long press then a drag rubber-bands a selection",
                    "a scroll leaks no buttoned moves to the program"],
    },
    "no-soft-keys": {
        "why": "the on-screen keyboard's helper is never created, so no element in the document is "
               "an editing host and no mobile browser raises a keyboard — constraint 370's world",
        "clauses": ["a tap puts the keyboard in the window",
                    "a reader can type a command and the shell runs it"],
    },
    "no-fill": {
        "why": "the fill ask is never made, so a window keeps the geometry userland asked for and "
               "hangs off a 390 px viewport — constraint 369's world",
        "clauses": ["every window is inside the viewport",
                    "the window that did not fit was mapped maximized",
                    "a maximized window offers no resize grip"],
    },
    "long-press-off": {
        "why": "the long press threshold goes to an hour, so no hold a reader could perform ever "
               "marks and the context menu is unreachable by finger — constraint 367's world",
        # THREE AND NOT TWO, for the reason `src/wm/touch.mjs` gives: the long press is OVERLOADED.
        # A hold is both the context menu and the entry to a press-drag, so a threshold no reader
        # can reach takes the rubber band with it — `touchPresses` 0 and nothing selected. The
        # overload is deliberate and this is what it costs, stated where it can be seen.
        # SIX AND NOT THREE SINCE THE CHROME WAS WIRED. `wireLongPress` builds a `TouchTrack`
        # with the module's own default, so a threshold no reader can reach takes the caption's
        # window menu and the jump list with it. That is the shared DECISION doing its job — one
        # definition of what a hold is, so one place to break it.
        "clauses": ["a long press raises the shell's context menu",
                    "the menu is the process's own rows",
                    "a long press then a drag rubber-bands a selection",
                    "a hold on the caption opens the window menu",
                    "the caption's menu is the SHELL's and not a process's",
                    "a hold on a taskbar button opens its jump list"],
    },
    "grips-grow-inward": {
        "why": "the grips grow INWARD, so a `TARGET_MIN_AA_PX` top grip covers a `WIN_CAP_H` "
               "caption at a higher z-index than `.title-buttons` and a press on Close resizes "
               "the window — for a mouse as well as a finger (constraint 376)",
        # THREE, AND THE ONE THAT STAYS GREEN IS THE WHOLE REASON THIS CONTROL EXISTS. "a finger
        # drags a window by its caption" reads `box[1]`, and an n-edge resize dragged 150 px down
        # moves `y` by 150 exactly as a drag does — so the clause that was supposed to cover the
        # caption is SATISFIED BY THE DEFECT. That is why the size clause beside it had to be
        # added, and why the two hit-tests had to be added above it. 375 is the general form.
        "clauses": ["a grown grip does not cover the close box",
                    "a grown grip leaves the caption draggable",
                    "a caption drag moves the window without resizing it"],
    },
    "no-tap-pair": {
        "why": "a tap's UP is never sent, so the kernel holds `{down: true}` after every tap and "
               "`beginDrag` accepts a drag with no press on the screen (constraint 378)",
        # ONE, AND ITS NARROWNESS IS THE FINDING. In this world the tap still opens the window,
        # the scroll still scrolls and the menu still menus — every other clause in this file is
        # green, because the defect is a record a program receives and not a pixel anyone sees.
        "clauses": ["a tap on a surface sends its own UP"],
    },
    "no-chrome-hold": {
        "why": "`wireLongPress` wires nothing, so the caption and the taskbar lose the only route "
               "a finger has to a right press — the world this milestone's own review found, in "
               "which every gesture inside a window body still works (constraint 373)",
        # THREE, AND WHAT STAYS GREEN IS THE POINT. Every clause about a window BODY survives,
        # because `#wireTouch` is a separate wiring on a separate element — which is the claim this
        # control exists to make: the gap was the CHROME's and nothing else.
        # THREE AND NOT FOUR, AND THE FOURTH IS THE INTERESTING ONE. "does not also toggle the
        # window" asserts three equalities, and equalities survive a world where the hold did
        # nothing — so it stays GREEN here. That is correct rather than a weak clause: it is a
        # clause about what a WORKING hold must not do, and `--control long-press-off` is where a
        # world with no hold at all is scored.
        "clauses": ["a hold on the caption opens the window menu",
                    "the caption's menu is the SHELL's and not a process's",
                    "a hold on a taskbar button opens its jump list"],
    },
}


def served_tree(names: tuple[str, ...]) -> dict[str, bytes]:
    """The paths this run answers from memory. Patches COMPOSE over one text per file, because two
    of the four land in `src/wm/winhost.mjs` and serving it twice would drop the first."""
    texts: dict[str, str] = {}
    for name in names:
        rel, find, replace = PATCHES[name]
        text = texts.get(rel) or (REPO / rel).read_text()
        if find not in text:
            raise SystemExit(
                f"bench/m35-touch/probe.py is STALE AS A RIG: {rel} no longer contains\n"
                f"  {find!r}\n"
                f"so --control {name} cannot be served. Fix the anchor rather than dropping the "
                "clause.")
        texts[rel] = text.replace(find, replace, 1)
    return {f"/{rel}": text.encode() for rel, text in texts.items()}


# ---- the gestures, as touch and nothing else ----

def touch(page, kind, points) -> None:
    page.call("Input.dispatchTouchEvent", type=kind,
              touchPoints=[{"x": p["x"], "y": p["y"], "id": i} for i, p in enumerate(points)])


def tap(page, x, y) -> None:
    touch(page, "touchStart", [{"x": x, "y": y}])
    time.sleep(0.05)
    touch(page, "touchEnd", [])


def hold(page, x, y, seconds=HOLD_S) -> None:
    touch(page, "touchStart", [{"x": x, "y": y}])
    time.sleep(seconds)
    touch(page, "touchEnd", [])


def swipe(page, x0, y0, x1, y1, steps=10, pause=0.03, pre_hold=0.0) -> None:
    """A press, `steps` moves and a release. `pre_hold` is what turns it into a long-press-drag,
    which is the gesture that reaches a rubber band and a row drag."""
    touch(page, "touchStart", [{"x": x0, "y": y0}])
    if pre_hold:
        time.sleep(pre_hold)
    for i in range(1, steps + 1):
        touch(page, "touchMove", [{"x": x0 + (x1 - x0) * i // steps,
                                   "y": y0 + (y1 - y0) * i // steps}])
        time.sleep(pause)
    touch(page, "touchEnd", [])


STATS = """(() => { const s = globalThis.INDEX.host.stats
  return { pointers: s.pointers, wheels: s.wheels, rightPresses: s.rightPresses,
           menus: s.menus, menuRows: s.menuRows, keys: s.keys, cells: s.cells,
           touchWheels: s.touchWheels|0, touchPresses: s.touchPresses|0,
           touchMenus: s.touchMenus|0, touchSuppressed: s.touchSuppressed|0,
           softKeys: s.softKeys|0, softText: s.softText|0, softFocus: s.softFocus|0,
           touchCaptionMenus: s.touchCaptionMenus|0, tapPairs: s.tapPairs|0,
           fillAsks: s.fillAsks|0 } })()"""

# THE SHELL'S OWN COUNTERS, read separately because they belong to a different object: the Taskbar
# is `report.shell` and the frames are `report.host`. `touchJumpOpens` is a SUBSET of `jumpOpens`,
# so a clause about a MOUSE opening a jump list must subtract it (constraint 367's rule).
# A MISSING SHELL IS A RIG FAILURE AND SAYS SO. `stageDesktop` sets `report.shell` only when it
# built a Taskbar, so an absent one means this probe is pointed at a page with no shell — and a
# clause going red there would read as a product defect. `served_tree`'s stale-anchor message is
# the convention this follows.
SHELL_STATS = """(() => { const sh = globalThis.INDEX.shell
  if (!sh || !sh.stats) return { error: 'no INDEX.shell: this page staged no taskbar' }
  const s = sh.stats
  return { jumpOpens: s.jumpOpens, windowMenus: s.windowMenus, buttonClicks: s.buttonClicks,
           raises: s.raises, minimizes: s.minimizes, touchJumpOpens: s.touchJumpOpens|0 } })()"""

FRAMES = """(() => [...globalThis.INDEX.host.frames.values()].map(f => {
  const r = f.win.el.getBoundingClientRect()
  return { role: f.role, state: f.state, prog: String(f.prog||'').split('/').pop(),
           box: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
           out: r.right > innerWidth + 1 || r.bottom > innerHeight + 1 }
}))()"""

GRIPS = """(() => {
  const all = [...document.querySelectorAll('.window-grip')]
  if (!all.length) return { error: 'no .window-grip in the document' }
  const by = {}
  for (const e of all) {
    const r = e.getBoundingClientRect()
    const g = e.dataset.grip
    if (!by[g] || r.width * r.height > by[g][0] * by[g][1]) by[g] = [r.width, r.height]
  }
  return by
})()"""

ACTIVE = """(() => { const a = document.activeElement
  return a ? a.tagName + '.' + (typeof a.className === 'string' ? a.className : '') : 'none' })()"""

# WHAT IS ACTUALLY UNDER A POINT, which is the only honest way to ask whether a reader can hit a
# control. A SIZE CANNOT ANSWER IT: every grip-size clause in this file was green while the grown
# grips covered the caption buttons, because a size says nothing about stacking (376).
HIT_AT = r"""((x, y) => {
  const el = document.elementFromPoint(x, y)
  if (!el) return { none: true }
  const grip = el.closest('.window-grip')
  return { tag: el.tagName, cls: String(el.className || ''),
           grip: grip ? grip.dataset.grip : null,
           inButtons: !!el.closest('.title-buttons'),
           inBar: !!el.closest('.window-title'),
           inBody: !!el.closest('.window-body') }
})"""

# The centre of the close box, and of a point on the caption a hand would drag by.
CHROME_POINTS = r"""(() => {
  const win = [...document.querySelectorAll('.aero-desktop .window')]
    .find(w => !w.classList.contains('is-desktop') && w.getBoundingClientRect().width > 100)
  if (!win) return { error: 'no floating window' }
  const out = {}
  const close = win.querySelector('.window-close')
  if (close) { const r = close.getBoundingClientRect()
    out.close = [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)] }
  const bar = win.querySelector('.window-title')
  if (bar) { const r = bar.getBoundingClientRect()
    out.bar = [Math.round(r.x + Math.min(r.width, 160) / 2), Math.round(r.y + r.height / 2)] }
  const r = win.getBoundingClientRect()
  out.box = [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]
  return out
})()"""

TITLE_AIM = """(() => {
  for (const b of document.querySelectorAll('.window-title')) {
    const r = b.getBoundingClientRect()
    if (r.width > 40 && r.x >= 0 && r.y >= 0 && r.x < innerWidth && r.y < innerHeight)
      return { x: Math.round(r.x + Math.min(r.width, 160) / 2), y: Math.round(r.y + r.height / 2) }
  }
  return { error: 'no on-screen window caption' }
})()"""

TERM_AIM = """(() => {
  const e = document.querySelector('.terminal')
  if (!e) return { error: 'no .terminal in the document' }
  const r = e.getBoundingClientRect()
  if (!(r.width > 20) || !(r.height > 20)) return { error: 'the terminal has no measurable box' }
  return { x: Math.round(r.x + Math.min(r.width, innerWidth - r.x) / 2),
           y: Math.round(r.y + r.height / 2) }
})()"""

SHOW_DESKTOP = """(() => {
  const b = document.querySelector('[data-show-desktop="1"]')
  if (!b) return { error: 'no Show desktop button in the taskbar' }
  const r = b.getBoundingClientRect()
  if (!(r.width > 0) || !(r.height > 0)) return { error: 'Show desktop has no box' }
  return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }
})()"""

#: THE TASKBAR BUTTON FOR A GIVEN PROGRAM, by the window ids it carries.
#:
#: `data-wins` AND NOT THE LABEL. `src/wm/taskbar.mjs` writes the grouped window ids onto the
#: button, and a title is a string a program chooses — a gate matching on it asserts about the
#: terminal's caption text rather than about which window the button raises.
TASK_BTN_FOR = r"""((prog) => {
  const h = globalThis.INDEX.host
  const ids = []
  for (const f of h.frames.values()) {
    if (String(f.prog || '').endsWith(prog)) ids.push(f.id)
  }
  if (!ids.length) return { error: 'no live window for ' + prog }
  for (const b of document.querySelectorAll('.task-btn')) {
    const wins = String(b.dataset.wins || '').split(',').filter(Boolean).map(Number)
    if (!wins.some((w) => ids.includes(w))) continue
    const r = b.getBoundingClientRect()
    if (!(r.width > 0) || !(r.height > 0)) continue
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2),
             wins, ids }
  }
  return { error: 'no taskbar button carries any of ' + ids.join(',') }
})"""

#: A POINT ON THE DESKTOP'S OWN PAPER THAT NOTHING ELSE COVERS.
#:
#: `elementFromPoint` AND NOT THE DESKTOP'S RECT. On a phone every normal window is maximized, so
#: the desktop's rect is the whole viewport and a point inside it is usually inside something else.
#: This walks candidate points and returns the first one where the topmost element really belongs
#: to the desktop frame — which is the only honest way to aim at paper.
DESK_PAPER = r"""(() => {
  let desk = null
  for (const f of globalThis.INDEX.host.frames.values()) if (f.role === 1) desk = f
  if (!desk) return { error: 'no WROLE_DESKTOP frame' }
  const el = desk.win.el
  const r = el.getBoundingClientRect()
  for (let fy = 0.80; fy >= 0.45; fy -= 0.05) {
    for (let fx = 0.75; fx >= 0.35; fx -= 0.1) {
      const x = Math.round(r.x + r.width * fx)
      const y = Math.round(r.y + r.height * fy)
      const hit = document.elementFromPoint(x, y)
      if (hit && el.contains(hit)) return { x, y, hit: hit.className || hit.tagName }
    }
  }
  return { error: 'every candidate point is covered by another window' }
})()"""

POPUP = """(() => {
  const p = document.querySelector('.shell-popup')
  if (!p) return { present: false }
  const r = p.getBoundingClientRect()
  return { present: true, text: p.innerText.split('\\n').map(s => s.trim()).filter(Boolean),
           box: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] }
})()"""

#: TEXT THE WAY A SOFTWARE KEYBOARD SENDS IT, and this is the declared exception to "touch only".
#:
#: `beforeinput` AND NOT `Input.dispatchKeyEvent`. A physical key would exercise the `keydown`
#: listener that already worked before this milestone; the event an on-screen keyboard actually
#: delivers is `beforeinput`, and for Return it carries `inputType: "insertLineBreak"` with NO
#: `data` at all — which is the branch a handler reading `data` alone drops, and it is the one key
#: that submits a command line.
SOFT_TYPE = r"""((text) => {
  const el = document.activeElement
  if (!el || el.className !== 'soft-keys') {
    return { error: 'the on-screen keyboard helper does not hold focus' }
  }
  let n = 0
  for (const ch of text) {
    el.dispatchEvent(new InputEvent('beforeinput',
      { inputType: 'insertText', data: ch, bubbles: true, cancelable: true }))
    n += 1
  }
  el.dispatchEvent(new InputEvent('beforeinput',
    { inputType: 'insertLineBreak', bubbles: true, cancelable: true }))
  return { sent: n, value: el.value }
})"""


def boot(page, port, out) -> bool:
    """Load the bare URL and wait for `live`. False if it never got there."""
    page.navigate(f"http://127.0.0.1:{port}/www/")
    deadline = time.time() + 150
    phase = ""
    while time.time() < deadline:
        phase = str(page.evaluate("String((globalThis.INDEX||{}).phase||'')") or "")
        if phase == "live":
            break
        time.sleep(0.5)
    out["readings"].setdefault("phase", {})[out["_phase"]] = phase
    if phase != "live":
        out["fatal"] = (f"the bare URL never reached phase 'live' in the {out['_phase']} phase "
                        f"(phase={phase!r})")
        out["readings"]["errors"] = page.evaluate("(globalThis.INDEX||{}).errors")
        return False
    m26.settle(page, 2000)
    return True


def media_of(page) -> dict:
    return page.evaluate("""(() => ({
      coarse: matchMedia('(pointer: coarse)').matches,
      anyFine: matchMedia('(any-pointer: fine)').matches,
      noHover: matchMedia('(hover: none)').matches,
      innerW: innerWidth, innerH: innerHeight, dpr: devicePixelRatio,
    }))()""")


def phone_phase(page, out) -> None:
    """THE PHONE. Every window maximized, one at a time, and the taskbar is the way between them.

    THE ORDER IS FORCED AND IS NOT A CONVENIENCE. On a phone the terminal covers the desktop, so
    the desktop's own gestures are unreachable until Show desktop minimizes it — and the double tap
    opens a `files` window that covers it again, so it comes last among them. Then the terminal is
    raised from the taskbar to be typed into. A gate that aimed at fixed coordinates would be
    pressing whatever happened to be on top, which is what the first draft of this file did: five
    clauses red and every one of them a gesture delivered to the wrong window.
    """
    r = out["readings"]
    c = out["clauses"]

    # ---- 1. THE LAYOUT. Nothing off the screen, and what did not fit was mapped maximized.
    frames = page.evaluate(FRAMES)
    r["frames"] = frames
    r["stats0"] = page.evaluate(STATS)
    c["every window is inside the viewport"] = (
        len(frames) > 0 and not any(f["out"] for f in frames))
    # WST_MAX is 2 (`src/abi.mjs`). The NORMAL window is the terminal, which asked for 560x360 at
    # 160,48 and could not have it on a 390 px viewport.
    normals = [f for f in frames if f["role"] == 0]
    c["the window that did not fit was mapped maximized"] = (
        len(normals) > 0 and all(f["state"] == 2 for f in normals))
    # AND A MAXIMIZED WINDOW HAS NO GRIPS, which is Windows 7's own rule and the reason the finger
    # target is a TABLET clause and not a phone one: the resize gesture does not exist here.
    grips = page.evaluate(GRIPS)
    r["phoneGrips"] = grips
    c["a maximized window offers no resize grip"] = (
        isinstance(grips, dict) and not grips.get("error")
        and all(w * h == 0 for w, h in grips.values()))

    # ---- 2. SHOW DESKTOP, which is how a phone reaches the desktop at all.
    show = page.evaluate(SHOW_DESKTOP)
    r["showDesktop"] = show
    if show.get("x") is None:
        for name in ("a long press raises the shell's context menu",
                     "the menu is the process's own rows", "a one-finger drag scrolls",
                     "a scroll leaks no buttoned moves to the program",
                     "a long press then a drag rubber-bands a selection",
                     "a double tap still opens a window"):
            c[name] = False
        return
    tap(page, show["x"], show["y"])
    m26.settle(page, 900)
    paper = page.evaluate(DESK_PAPER)
    r["deskPaper"] = paper

    # ---- 3. THE LONG PRESS. A right press, and the menu is the PROCESS's rows.
    if paper.get("x") is not None:
        s0 = page.evaluate(STATS)
        hold(page, paper["x"], paper["y"])
        m26.settle(page, 900)
        s1 = page.evaluate(STATS)
        popup = page.evaluate(POPUP)
        r["longPress"] = {"before": s0, "after": s1, "popup": popup}
        c["a long press raises the shell's context menu"] = (
            s1["touchMenus"] > s0["touchMenus"]
            and s1["rightPresses"] > s0["rightPresses"]
            and popup.get("present") is True)
        # THE ROWS ARE THE PROCESS'S AND NOT THE PAGE'S, which is D39's own division and the thing a
        # hard-coded menu would satisfy. `menus`/`menuRows` are the KERNEL's count of a `win_menu`
        # call, so a popup with no `win_menu` behind it fails here while still being present above.
        c["the menu is the process's own rows"] = (
            s1["menus"] > s0["menus"] and s1["menuRows"] > 0 and bool(popup.get("text")))
        page.press("Escape")
        m26.settle(page, 400)
    else:
        c["a long press raises the shell's context menu"] = False
        c["the menu is the process's own rows"] = False

    # ---- 4. THE ONE-FINGER SCROLL, and the stray moves it must NOT leak.
    if paper.get("x") is not None:
        s0 = page.evaluate(STATS)
        swipe(page, paper["x"], paper["y"], paper["x"], max(paper["y"] - 220, 30), steps=10)
        m26.settle(page, 500)
        s1 = page.evaluate(STATS)
        r["scroll"] = {"before": s0, "after": s1}
        c["a one-finger drag scrolls"] = (
            s1["touchWheels"] - s0["touchWheels"] >= 8 and s1["wheels"] - s0["wheels"] >= 8)
        # A DRAG A PROGRAM NEVER SAW BEGIN IS THE DEFECT THE SUPPRESSION EXISTS FOR: the compat
        # `mousedown` does not fire for a committed drag, so every `WPTR_MOVE` with a button held
        # would arrive with no DOWN in front of it. `touchSuppressed` says the suppression ran;
        # `pointers` says the records did not get out. Three is the ceiling rather than zero because
        # the FIRST `pointermove` arrives before `touchmove` has decided, plus the down and the up.
        c["a scroll leaks no buttoned moves to the program"] = (
            s1["touchSuppressed"] - s0["touchSuppressed"] >= 8
            and s1["pointers"] - s0["pointers"] <= 3)
    else:
        c["a one-finger drag scrolls"] = False
        c["a scroll leaks no buttoned moves to the program"] = False

    # ---- 5. THE LONG-PRESS DRAG. The rubber band, which the scroll took the press away from.
    rects = page.evaluate("""(() => {
      const i = globalThis.INDEX
      const out = {}
      for (const n of i.deskText()) { const a = i.deskAimAt(n); if (a && a.rect) out[n] = a.rect }
      return out
    })()""")
    r["iconRects"] = rects
    if rects:
        tops = [v["top"] for v in rects.values()]
        lefts = [v["left"] for v in rects.values()]
        widest = max(v["w"] for v in rects.values())
        x0 = max(lefts) + widest + 10
        y0 = max(min(tops) - 8, 4)
        x1 = max(min(lefts) - 4, 1)
        y1 = max(tops) + 60
        s0 = page.evaluate(STATS)
        swipe(page, x0, y0, x1, y1, steps=12, pre_hold=HOLD_S)
        m26.settle(page, 700)
        s1 = page.evaluate(STATS)
        sel = page.evaluate("globalThis.INDEX.deskSelected()") or []
        r["band"] = {"from": [x0, y0], "to": [x1, y1], "before": s0, "after": s1, "selected": sel}
        # TWO OR MORE, BY NAME. One is satisfiable by a tap that happened to land on a row; a band
        # is the only gesture that takes several, and the names come out of the PROCESS's own
        # selection rather than off the pixels.
        c["a long press then a drag rubber-bands a selection"] = (
            len(sel) >= 2 and s1["touchPresses"] > s0["touchPresses"])
    else:
        c["a long press then a drag rubber-bands a selection"] = False

    # ---- 6. THE DOUBLE TAP. It must still open a row, and the click count is the BROWSER's — a
    #         press synthesised by `#wireTouch` carries `detail: 1` and could not satisfy this.
    at = (page.evaluate("globalThis.INDEX.deskAimAt('Home')") or {}).get("at") or {}
    if at.get("x") is not None:
        n0 = page.evaluate("globalThis.INDEX.host.frames.size")
        tap(page, at["x"], at["y"])
        time.sleep(0.07)
        tap(page, at["x"], at["y"])
        m26.settle(page, 6000)
        n1 = page.evaluate("globalThis.INDEX.host.frames.size")
        r["doubleTap"] = {"framesBefore": n0, "framesAfter": n1}
        c["a double tap still opens a window"] = n1 > n0
    else:
        c["a double tap still opens a window"] = False

    # ---- THE TAP'S MISSING UP. A tap's compatibility `mousedown` arrives AFTER its `pointerup`,
    # so the UP this host sends from `pointerup` precedes the DOWN and nothing follows it — the
    # kernel is left holding `{down: true}` for ever and `beginDrag`'s "a drag needs a live press"
    # gate passes with nothing on the screen (378). `tapPairs` counts the UPs sent as the DOWN's
    # partner, so it is the only reading that can tell the fixed world from the broken one: in both
    # worlds the tap WORKS and every other clause here is green.
    s_tap = page.evaluate(STATS)
    r["tapPairs"] = s_tap["tapPairs"]
    c["a tap on a surface sends its own UP"] = s_tap["tapPairs"] > 0

    # ---- 7. THE KEYBOARD. Raise the terminal FROM THE TASKBAR, tap it, and type.
    btn = page.evaluate(f"({TASK_BTN_FOR})('term.mjs')")
    r["termButton"] = btn
    if btn.get("x") is None:
        c["a tap puts the keyboard in the window"] = False
        c["a reader can type a command and the shell runs it"] = False
        return
    tap(page, btn["x"], btn["y"])
    m26.settle(page, 900)
    term = page.evaluate(TERM_AIM)
    r["termAim"] = term
    r["helpers"] = page.evaluate("document.querySelectorAll('textarea.soft-keys').length")
    if term.get("x") is None:
        c["a tap puts the keyboard in the window"] = False
        c["a reader can type a command and the shell runs it"] = False
        return
    tap(page, term["x"], term["y"])
    m26.settle(page, 600)
    active = page.evaluate(ACTIVE)
    r["activeAfterTap"] = active
    c["a tap puts the keyboard in the window"] = active == "TEXTAREA.soft-keys"
    before = len(page.evaluate(m26.SCREEN) or "")
    r["typed"] = page.evaluate(f"({SOFT_TYPE})('echo m35')")
    gained = ""
    dl = time.time() + 12
    while time.time() < dl:
        time.sleep(0.2)
        gained = (page.evaluate(m26.SCREEN) or "")[before:]
        if "m35" in gained and re.search(r"\$\s*$", gained):
            break
    r["screenGained"] = gained[-200:]
    r["statsAfterType"] = page.evaluate(STATS)
    # THE ECHO AND THE OUTPUT ARE TWO OCCURRENCES, which is what separates "the bytes reached the
    # pty" from "the shell ran the command". `echo m35` is chosen for exactly that: the line
    # discipline echoes `echo m35` and the program prints `m35`, so a count of 1 means the command
    # was typed and never ran.
    c["a reader can type a command and the shell runs it"] = (
        gained.count("m35") >= 2 and re.search(r"\$\s*$", gained) is not None)


def tablet_phase(page, out) -> None:
    """THE TABLET. A coarse pointer and a work area wide enough to FLOAT windows, which is the only
    device where a resize grip and a caption drag exist at all.

    IT IS NOT AN EXTRA FOR COMPLETENESS. `src/wm/aero.mjs`'s coarse-pointer grip rule is written for
    exactly this device and a phone can never exercise it — `.is-maximized .window-grip` is
    `display: none`, so the clause would be scoring a hidden element. Two viewports is what makes
    both halves of that CSS reachable.
    """
    r = out["readings"]
    c = out["clauses"]
    frames = page.evaluate(FRAMES)
    r["tabletFrames"] = frames
    normals = [f for f in frames if f["role"] == 0]
    # THE PREMISE OF THIS PHASE, ASSERTED RATHER THAN ASSUMED. If the terminal is maximized here
    # too then the fit test is wrong about this width and every clause below is about a docked
    # window — which is the stale-rig failure, so it is a clause and not a comment.
    c["a tablet floats its windows"] = len(normals) > 0 and all(f["state"] != 2 for f in normals)

    grips = page.evaluate(GRIPS)
    r["tabletGrips"] = grips
    floor = _target_min()
    r["targetMinPx"] = floor
    ok = isinstance(grips, dict) and not grips.get("error")
    c["a corner grip is a finger-sized target"] = (
        ok and all(g in grips and min(grips[g]) >= floor for g in ("nw", "ne", "sw", "se")))
    # THE EDGES GET HALF THE CORNER'S FIGURE, which still clears WCAG 2.5.8 (Minimum)'s 24 CSS px.
    # A full-size edge would eat 88 px of a narrow window's client area (src/wm/aero.mjs).
    c["an edge grip clears the WCAG minimum"] = (
        ok and min(grips.get("n", [0, 0])[1], grips.get("s", [0, 0])[1],
                   grips.get("w", [0, 0])[0], grips.get("e", [0, 0])[0]) >= 24)

    # ---- WHAT A GROWN GRIP SITS ON TOP OF. Asked BEFORE the drag, because the drag's own clause
    # cannot answer it: an n-edge resize moves a window's `y` exactly as a drag does, so a clause
    # reading `box[1]` scores a resize as a successful drag — which is what it did (376).
    pts = page.evaluate(CHROME_POINTS)
    r["chromePoints"] = pts
    if pts.get("error") or "close" not in pts or "bar" not in pts:
        c["a grown grip does not cover the close box"] = False
        c["a grown grip leaves the caption draggable"] = False
    else:
        hit_close = page.evaluate(f"({HIT_AT})({pts['close'][0]}, {pts['close'][1]})")
        hit_bar = page.evaluate(f"({HIT_AT})({pts['bar'][0]}, {pts['bar'][1]})")
        r["hitClose"] = hit_close
        r["hitBar"] = hit_bar
        # THE CLOSE BOX MUST BE REACHABLE BY THE POINT AT ITS OWN CENTRE. A grip there means a
        # press on Close resizes the window instead of closing it — for a mouse too, since
        # `(pointer: coarse)` is a property of the device and not of the gesture.
        c["a grown grip does not cover the close box"] = (
            hit_close.get("grip") is None and hit_close.get("inButtons") is True)
        # AND THE CAPTION MUST STILL BE GRABBABLE WHERE A HAND AIMS. `grip-n` grown inward left
        # 5 px of a 29 px caption, which is below any target floor this file cites.
        c["a grown grip leaves the caption draggable"] = (
            hit_bar.get("grip") is None and hit_bar.get("inBar") is True)

    aim = page.evaluate(TITLE_AIM)
    r["captionAim"] = aim
    if aim.get("x") is None:
        c["a finger drags a window by its caption"] = False
        c["a caption drag moves the window without resizing it"] = False
        return
    before = page.evaluate(FRAMES)
    swipe(page, aim["x"], aim["y"], aim["x"] + 20, aim["y"] + 150, steps=10)
    m26.settle(page, 500)
    after = page.evaluate(FRAMES)
    moved = 0
    resized = 0
    for b, a in zip(before, after):
        if b["role"] == 0:
            moved = max(moved, abs(a["box"][1] - b["box"][1]))
            resized = max(resized, abs(a["box"][2] - b["box"][2]),
                          abs(a["box"][3] - b["box"][3]))
    r["captionDrag"] = {"before": before, "after": after}
    r["captionMovedPx"] = moved
    r["captionResizedPx"] = resized
    # 100 OF 150 px AND NOT "MOVED AT ALL". The cancelled world moved it 2 px, measured, so a
    # `> 0` clause is green in the world this milestone exists to rule out (constraint 365).
    c["a finger drags a window by its caption"] = moved >= 100
    # AND THE SIZE IS WHAT SEPARATES A DRAG FROM A RESIZE, which is the half this clause lacked.
    # A drag preserves `w` and `h`; an n-edge resize dragged 150 px down shrinks `h` by 150 and
    # moves `y` by 150, so the clause above alone was satisfied by the defect it should have
    # caught (376, and 375 for the general shape).
    c["a caption drag moves the window without resizing it"] = moved >= 100 and resized <= 2

    probe = page.evaluate(SHELL_STATS)
    if probe.get("error"):
        raise SystemExit(
            "bench/m35-touch/probe.py is STALE AS A RIG: " + probe["error"] + "\n"
            "The caption and jump-list clauses read the Taskbar's own counters, so they cannot be "
            "scored without one. Point the probe at a page that stages a shell rather than "
            "dropping the clauses.")

    # ---- THE CAPTION'S OWN MENU. A hold on the title bar, which `#wireTouch` cannot reach: it is
    # wired on the window BODY and the caption is its SIBLING, so without the `wireLongPress(win.barEl, ...)` call in `WinHost.#create` this
    # is the one gesture in this shell no finger can make (constraint 373).
    aim = page.evaluate(TITLE_AIM)
    r["captionAimAfterDrag"] = aim
    if aim.get("x") is None:
        c["a hold on the caption opens the window menu"] = False
        c["the caption's menu is the SHELL's and not a process's"] = False
    else:
        s0 = page.evaluate(STATS)
        sh0 = page.evaluate(SHELL_STATS)
        hold(page, aim["x"], aim["y"])
        m26.settle(page, 900)
        s1 = page.evaluate(STATS)
        sh1 = page.evaluate(SHELL_STATS)
        popup = page.evaluate(POPUP)
        r["captionHold"] = {"host": [s0, s1], "shell": [sh0, sh1], "popup": popup}
        c["a hold on the caption opens the window menu"] = (
            s1["touchCaptionMenus"] > s0["touchCaptionMenus"]
            and sh1["windowMenus"] > sh0["windowMenus"]
            and popup.get("present") is True)
        # TWO COUNTERS AND NOT ONE, because they are two menus. `touchMenus` is a hold inside a
        # window BODY and ends in a process's `win_menu` rows; this ends in `Win.onMenu` and the
        # shell draws it. A single counter would let either gesture satisfy a clause about the
        # other, which is the drift the split exists to stop.
        # THE POSITIVE HALF IS PART OF THE CLAIM. Two equalities alone are green in a world where
        # the hold did nothing at all, which is `no-chrome-hold`'s world — the same vacuous-truth
        # trap `bench/m35-touch/probe.mjs`'s `every` clause fell into.
        c["the caption's menu is the SHELL's and not a process's"] = (
            sh1["windowMenus"] > sh0["windowMenus"]
            and s1["touchMenus"] == s0["touchMenus"] and s1["menus"] == s0["menus"])
        page.press("Escape")
        m26.settle(page, 400)

    # ---- THE JUMP LIST. The Superbar's own right-press gesture, on a page-side button that is not
    # a window at all — so it needs its own wiring for the caption's reason.
    btn = page.evaluate(f"({TASK_BTN_FOR})('term.mjs')")
    r["jumpButton"] = btn
    if btn.get("x") is None:
        c["a hold on a taskbar button opens its jump list"] = False
    else:
        sh0 = page.evaluate(SHELL_STATS)
        hold(page, btn["x"], btn["y"])
        m26.settle(page, 900)
        sh1 = page.evaluate(SHELL_STATS)
        popup = page.evaluate(POPUP)
        r["jumpHold"] = {"shell": [sh0, sh1], "popup": popup}
        c["a hold on a taskbar button opens its jump list"] = (
            sh1["touchJumpOpens"] > sh0["touchJumpOpens"]
            and sh1["jumpOpens"] > sh0["jumpOpens"]
            and popup.get("present") is True)
        # AND IT MUST NOT ALSO ACTIVATE THE BUTTON. A taskbar button is a real `<button>` whose
        # `click` handler minimizes or raises the window, and `.taskbar-band` is `touch-action:
        # pan-x` — which does NOT suppress the compatibility mouse events a stationary hold
        # produces. So the question "does a hold open the list AND toggle the window" is a
        # measurement and not a deduction, and this is where it is taken. A desktop reader's right
        # press opens the list and leaves the window alone; a finger must do the same.
        c["a hold on a taskbar button does not also toggle the window"] = (
            sh1["buttonClicks"] == sh0["buttonClicks"]
            and sh1["raises"] == sh0["raises"] and sh1["minimizes"] == sh0["minimizes"])
        page.press("Escape")
        m26.settle(page, 400)


def run(headed: bool, names: tuple[str, ...]) -> dict:
    override = served_tree(names)
    httpd, port = m26.serve_repo(override)
    out: dict = {"controls": list(names), "served": sorted(override),
                 "clauses": {}, "readings": {}}
    args = () if headed else ("--headless=new",)
    try:
        with cdp.Browser(extra_args=args) as browser:
            page = browser.page()
            for label, (w, h, dpr), phase_fn in (
                ("phone", (VIEW_W, VIEW_H, VIEW_DPR), phone_phase),
                ("tablet", (TABLET_W, TABLET_H, TABLET_DPR), tablet_phase),
            ):
                out["_phase"] = label
                page.emulate_device(width=w, height=h, scale_factor=dpr, mobile=True)
                page.call("Emulation.setTouchEmulationEnabled", enabled=True, maxTouchPoints=5)
                if not boot(page, port, out):
                    return out
                media = media_of(page)
                out["readings"].setdefault("media", {})[label] = media
                # THE RIG ITSELF IS GATED, which is the harness-honesty rule: fail when not reading
                # what it was pointed at, rather than reporting clean. A run whose primary pointer
                # is not coarse, or whose viewport is not the width this phase is about, is a run
                # about a different device — and every clause below would still score.
                if not media.get("coarse") or media.get("anyFine") or media.get("innerW") != w:
                    out["fatal"] = (
                        f"the {label} rig is not the device it claims: expected a coarse primary "
                        f"pointer at {w} CSS px and got {media!r}")
                    return out
                phase_fn(page, out)
            out["readings"]["errors"] = page.evaluate("globalThis.INDEX.errors")
            out["clauses"]["the page reported no errors"] = not out["readings"]["errors"]
    finally:
        httpd.shutdown()
    out.pop("_phase", None)
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--headed", action="store_true", help="a visible Chrome")
    ap.add_argument("--control", action="append", default=[], choices=sorted(PATCHES),
                    help="serve a patched copy of the tree; repeatable. What each MUST move is "
                         "declared in MOVES and scored below.")
    ns = ap.parse_args(argv)
    names = tuple(ns.control)
    out = run(ns.headed, names)

    print(f"m35-touch  {VIEW_W}x{VIEW_H} @ dpr {VIEW_DPR}  touch emulation on")
    if out.get("served"):
        print(f"served patched: {', '.join(out['served'])}")
    if out.get("fatal"):
        print(f"\nFATAL: {out['fatal']}")
        print(json.dumps(out.get("readings", {}), indent=2, default=str))
        return 2

    clauses = out["clauses"]
    for name, ok in clauses.items():
        print(f"  {'ok  ' if ok else 'FAIL'}  {name}")
    red = sorted(n for n, ok in clauses.items() if not ok)
    print(f"\n{len(clauses) - len(red)} of {len(clauses)} clauses")

    r = out["readings"]
    print(f"readings: phone grips {r.get('phoneGrips')}  tablet grips {r.get('tabletGrips')}")
    print(f"          caption moved {r.get('captionMovedPx')} px, helpers {r.get('helpers')}, "
          f"band selected {(r.get('band') or {}).get('selected')}")
    print(f"          stats {json.dumps(r.get('statsAfterType') or r.get('stats0'))}")

    if not names:
        if red:
            print("\nthe clean run must be 100%. Red:")
            for n in red:
                print(f"  {n}")
            print(json.dumps(r, indent=2, default=str)[:4000])
            return 1
        print("clean")
        return 0

    bad = 0
    for name in names:
        spec = MOVES[name]
        want = set(spec["clauses"])
        missing = sorted(want - set(red))
        extra = sorted(set(red) - want)
        print(f"\ncontrol {name}: {spec['why']}")
        print(f"  declared {len(want)}, moved {len(red)}")
        if missing:
            print(f"  DID NOT MOVE: {'; '.join(missing)}")
            bad += 1
        if extra:
            print(f"  ALSO MOVED: {'; '.join(extra)}")
            bad += 1
        if not missing and not extra:
            print("  moved exactly its declared subset")
    return 3 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
