#!/usr/bin/env python3
"""M35's GATE: CAN A reader use this operating system with A FINGER?

The bare URL in A phone viewport, with real touch events. No proof page and no query parameter:
`www/index.html` is the product (constraint 283), and what this asks is whether the product works
on the device most readers are holding.

NOT `Input.dispatchMouseEvent`. Every gesture here is `Input.dispatchTouchEvent` with
`Emulation.setTouchEmulationEnabled`, because the whole subject is the translation between the two
and a mouse event would be testing the path that already worked. The one exception is declared
where it occurs.

What it found, before any of M35's code existed (the readings are in MILESTONES.md §M35):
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
# the server, the settle and the screen reader are `bench/m26-desktop`'s, imported and not rewritten
# — the COOP/COEP headers, the process realm's CSP and the RANGED-REQUEST answer have one definition
# and a second copy here would be a world that differs from the product in a way no clause sees.
# `bench/m30-term/` set this precedent.
import probe as m26  # noqa: E402

#: A PHONE, and the numbers are A real one's. 390x844 at dpr 3 is the iPhone 14/15/16 class viewport
#: and the narrowest mainstream device; `mobile=True` sets the initial containing block, which is
#: what makes a layout that cannot fit widen the viewport rather than silently crop
#: (`scripts/cdp.py`'s `emulate_device`).
VIEW_W, VIEW_H, VIEW_DPR = 390, 844, 3

#: A TABLET, and it is the other half of the subject rather than A second opinion.
#:
#: 1024x1366 at dpr 2 is the iPad Pro class viewport: a COARSE primary pointer with a work area wide
#: enough that `mustFillWorkArea` answers false, so windows FLOAT. That is the only device on which
#a
#: resize grip or a caption drag exists at all — a phone's windows are maximized and
#: `.is-maximized .window-grip` is `display: none` — so `src/wm/aero.mjs`'s coarse-pointer grip rule
#: is unreachable from the phone phase and would be scoring a hidden element.
TABLET_W, TABLET_H, TABLET_DPR = 1024, 1366, 2

#: How long A hold is driven for. Half again the 500 ms threshold, so the clause is not scoring the
#: scheduler: a hold driven at exactly the threshold is a coin toss on whether the timer fired.
HOLD_S = 0.9

#: The wcag floor the corner grips MUST clear, read from the module rather than written here.
sys.path.insert(0, str(REPO))


def _const(name: str, rel: str = "src/wm/touch.mjs") -> int:
    """One `export const <name> = <n>;` out of `rel`, by regex.

    `_target_min`'s rule generalised to a second constant rather than copied: a gate carrying its
    own copy of a figure stops testing the product the moment the product's copy changes.

    `rel` IS A PARAMETER BECAUSE THE FIGURES LIVE IN TWO FILES. The pad's own constants are in
    `src/wm/touchpad.mjs`, and a default of `touch.mjs` for all of them refused the run with
    "no longer declares PAD_KEY_PX" — correctly, since that file does not.
    """
    text = (REPO / rel).read_text()
    m = re.search(rf"^export const {re.escape(name)} = (\d+);", text, re.M)
    if not m:
        raise SystemExit(
            f"bench/m35-touch/probe.py is stale as a rig: {rel} no longer declares\n"
            f"  export const {name} = <n>;\n"
            "so a clause cannot read the figure it is about. Fix the anchor, not the clause.")
    return int(m.group(1))


#: What a phone browser's retractable URL bar is worth, in CSS px. Safari's is about this on a
#: 390 px-wide phone. It is the SIZE OF A REFLOW and never a layout figure: nothing is positioned
#: against it, and the clause that uses it only needs the viewport to change by enough that a
#: bottom-anchored element moves.
URL_BAR_PX = 56


def _tap_show_desktop(page, resize_to=None) -> dict:
    """Tap Show desktop, optionally shortening the viewport mid-gesture, and say whether it fired.

    `showDesktops` is the shell's own counter for that button's action, so this reads whether the
    CLICK was delivered rather than whether a press was felt — which is the whole distinction: a
    button that highlights and does nothing has had the press and not the click.
    """
    shows = "(() => (globalThis.INDEX.shell.stats.showDesktops | 0))()"
    where = """(() => {
      const b = document.querySelector('[data-show-desktop="1"]')
      if (!b) return { error: 'no show-desktop button' }
      const r = b.getBoundingClientRect()
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }
    })()"""
    before = page.evaluate(shows)
    aim = page.evaluate(where)
    if aim.get("x") is None:
        return {"error": aim.get("error")}
    touch(page, "touchStart", [{"x": aim["x"], "y": aim["y"]}])
    time.sleep(0.05)
    if resize_to is not None:
        page.emulate_device(width=VIEW_W, height=resize_to, scale_factor=VIEW_DPR, mobile=True)
        time.sleep(0.10)
    touch(page, "touchEnd", [])
    m26.settle(page, 900)
    after = page.evaluate(shows)
    moved = page.evaluate(where)
    if resize_to is not None:
        page.emulate_device(width=VIEW_W, height=VIEW_H, scale_factor=VIEW_DPR, mobile=True)
        m26.settle(page, 600)
    return {"showDesktops": [before, after], "fired": after > before,
            "movedPx": abs((moved.get("y") or aim["y"]) - aim["y"])}


def _slop() -> int:
    """`SLOP_PX` — the DRAG threshold, which is NOT the double-tap distance. Keeping the two apart
    is the whole of what clause 6b asserts."""
    return _const("SLOP_PX")


def _target_min() -> int:
    """`TARGET_MIN_PX` out of `src/wm/touch.mjs`, by regex.

    The number is NOT copied, for `bench/m19-advance/probe.py`'s reason: a gate carrying its own
    copy of a constant stops testing the product the moment the product's copy changes. A regex and
    not an import because this is Python and that is an ES module; it fails loudly if the
    declaration stops being a plain `export const`.
    """
    text = (REPO / "src" / "wm" / "touch.mjs").read_text()
    m = re.search(r"^export const TARGET_MIN_PX = (\d+);", text, re.M)
    if not m:
        raise SystemExit(
            "bench/m35-touch/probe.py is stale as a rig: src/wm/touch.mjs no longer declares\n"
            "  export const TARGET_MIN_PX = <n>;\n"
            "so the grip clause cannot read its own floor. Fix the anchor, not the clause.")
    return int(m.group(1))


#: The four controls, as patches over the real tree, each with the clauses it MUST move and no
#: others. `(path, find, replace)` — and the `find` is asserted present, so a control whose anchor
#: has drifted is a loud failure and never a world that was not served.
PATCHES = {
    # The world that shipped, and it is the one a reader reported rather than one a gate found.
    # Dropping the two floors restores close 48x19, maximize and minimize 29x19 and a tray icon
    # 20x20 (384). The tap clause stays GREEN in this world and that is the point of keeping it
    # beside them: a dispatched tap hits the midpoint of a 19 px box every time.
    "title-boxes-ungrown": (
        "src/wm/aero.mjs",
        "  .aero-desktop .title-box {\n"
        "    min-height: ${TARGET_MIN_AA_PX}px;\n"
        "    min-width: ${TARGET_MIN_AA_PX}px;\n"
        "  }\n"
        "  .aero-desktop .tray-icon {\n"
        "    min-width: ${TARGET_MIN_AA_PX}px;\n"
        "    min-height: ${TARGET_MIN_AA_PX}px;\n"
        "  }",
        "  /* both floors removed by --control title-boxes-ungrown */",
    ),
    # The reader's world, and the two edits are one world: on WebKit a touch-derived press
    # carries no click count, and before this fix nothing else counted either (390).
    "webkit-no-count": (
        ("src/wm/winhost.mjs",
         "  const n = Math.max(own, floor | 0);",
         "  const n = Math.max(0, floor | 0);  // --control webkit-no-count: the engine counts"),
        ("src/wm/winhost.mjs",
         "        entry.tapClicks = taps.count(got.x, got.y, downAt);",
         "        entry.tapClicks = 1;  // --control webkit-no-count: and nor does the finger"),
        # and the caption's own double tap, which is the same defect one layer out: it is dispatched
        # by `wireLongPress` and not by `clickBits`, so the two edits above do not reach it.
        ("src/wm/touch.mjs",
         "      if (taps.count(got.x, got.y, downAt) === 2) {",
         "      if (taps.count(got.x, got.y, downAt) === 0) {  // --control webkit-no-count"),
    ),
    # The shipped world before the double-tap distance was told apart from the drag threshold: one
    # number answered both questions, so two taps had to land inside 8 CSS px of each other.
    # THREE edits and they are ONE world, for `webkit-no-count`'s reason: `src/wm/touch.mjs`'s own
    # `selfTest` runs at module load and refuses a threshold table that disagrees with itself, so
    # the first edit alone does not produce a broken product — it produces a page that never boots,
    # and a FATAL rather than a red clause. The audit earning its keep is the reason the other two
    # edits exist; they are the audit stood down, not the defect widened.
    "tap-slop-is-drag-slop": (
        ("src/wm/touch.mjs",
         "export const DOUBLE_TAP_SLOP_PX = 100;",
         "export const DOUBLE_TAP_SLOP_PX = SLOP_PX;  // --control tap-slop-is-drag-slop"),
        ("src/wm/touch.mjs",
         '  if (hand.count(SLOP_PX + 2, 0, 10) !== 2) {\n'
         '    fail.push("two taps a finger\'s width apart did not double");\n'
         '  }',
         "  // the hand clause stood down by --control tap-slop-is-drag-slop"),
        ("src/wm/touch.mjs",
         "  if (!(DOUBLE_TAP_SLOP_PX > SLOP_PX)) {",
         "  if (false) {  // --control tap-slop-is-drag-slop"),
    ),
    # The world before a hover affordance asked whether hovering exists: `pointerenter` arrives when
    # a finger LANDS, so Aero Peek and the thumbnail run on the way to the click.
    # TWO edits and they are ONE world, for `tap-slop-is-drag-slop`'s reason: `src/wm/touch.mjs`'s
    # `selfTest` refuses a predicate that answers a touchscreen wrongly, so the first edit alone
    # produces a page that never boots — a FATAL rather than a red clause.
    "hover-on-a-finger": (
        ("src/wm/touch.mjs",
         "  if (!mm) return true;\n  return !mm(\"(hover: none)\");",
         "  if (!mm) return true;\n  return true;  // --control hover-on-a-finger"),
        ("src/wm/touch.mjs",
         '  if (hasHover(world({ "(hover: none)": true })) !== false) {\n'
         '    fail.push("a touchscreen was told it can hover");\n'
         '  }',
         "  // the touchscreen clause stood down by --control hover-on-a-finger"),
    ),
    # The world before a floating window was clamped to the WORK AREA: `apply()` is handed the whole
    # desktop, so a window too tall for the work area keeps its last rows under the taskbar.
    "clamp-to-desktop": (
        "src/wm/window.mjs",
        "      : clampBox(this.box, this.workArea()));",
        "      : clampBox(this.box, this.surface()));  // --control clamp-to-desktop",
    ),
    # The tree before the pad existed: the window menu offers no way to raise one, so a phone has no
    # route to a held key at all.
    "no-touch-pad": (
        "src/wm/taskbar.mjs",
        "    if (this.host && typeof this.host.touchPadAvailable === \"function\"\n"
        "        && this.host.touchPadAvailable(entry.id)) {",
        "    if (false) {  // --control no-touch-pad",
    ),
    # The pad is there and its keys do NOT hold: each press is a press and a release in the same
    # turn, which is the instant every OTHER gesture in this shell already is, and is exactly the
    # thing the pad exists to not be. The narrower of the two, and the one that separates "a button
    # was pressed" from "a program was told a key is DOWN".
    "pad-keys-dont-hold": (
        "src/wm/touchpad.mjs",
        "      b.dataset.padDown = \"1\";\n      send(k.key, true);",
        "      b.dataset.padDown = \"1\";\n      send(k.key, true);\n"
        "      send(k.key, false);  // --control pad-keys-dont-hold: a press that lets go at once",
    ),
    # `display` written INLINE on a pad key, which outranks the sheet's `[hidden]` rule — so a key
    # with nowhere to go stays drawn and pressable over the program's picture. Constraint 477's trap
    # in the change that fixed 477, and the world this control restores.
    "pad-key-display-inline": (
        "src/wm/touchpad.mjs",
        "    b.style.cssText = \"position:absolute;box-sizing:border-box;pointer-events:auto;\"\n"
        "      + \"touch-action:none;user-select:none;-webkit-user-select:none\";",
        "    b.style.cssText = \"position:absolute;box-sizing:border-box;pointer-events:auto;\"\n"
        "      + \"touch-action:none;display:grid;place-items:center;\"  // --control\n"
        "      + \"user-select:none;-webkit-user-select:none\";",
    ),
    # A key whose border GROWS its box: laid out at 44 it renders 46, and the gap between two keys of
    # a group comes out 6 against a declared 8.
    "pad-key-content-box": (
        "src/wm/touchpad.mjs",
        "    b.style.cssText = \"position:absolute;box-sizing:border-box;pointer-events:auto;\"",
        "    b.style.cssText = \"position:absolute;pointer-events:auto;\"  // --control",
    ),
    # The down-state as a FLAG and not a set of pointer ids, so a second finger lifting off a key
    # releases it while the first is still down.
    "pad-down-is-a-flag": (
        ("src/wm/touchpad.mjs",
         "      onKeyNow.get(k.id).add(e.pointerId);",
         "      // --control pad-down-is-a-flag: the id is not recorded"),
        ("src/wm/touchpad.mjs",
         "      const on = onKeyNow.get(k.id);\n"
         "      // `e` MAY BE ABSENT: `release` below calls this with no event to force a key up.\n"
         "      if (e && e.pointerId !== undefined) {\n"
         "        if (!on.delete(e.pointerId)) return;\n"
         "      } else {\n"
         "        on.clear();\n"
         "      }\n"
         "      if (on.size) return;",
         "      if (!b.dataset.padDown) return;  // --control pad-down-is-a-flag"),
    ),
    # The shipped world before the page was sized in a unit a phone agrees with: `100vh` alone, so
    # the desktop is as tall as the browser would be WITHOUT its URL bar and the taskbar is below
    # the fold while that bar is up.
    "desktop-is-large-viewport": (
        "www/index.html",
        "  body.live { display: flex; flex-direction: column; height: 100vh; height: 100svh;",
        "  body.live { display: flex; flex-direction: column; height: 100vh;"
        "  /* --control desktop-is-large-viewport */",
    ),
    # The shipped world before a track followed a FINGER rather than a count: both listeners tested
    # the size of the live touch set, so any second contact ended the gesture.
    "second-finger-cancels": (
        ("src/wm/winhost.mjs",
         "      if (track) return;\n"
         "      const t = e.changedTouches[0];\n"
         "      if (!t) return;",
         "      if (e.touches.length !== 1) { clearTimer(); track = null; taps.reset(); return; }\n"
         "      const t = e.touches[0];  // --control second-finger-cancels"),
        ("src/wm/winhost.mjs",
         "      if (!track) return;\n"
         "      // The tracked finger's own sample, or nothing. A move that carries only another"
         " finger is\n"
         "      // another finger's move.\n"
         "      const t = mine(e.changedTouches) || mine(e.touches);\n"
         "      if (!t) return;",
         "      if (!track || e.touches.length !== 1) return;  // --control second-finger-cancels\n"
         "      const t = e.touches[0];"),
    ),
    # The shipped world before `hidden` could hide a frame: the author `display: block` on
    # `.aero-desktop .window` beat the UA sheet's `[hidden] { display: none }`, so a minimized
    # window kept a live box and went on catching every press aimed through it.
    "minimized-stays-hit": (
        "src/wm/aero.mjs",
        ".aero-desktop .window[hidden] { display: none }",
        "/* the frame's own hidden rule removed by --control minimized-stays-hit */",
    ),
    # The SAME engine with the fix in place, which is why this one must move NOTHING.
    "engine-counts-nothing": (
        "src/wm/winhost.mjs",
        "  const n = Math.max(own, floor | 0);",
        "  const n = Math.max(0, floor | 0);  // --control engine-counts-nothing",
    ),
    "no-touch-action": (
        "src/wm/aero.mjs",
        "  touch-action: none;\n  /* POSITIONED, and this is load-bearing",
        "  /* POSITIONED, and this is load-bearing",
    ),
    "helper-takes-the-corner": (
        "src/wm/winhost.mjs",
        ";z-index:1;pointer-events:none\"",
        ";z-index:1\"  // --control helper-takes-the-corner",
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
    # one anchor for both call sites, which is why it patches the function and not the two callers:
    # `src/wm/winhost.mjs` wires the caption and `src/wm/taskbar.mjs` wires the button, and a
    # control that had to name both would be two patches for one world.
    # the superseded stylesheet, which grew the grips INWARD. The size stays and the one outward
    # offset goes, which is exactly the world that shipped (376).
    #
    # It is the n edge and not the corners, measured: the first spelling of this control dropped
    # the `grip-nw`/`grip-ne` offset instead and moved NOTHING -- 25 of 25, with all three declared
    # clauses green. A corner keeps `right: -34px !important`, so `grip-ne` spans x from w-10 to
    # w+34, which is to the RIGHT of a close box sitting at roughly w-50 to w-25. What actually
    # covered Close is the full-width top edge: `grip-n` at `top: 0` is 24 px over a 29 px caption
    # at inline z-index 3, against `.title-buttons`'s 2. A control that patches the wrong rule is
    # a world nobody was in, and only the subset scoring could say so.
    "grips-grow-inward": (
        "src/wm/aero.mjs",
        "  .aero-desktop .window-grip.grip-n {\n"
        "    height: ${TARGET_MIN_AA_PX}px !important;\n"
        "    top: ${-(TARGET_MIN_AA_PX - GRIP_N_PX)}px !important;\n"
        "  }",
        "  .aero-desktop .window-grip.grip-n {\n"
        "    height: ${TARGET_MIN_AA_PX}px !important;\n"
        "  }",
    ),
    # and the tap's UP, REMOVED. The branch goes and the DOWN stays, so a tap still works and only
    # the pairing counter can see the difference (378).
    "no-tap-pair": (
        "src/wm/winhost.mjs",
        "      if (!entry.pointerLive) {",
        "      if (false) {",
    ),
    # the browser's own click left alone. One anchor, and the rest of the lift is untouched, so
    # the jump list still opens and only the second effect comes back (381).
    "no-click-swallow": (
        "src/wm/touch.mjs",
        '    el.addEventListener("click", swallow, true);',
        '    void swallow;',
    ),
    # THE ANCHOR CARRIES `onDouble` BECAUSE THE SIGNATURE DOES. It did not, and this control was
    # therefore DEAD: `served_tree` refused the run with "stale as a rig" rather than scoring it, and
    # it had been refusing since the caption's own double tap gained its parameter (390). A control
    # that cannot be served proves nothing, and a suite that keeps one is a suite reporting a
    # coverage it does not have — so the anchor is fixed rather than the row dropped, which is what
    # `served_tree`'s own refusal message asks for.
    "no-chrome-hold": (
        "src/wm/touch.mjs",
        "export function wireLongPress(el, onHold = null, onDouble = null) {",
        "export function wireLongPress(el, onHold = null, onDouble = null) {"
        " if (el || onHold || onDouble) return () => {};",
    ),
}

#: Every label a clean run scores, as data and deliberately NOT read back from the run.
#:
#: `scripts/check.py`'s `PREFLIGHT_ROWS` is the precedent and the reason: an expectation derived
#: from its subject is one the subject cannot fail. With this list a clause that stops being scored
#: at all -- a branch that returns early, a phase that dies, a label renamed on one side -- is a
#: loud failure instead of a smaller green run, and the absent-label scoring below has something
#: to be absent FROM. Adding or renaming a clause means editing this too, which is the point.
#: The chrome a hand aims at, in CSS px, over the topmost reachable frame (`REACHABLE_FRAMES`).
#: The frames a hand can reach, as a JS fragment both chrome queries splice in. Named for what it
#: excludes, because the exclusion is not recoverable from the test: a `WROLE_DOCK` window is
#: `display: none` by design (`src/wm/aero.mjs`'s `.window.is-dock`), it is first in document order,
#: and its close box therefore measures 0x0 — so a bare `querySelector('.window-close')` reads a
#: hidden frame and a tap at its midpoint lands on the desktop. That is how the first recon of
#: constraint 384 mistook a working product for a broken one. `is-desktop` goes for a different
#: reason: the desktop IS a frame here, with its chrome suppressed (323).
REACHABLE_FRAMES = """[...document.querySelectorAll('.aero-desktop .window')]
    .filter(w => !w.classList.contains('is-desktop')
                 && !w.classList.contains('is-dock')
                 && w.getBoundingClientRect().width > 100)"""


def _frames(js: str) -> str:
    """Splice `REACHABLE_FRAMES` into a query. Applied at the definition rather than at the
    `page.evaluate` call, so no constant in this file is left holding a placeholder."""
    if "__REACHABLE__" not in js:
        raise SystemExit("bench/m35-touch/probe.py is stale as a rig: a chrome query stopped "
                         "asking for __REACHABLE__, so it is selecting frames its own way again.")
    return js.replace("__REACHABLE__", REACHABLE_FRAMES)


CHROME_SIZES = _frames(r"""(() => {
  const vis = __REACHABLE__
  if (!vis.length) return {error: 'no reachable framed window'}
  const top = vis.sort((a, b) => (+getComputedStyle(a).zIndex || 0)
                               - (+getComputedStyle(b).zIndex || 0)).pop()
  const size = (e) => { if (!e) return null
    const r = e.getBoundingClientRect()
    return [Math.round(r.width), Math.round(r.height)] }
  const mid = (e) => { if (!e) return null
    const r = e.getBoundingClientRect()
    return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)] }
  const cl = top.querySelector('.window-close')
  return {caption: size(top.querySelector('.window-title')),
          close: size(cl), closeMid: mid(cl),
          max: size(top.querySelector('.window-max')),
          min: size(top.querySelector('.window-min')),
          tray: size(document.querySelector('.tray-icon')),
          taskBtn: size(document.querySelector('.taskbar .task-btn'))}
})()""")

CLEAN_LABELS = (
    "a title box clears the WCAG minimum",
    "a tray icon clears the WCAG minimum",
    "a tap on the close box closes the window",
    "every window is inside the viewport",
    "the window that did not fit was mapped maximized",
    "a maximized window offers no resize grip",
    "no hover affordance arms on a touchscreen",
    "the desktop is sized to a viewport that holds still",
    "a tap survives nothing moving under it",
    "a reflow under a finger is what loses a tap",
    "a long press raises the shell's context menu",
    "the menu is the process's own rows",
    "a one-finger drag scrolls",
    "a scroll leaks no buttoned moves to the program",
    "a second finger does not end the first one's scroll",
    "a long press then a drag rubber-bands a selection",
    "a double tap still opens a window",
    "the finger counted the double tap itself",
    "a double tap a hand's width apart is still a double",
    "a minimized window takes no press",
    "the window menu offers touch controls",
    "the pad holds three keys at once",
    "the pad releases every key when the fingers lift",
    "a pad key renders the size and spacing it declares",
    "a hidden pad key is really hidden",
    "one key held by two fingers releases on the last of them",
    "a tap on a surface sends its own UP",
    "a tap puts the keyboard in the window",
    "the keyboard helper takes no pixel from the client",
    "a reader can type a command and the shell runs it",
    "a tablet floats its windows",
    "a window too big for the work area is clamped to it",
    "a corner grip is a finger-sized target",
    "an edge grip clears the WCAG minimum",
    "a finger drags a window by its caption",
    "a caption drag moves the window without resizing it",
    "a caption drag moves the window on both axes",
    "a grown grip does not cover the close box",
    "a grown grip leaves the caption draggable",
    "a double tap on the caption toggles maximize",
    "a hold on the caption opens the window menu",
    "the caption's menu is the SHELL's and not a process's",
    "a hold on a taskbar button opens its jump list",
    "a hold on a taskbar button does not also toggle the window",
    "the page reported no errors",
)

MOVES = {
    "webkit-no-count": {
        # The reader's own world and not a gate's finding: on iOS Safari no double tap ever opened
        # an icon, however fast (390). Both counters go, because dropping only the finger's would
        # leave Blink's and this run would stay green -- which is the whole reason the defect
        # shipped.
        "why": "neither the engine nor the finger counts a tap, so a double tap is two singles and "
               "nothing a reader double-taps can open -- the world an iOS reader met",
        # TWO, and no clause about the long press or the scroll is among them: a count is not a
        # gesture, and a control that moved those would mean the floor had been wired into the
        # decision rather than beside it.
        # FOUR. The hand's-width clause joins them because this world removes the COUNTER and not
        # its distance: with neither counter consulted, no spacing doubles. It is declared here as
        # well as under `tap-slop-is-drag-slop` because the two worlds break it for different
        # reasons — not consulted, against consulted-and-refusing — which is the distinction the
        # subset scoring exists to draw.
        "clauses": ["a double tap still opens a window",
                    "the finger counted the double tap itself",
                    "a double tap a hand's width apart is still a double",
                    "a double tap on the caption toggles maximize"],
    },
    "tap-slop-is-drag-slop": {
        # The reader's own world again, and a DIFFERENT cause from `webkit-no-count`: there the
        # counter was not consulted, here it is consulted and refuses. Only the hand's-width clause
        # moves, which is the point of scoring it apart from clause 6 — clause 6 taps 3 px over, a
        # spacing this world still counts, and that is exactly how the defect stayed green.
        "why": "the double-tap distance is the DRAG threshold, so two taps must land inside 8 CSS "
               "px of each other and no hand does -- the world a phone reader met",
        "clauses": ["a double tap a hand's width apart is still a double"],
    },
    "hover-on-a-finger": {
        "why": "every hover affordance is armed on a touchscreen, so a finger landing on a taskbar "
               "button peeks and opens a thumbnail over the button the tap was aimed at -- and "
               "WebKit withholds that first tap as the hover",
        "clauses": ["no hover affordance arms on a touchscreen"],
    },
    "clamp-to-desktop": {
        "why": "a floating window is clamped to the whole desktop instead of to the work area, so "
               "one asking for more height than the work area has keeps its last rows under the "
               "taskbar, where no reader can reach them",
        "clauses": ["a window too big for the work area is clamped to it"],
    },
    "no-touch-pad": {
        "why": "the window menu offers no touch controls, so a phone has no route to a key that "
               "STAYS DOWN -- every gesture src/wm/touch.mjs translates is an instant and the "
               "platform keyboard has no arrows",
        # THREE, ALL RED AND NONE ABSENT, and this declaration said "1 red + 2 absent" first. With
        # no row there is nothing to tap, so the two hold clauses are reached by the phase's `else`
        # branch -- which SCORES them false rather than leaving them unscored. A clause a phase can
        # always reach is red and not absent, and the run said so.
        "clauses": ["the window menu offers touch controls",
                    "the pad holds three keys at once",
                    "the pad releases every key when the fingers lift"],
    },
    "pad-keys-dont-hold": {
        "why": "a pad key is pressed and released in the same turn, so it is the same instant every "
               "other gesture here already is and a program built on held keys receives nothing it "
               "can use",
        # TWO, and this declaration named one first. The release clause moves as well, and it is
        # the SAME cause one step downstream rather than a second defect: the release already
        # happened during the press, so there is none left to count when the fingers lift. The pad
        # still comes up and the menu still offers it, which is what keeps this narrower than
        # `no-touch-pad`.
        "clauses": ["the pad holds three keys at once",
                    "the pad releases every key when the fingers lift"],
    },
    "pad-key-display-inline": {
        "why": "a pad key carries `display` inline, which outranks the sheet's `[hidden]` rule, so "
               "a key with nowhere to go stays drawn and pressable over the program's picture -- "
               "constraint 477's trap inside the change that fixed 477",
        "clauses": ["a hidden pad key is really hidden"],
    },
    "pad-key-content-box": {
        "why": "the skin's 1 px border grows a key's box, so a key laid out at 44 renders 46 and "
               "the gap between two of a group comes out 6 against a declared 8",
        "clauses": ["a pad key renders the size and spacing it declares"],
    },
    "pad-down-is-a-flag": {
        "why": "a key's down-state is a flag and not the set of pointers on it, so a second finger "
               "lifting off a key releases it while the first is still holding it",
        "clauses": ["one key held by two fingers releases on the last of them"],
    },
    "desktop-is-large-viewport": {
        "why": "the page is sized in `vh`, which a phone resolves against the viewport it would "
               "have with the URL bar retracted -- so the desktop is taller than the screen and "
               "the taskbar sits below the fold until the reader scrolls the document",
        "clauses": ["the desktop is sized to a viewport that holds still"],
    },
    "second-finger-cancels": {
        "why": "a track is dropped whenever the live touch set is not exactly one, so a thumb "
               "landing on the glass ends the scroll the other finger is still making -- and only "
               "lifting EVERY finger can begin another",
        "clauses": ["a second finger does not end the first one's scroll"],
    },
    "minimized-stays-hit": {
        # The whole product on a phone, from one missing stylesheet rule. The desktop clauses do
        # NOT move with it, and that is a fact about this suite's order rather than about the
        # defect: every gesture scored before this point is made while nothing is minimized.
        "why": "an author `display: block` beats the UA sheet's `[hidden] { display: none }`, so a "
               "minimized window keeps a live box and swallows every press aimed through it -- and "
               "on a phone it is maximized, so that box is the whole desktop",
        "clauses": ["a minimized window takes no press"],
    },
    "engine-counts-nothing": {
        # A POSITIVE control, and the only one in this file: the same engine with the fix in place.
        # It MUST move nothing. WebKit's behaviour is unreachable from Chrome in every other way --
        # the suite drives Blink, which counts -- so this is the one world here in which the floor
        # is the only thing carrying the gesture, and a green run is the evidence that it does.
        "why": "the engine publishes no click count at all, as WebKit does for every touch-derived "
               "press, and the finger's own count must carry the double tap unaided",
        "clauses": [],
    },
    "no-touch-action": {
        "why": "`touch-action: none` comes off the frame, so the browser claims a one-finger drag "
               "for panning and cancels the pointer stream — constraint 365's world",
        # FIVE, and this declaration has been short TWICE. It first named the caption drag alone
        # and the run reported two more: without the stream the long-press DRAG cannot happen
        # either (so no rubber band), and the pointer suppression never runs because there is no
        # committed scroll to suppress (`touchSuppressed` 0 against 9). Then the caption clauses
        # grew a size half and a both-axes half (376, 382) and the run reported two more again --
        # a drag that moves 2 px of 150 fails every clause with a `>= 100` in it, which is three
        # clauses and not one. Every one of the five is the SAME cause one step downstream, so each
        # time this was an incomplete declaration and not an over-broad control: the distinction
        # the subset scoring exists to draw, and the reason it is scored in both directions.
        "clauses": ["a finger drags a window by its caption",
                    "a caption drag moves the window without resizing it",
                    "a caption drag moves the window on both axes",
                    "a long press then a drag rubber-bands a selection",
                    "a scroll leaks no buttoned moves to the program"],
    },
    "helper-takes-the-corner": {
        # The tree as the critic found it, and it is one CSS pixel: `opacity: 0` keeps an element in
        # hit testing and a positioned `z-index: 1` paints above a static canvas, so the client's
        # own (0,0) belonged to the keyboard helper in every window — for a mouse too (390).
        "why": "`pointer-events: none` comes off the keyboard helper, so the 1x1 px at every "
               "window client's own (0,0) is the textarea and not the content under it",
        # ONE, and the keyboard clause must stay GREEN beside it: the helper is reached by
        # `.focus()` and never by a press, so taking the corner back costs it nothing. A control
        # moving both would mean the helper was focused by being HIT, which it must not be.
        "clauses": ["the keyboard helper takes no pixel from the client"],
    },
    "no-soft-keys": {
        "why": "the on-screen keyboard's helper is never created, so no element in the document is "
               "an editing host and no mobile browser raises a keyboard — constraint 370's world",
        # THE PAD GOES WITH IT, and that is the design rather than a surprise: `setTouchPad`
        # dispatches a real `KeyboardEvent` AT the helper, so that one element is the only route a
        # pad key has into a program. With no helper the pad still comes up and its keys still
        # light — `onKey` returns before the dispatch — so what this world proves is that the pad
        # is not a second key path beside the keyboard's but the same one (482).
        #
        # Two MORE move that this declaration does not name, and both are pre-existing: a run on
        # the tree before this change moves "a title box clears the WCAG minimum" and "the keyboard
        # helper takes no pixel from the client" here too. They are left undeclared because this
        # change did not cause them and declaring them would claim a diagnosis nobody has made.
        "clauses": ["a tap puts the keyboard in the window",
                    "a reader can type a command and the shell runs it",
                    "the pad holds three keys at once",
                    "the pad releases every key when the fingers lift"],
    },
    "title-boxes-ungrown": {
        "why": "the two WCAG floors come off the title boxes and the tray, so the close box goes "
               "back to 48x19 — the world a reader reported, in which the window menu was the "
               "only way left to close a window (384)",
        # TWO and not three: the tap clause must stay GREEN here. A driver aims at a midpoint and
        # cannot miss, so the gesture is not what the floors are about.
        "clauses": ["a title box clears the WCAG minimum",
                    "a tray icon clears the WCAG minimum"],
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
        # three and NOT two, for the reason `src/wm/touch.mjs` gives: the long press is OVERLOADED.
        # A hold is both the context menu and the entry to a press-drag, so a threshold no reader
        # can reach takes the rubber band with it — `touchPresses` 0 and nothing selected. The
        # overload is deliberate and this is what it costs, stated where it can be seen.
        # six and NOT three since the chrome was wired. `wireLongPress` builds a `TouchTrack`
        # with the module's own default, so a threshold no reader can reach takes the caption's
        # window menu and the jump list with it. That is the shared DECISION doing its job — one
        # definition of what a hold is, so one place to break it.
        # and the sixth label is ABSENT rather than red, measured. With no hold wiring nothing
        # cancels the band's `pan-x`, so Chrome claims the touch stream and never acknowledges the
        # `touchStart` -- the run died on the 30 s websocket timeout three times before this was
        # understood. The gesture cannot be delivered, so the clause cannot be scored, so it is
        # declared gone instead of asserted false.
        "clauses": ["a long press raises the shell's context menu",
                    "the menu is the process's own rows",
                    "a long press then a drag rubber-bands a selection",
                    "a hold on the caption opens the window menu",
                    "the caption's menu is the SHELL's and not a process's"],
        "absent": ["a hold on a taskbar button opens its jump list",
                   "a hold on a taskbar button does not also toggle the window"],
    },
    "grips-grow-inward": {
        "why": "the grips grow INWARD, so a `TARGET_MIN_AA_PX` top grip covers a `WIN_CAP_H` "
               "caption at a higher z-index than `.title-buttons` and a press on Close resizes "
               "the window — for a mouse as well as a finger (constraint 376)",
        # THREE, and the one that stays green is the whole reason this control exists. "a finger
        # drags a window by its caption" reads `box[1]`, and an n-edge resize dragged 150 px down
        # moves `y` by 150 exactly as a drag does — so the clause that was supposed to cover the
        # caption is satisfied by the defect. That is why the size clause beside it had to be
        # added, and why the two hit-tests had to be added above it. 375 is the general form.
        # Six red and two absent, and the chain is one cause: a grip over the caption. The close
        # box is covered and the caption is not draggable, which are the two this exists for; the
        # finger caption drag becomes an n-edge RESIZE, so it fails both the size half and the
        # both-axes half; and a hold on the caption lands on the grip rather than on `barEl`, where
        # `wireLongPress` is, so neither window-menu clause can fire.
        #
        # "a finger drags a window by its caption" stays green here, and that is the finding this
        # control was rebuilt around. It reads `moved >= 100`, and an n-edge resize dragged 150 px
        # down moves `y` by 150 exactly as a drag does. The clause meant to cover the caption is
        # satisfied by the defect (375, 376) -- which is why the size clause, the both-axes clause
        # and the two hit-tests had to be added beside it, and why this control is declared as
        # LEAVING it green rather than as moving it.
        #
        # The two band labels go absent for constraint 383's reason. The step from "the caption
        # hold hit a grip" to "the band hold is undeliverable" is observed and NOT explained: the
        # mechanism past the caption was not established, and declaring an absence is not the same
        # as understanding it. It is declared because it was measured, and said to be unexplained
        # because it is.
        "clauses": ["a grown grip does not cover the close box",
                    "a grown grip leaves the caption draggable",
                    "a caption drag moves the window without resizing it",
                    "a caption drag moves the window on both axes",
                    "a hold on the caption opens the window menu",
                    "the caption's menu is the SHELL's and not a process's"],
        "absent": ["a hold on a taskbar button opens its jump list",
                   "a hold on a taskbar button does not also toggle the window"],
    },
    "no-tap-pair": {
        "why": "a tap's UP is never sent, so the kernel holds `{down: true}` after every tap and "
               "`beginDrag` accepts a drag with no press on the screen (constraint 378)",
        # ONE, and its narrowness is the finding. In this world the tap still opens the window,
        # the scroll still scrolls and the menu still menus — every other clause in this file is
        # green, because the defect is a record a program receives and not a pixel anyone sees.
        "clauses": ["a tap on a surface sends its own UP"],
    },
    "no-click-swallow": {
        "why": "the compatibility click a stationary touch delivers after `touchend` is not "
               "cancelled, so a hold on a taskbar button opens its jump list AND minimizes the "
               "window — one finger doing two things (constraint 381)",
        # ONE, and it is the clause that found this. Everything else about the hold is unchanged:
        # the list opens, the counters move, the popup is present. The second effect is the whole
        # defect, so a clause asserting the list opened cannot see it — which is why the "does not
        # also toggle" clause had to exist as a separate claim and was written as a MEASUREMENT
        # rather than an assumption.
        "clauses": ["a hold on a taskbar button does not also toggle the window"],
    },
    "no-chrome-hold": {
        "why": "`wireLongPress` wires nothing, so the caption and the taskbar lose the only route "
               "a finger has to a right press — the world this milestone's own review found, in "
               "which every gesture inside a window body still works (constraint 373)",
        # Two red and two absent, and what stays green is the point. Every clause about a window
        # BODY survives, because `#wireTouch` is a separate wiring on a separate element — which is
        # the claim this control exists to make: the gap was the CHROME's and nothing else.
        #
        # The two band labels are absent and not red because the gesture cannot be delivered at
        # all in this world: nothing cancels `.taskbar-band`'s `pan-x`, so Chrome claims the touch
        # stream and never acknowledges the `touchStart`. The caption is the control for that
        # reading — the same absent wiring there DOES complete, because `.aero-desktop .window` is
        # `touch-action: none` and there is no pan to lose the stream to.
        #
        # "does not also toggle the window" therefore has exactly one world that reddens it, and it
        # is `no-click-swallow`'s: a hold that IS delivered and whose compatibility click is not
        # swallowed. That is the right home for it. It asserts three equalities, and equalities
        # would have survived a world where the hold did nothing, so a control with no hold could
        # never have been its home.
        "clauses": ["a hold on the caption opens the window menu",
                    "the caption's menu is the SHELL's and not a process's"],
        "absent": ["a hold on a taskbar button opens its jump list",
                   "a hold on a taskbar button does not also toggle the window"],
    },
}


def served_tree(names: tuple[str, ...]) -> dict[str, bytes]:
    """The paths this run answers from memory. Patches COMPOSE over one text per file, because two
    of the four land in `src/wm/winhost.mjs` and serving it twice would drop the first."""
    texts: dict[str, str] = {}
    for name in names:
        # A control is ONE world and MAY need more than one edit to build it — `webkit-no-count`
        # drops the engine's click count and the finger's, which are two expressions in one file.
        # The flat form is the common case and is kept flat rather than wrapped at every site.
        edits = PATCHES[name]
        edits = (edits,) if isinstance(edits[0], str) else edits
        for rel, find, replace in edits:
            text = texts.get(rel) or (REPO / rel).read_text()
            if find not in text:
                raise SystemExit(
                    f"bench/m35-touch/probe.py is stale as a rig: {rel} no longer contains\n"
                    f"  {find!r}\n"
                    f"so --control {name} cannot be served. Fix the anchor rather than dropping "
                    "the clause.")
            texts[rel] = text.replace(find, replace, 1)
    served = {f"/{rel}": text.encode() for rel, text in texts.items()}
    # AND THE PRODUCT PAGE IS ALSO REGISTERED UNDER THE URL IT IS ACTUALLY FETCHED BY.
    #
    # `boot` navigates to `/www/` and the server resolves the directory index itself, so an override
    # keyed `/www/index.html` is never consulted and a control patching the page changes nothing a
    # browser reads. MEASURED: `--control desktop-is-large-viewport` reported "moved 0 red" against
    # a declared red, with no anchor error — the patch applied to the TEXT and never to the SERVING.
    # A control that is inert rather than red is the one outcome a negative control may not have, so
    # the alias is added here rather than the clause being trusted.
    if "/www/index.html" in served:
        served["/www/"] = served["/www/index.html"]
    return served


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


def mouse_drag(page, x0, y0, x1, y1, steps=8) -> None:
    """The second declared exception to "touch only", and it is SETUP and never a gesture under
    test: where a window SITS is not this milestone's subject, while what a grown grip COVERS is.

    It exists because the two were entangled and that cost a control its subset. The shell stages
    the terminal 62 px off the right edge of a 1024 px viewport (382), so the finger caption-drag
    was doubling as the step that brought the close box on screen -- and in `no-touch-action`'s
    world, where the browser claims the drag, the rig then refused with "no window has its close
    box inside the viewport" and scored NONE of that control's three declared clauses. A refusal
    was the right answer to an off-screen point and the wrong answer to this question: the grip
    clauses are about a stylesheet, which a mouse can position the subject of without touching the
    translation under test.

    `touch-action` governs touch and not a mouse, so this works in every control's world -- which
    is exactly why it may not be used for anything M35 asserts."""
    page.call("Input.dispatchMouseEvent", type="mousePressed", x=x0, y=y0,
              button="left", buttons=1, clickCount=1)
    for i in range(1, steps + 1):
        page.call("Input.dispatchMouseEvent", type="mouseMoved",
                  x=round(x0 + (x1 - x0) * i / steps), y=round(y0 + (y1 - y0) * i / steps),
                  button="left", buttons=1)
        time.sleep(0.02)
    page.call("Input.dispatchMouseEvent", type="mouseReleased", x=x1, y=y1,
              button="left", buttons=0, clickCount=1)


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


#: What a press at a window CLIENT's own (0,0) would hit. The keyboard helper is 1x1 px at exactly
#: that point, and `opacity: 0` does not take an element out of hit testing — so without
#: `pointer-events: none` that pixel belongs to the helper in every window, for a mouse as well as a
#: finger, and on the desktop it is inside the first icon cell (constraint 390). The point is read
#: off the helper's OWN rect rather than computed from the body's, because the body carries a border
#: and the content corner is not the border-box corner: aiming at the body's (0,0) hits the border
#: and proves nothing.
CLIENT_CORNER = _frames(r"""(() => {
  const all = __REACHABLE__
  if (!all.length) return { error: 'no reachable frame' }
  all.sort((a, b) => (+getComputedStyle(b).zIndex || 0) - (+getComputedStyle(a).zIndex || 0))
  const body = all[0].querySelector('.window-body')
  const sk = body && body.querySelector('.soft-keys')
  if (!sk) return { error: 'the frame has no keyboard helper' }
  const r = sk.getBoundingClientRect()
  const x = Math.round(r.x), y = Math.round(r.y)
  const hit = document.elementFromPoint(x, y)
  return { x, y, box: [x, y, Math.round(r.width), Math.round(r.height)],
           hit: hit ? (hit.className || hit.tagName) : null }
})()""")

STATS = """(() => { const s = globalThis.INDEX.host.stats
  return { pointers: s.pointers, wheels: s.wheels, rightPresses: s.rightPresses,
           menus: s.menus, menuRows: s.menuRows, keys: s.keys, cells: s.cells,
           touchWheels: s.touchWheels|0, touchPresses: s.touchPresses|0,
           touchMenus: s.touchMenus|0, touchSuppressed: s.touchSuppressed|0,
           softKeys: s.softKeys|0, softText: s.softText|0, softFocus: s.softFocus|0,
           /* THE RELEASE COUNTER AND THE PAD'S OWN. This object is an ALLOWLIST, so a field it does
              not name reads as `undefined` on the Python side and every delta over it comes out 0 --
              which is a clause that cannot fail rather than one that passes. Measured: the pad's
              hold clauses reported `releasesAfterLift: 0` with the pad working perfectly, because
              `keyReleases` was never in here. */
           keyReleases: s.keyReleases|0, touchPadsOn: s.touchPadsOn|0,
           touchPadsOff: s.touchPadsOff|0, touchPadKeys: s.touchPadKeys|0,
           touchCaptionMenus: s.touchCaptionMenus|0, tapPairs: s.tapPairs|0,
           touchTaps: s.touchTaps|0, touchDoubles: s.touchDoubles|0,
           touchCaptionDoubles: s.touchCaptionDoubles|0,
           fillAsks: s.fillAsks|0 } })()"""

# the shell's own counters, read separately because they belong to a different object: the Taskbar
# is `report.shell` and the frames are `report.host`. `touchJumpOpens` is a SUBSET of `jumpOpens`,
# so a clause about a MOUSE opening a jump list must subtract it (constraint 367's rule).
# A missing shell is A rig failure and says so. `stageDesktop` sets `report.shell` only when it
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

# what is actually under A POINT, which is the only honest way to ask whether a reader can hit a
# control. A size cannot answer it: every grip-size clause in this file was green while the grown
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
# A window whose close box is actually on the screen, and the count of the ones skipped.
#
# the first version took the first floating window and failed for A reason that was NOT its
# SUBJECT. On a 1024 px tablet a cascaded window sat at x=461 with w=640, so its close box spanned
# x 1049-1097 and `elementFromPoint` answered null for a point outside the viewport. That is
# `clampBox`'s documented behaviour and not a defect: both of its bounds are on the LEFT edge, so a
# window may hang off the right as long as `MIN_VISIBLE` px of title bar stay grabbable, and a
# desktop browser narrowed to 1024 px does exactly the same. A clause about GRIPS must not go red
# over window placement, so the window is chosen rather than taken (376, and `skipped` is the
# reading that says the choice was needed).
CHROME_POINTS = _frames(r"""(() => {
  const all = __REACHABLE__
  const onScreen = (w) => {
    const c = w.querySelector('.window-close')
    if (!c) return false
    const r = c.getBoundingClientRect()
    return r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight
  }
  const win = all.find(onScreen)
  if (!win) {
    return { error: 'no window has its close box inside the viewport',
             candidates: all.length,
             boxes: all.map(w => { const r = w.getBoundingClientRect()
               return [Math.round(r.x), Math.round(r.y),
                       Math.round(r.width), Math.round(r.height)] }),
             viewport: [innerWidth, innerHeight] }
  }
  const out = {}
  const close = win.querySelector('.window-close')
  if (close) { const r = close.getBoundingClientRect()
    out.close = [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)] }
  const bar = win.querySelector('.window-title')
  if (bar) { const r = bar.getBoundingClientRect()
    out.bar = [Math.round(r.x + Math.min(r.width, 160) / 2), Math.round(r.y + r.height / 2)] }
  const r = win.getBoundingClientRect()
  out.box = [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]
  out.skipped = all.indexOf(win)
  out.candidates = all.length
  out.viewport = [innerWidth, innerHeight]
  return out
})()""")

#: A caption point that really drags, found by HIT-TESTING and not by arithmetic.
#:
#: `mouse_drag`'s first spelling aimed at the title bar's vertical centre, and in
#: `grips-grow-inward`'s world that RESIZED the window instead of moving it: measured, the box went
#: from [461, 55, 640, 400] to [461, 230, 640, 210] -- `y` down 175 and `h` down 190, which is an
#: n-edge resize and not a drag. That is the defect the control exists to reproduce defeating the
#: setup step that was supposed to be independent of it, so the rig then refused and scored none of
#: the three declared clauses.
#:
#: So walk up from the caption's bottom edge and return the first point whose topmost element is
#: not a grip. `WIN_CAP_H` is 29 and `TARGET_MIN_AA_PX` is 24, so a clear band exists in both
#: worlds -- but spelling that as `bottom - 3` would be a third copy of two constants and a claim
#: about a stacking order, where `elementFromPoint` is the question itself. If the caption is
#: wholly covered this answers an error and the caller refuses, which is the right outcome: a
#: window that cannot be dragged by any part of its title bar is a finding and not a setup step.
DRAG_HANDLE = r"""(() => {
  /* The POINT must be on screen and the BAR need not be, which is the opposite of the test this
     first carried. `r.right <= innerWidth` rejected the only candidate every time: the window
     that needs repositioning is, by definition, the one hanging off the edge, so requiring its
     whole title bar to be inside the viewport excluded the subject and answered "no on-screen
     window title bar" over a bar whose left two thirds were perfectly visible. Measured: the box
     was [446, 55, 640, 400] on a 1024 px viewport and no reposition was attempted at all. */
  const bars = [...document.querySelectorAll('.aero-desktop .window .window-title')]
    .filter(b => { const r = b.getBoundingClientRect()
      return r.width > 40 && r.y >= 0 && r.bottom <= innerHeight && r.x < innerWidth - 8 })
  if (!bars.length) return { error: 'no window title bar with a point inside the viewport' }
  const tried = []
  for (const bar of bars) {
    const r = bar.getBoundingClientRect()
    // clamped, because the midpoint of a bar hanging off the right edge is off it too
    const x = Math.min(Math.round(r.x + Math.min(r.width, 160) / 2), innerWidth - 8)
    for (let dy = 2; dy <= Math.max(2, Math.round(r.height) - 1); dy += 1) {
      const y = Math.round(r.bottom) - dy
      const el = document.elementFromPoint(x, y)
      if (!el) continue
      if (el.classList && el.classList.contains('window-grip')) {
        tried.push([x, y, 'grip ' + (el.dataset.grip || '?')]); continue
      }
      return { x, y, on: el.className || el.tagName, rejected: tried }
    }
  }
  return { error: 'every caption point is covered by a resize grip', rejected: tried }
})()"""

#: The caption a finger can reach, as a JS fragment every caption query splices in. ONE rule,
#: because a clause that aims at one frame and reads the state of another is a clause about nothing
#: — which is what the first version of `MAXED` was, reading the first frame in document order
#: while `TITLE_AIM` drove the first ON-SCREEN caption. `__TITLE__` is bound to the element.
TITLE_PICK = """[...document.querySelectorAll('.window-title')].find(b => {
    const r = b.getBoundingClientRect()
    return r.width > 40 && r.x >= 0 && r.y >= 0 && r.x < innerWidth && r.y < innerHeight
  })"""


def _title(js: str) -> str:
    """Splice `TITLE_PICK` in. Refuses a query that stopped asking, `_frames`' own rule."""
    if "__TITLE__" not in js:
        raise SystemExit("bench/m35-touch/probe.py is stale as a rig: a caption query stopped "
                         "asking for __TITLE__, so two clauses can aim at two different frames.")
    return js.replace("__TITLE__", TITLE_PICK)


TITLE_AIM = _title(r"""(() => {
  const b = __TITLE__
  if (!b) return { error: 'no on-screen window caption' }
  const r = b.getBoundingClientRect()
  return { x: Math.round(r.x + Math.min(r.width, 160) / 2), y: Math.round(r.y + r.height / 2) }
})()""")

TERM_AIM = """(() => {
  const e = document.querySelector('.terminal')
  if (!e) return { error: 'no .terminal in the document' }
  const r = e.getBoundingClientRect()
  if (!(r.width > 20) || !(r.height > 20)) return { error: 'the terminal has no measurable box' }
  return { x: Math.round(r.x + Math.min(r.width, innerWidth - r.x) / 2),
           y: Math.round(r.y + r.height / 2) }
})()"""

#: IS THE DESKTOP SIZED TO THE VIEWPORT THE READER CAN SEE, OR TO THE ONE THE BROWSER WOULD HAVE?
#:
#: A mobile browser resolves `vh` against the LARGE viewport — the height it would have with the URL
#: bar retracted — so `height: 100vh` makes the page TALLER than the visible area while that bar is
#: on screen. The desktop is the page and the taskbar is its last row, so the surplus falls off the
#: BOTTOM and the tray and the clock sit below the fold, on a surface whose own rule is that the
#: desktop IS the viewport. `100svh` is the viewport with every dynamic toolbar SHOWN, and it
#: does not change when they retract -- which `100dvh` does, losing a tap to the reflow (488).
#:
#: WHAT THIS ASSERTS IS THE DECLARATION AND NOT THE PIXELS, AND THAT IS A LIMIT OF THE RIG RATHER
#: THAN A CHOICE. `Emulation.setDeviceMetricsOverride` models no retractable URL bar, so in THIS
#: harness the large, small and dynamic viewports are all one number and a clause reading geometry
#: would be green in the broken world too — the vacuous pass `CLAUDE.md`'s harness-honesty rule
#: forbids. So the mechanism is read instead, and it is read off the CSSOM rather than off the file:
#: a rule the browser did not parse is not a rule, and `--control desktop-is-large-viewport` is what
#: shows this can go red. The pixels want a real handset.
#:
#: `cssText` carries ONE `height`, because the CSSOM collapses a duplicated property to the winner.
#: That is the reading wanted: the winner is the `svh` line in the fixed world and the `vh` line in
#: the broken one.
DESKTOP_VIEWPORT_UNIT = """(() => {
  for (const sheet of document.styleSheets) {
    let rules
    try { rules = sheet.cssRules } catch (e) { continue }
    if (!rules) continue
    for (const rule of rules) {
      if (!rule.selectorText || rule.selectorText.trim() !== 'body.live') continue
      const h = rule.style.getPropertyValue('height')
      return { found: true, height: h,
               /* `svh` AND NOT `dvh`. Both fit the screen; only the SMALL viewport holds still when
                  a dynamic toolbar retracts, and a page that reflows under a finger loses the tap
                  (constraint 488). So `dynamic` being true is now a FAILURE and is read as one. */
               stable: h.includes('svh'), dynamic: h.includes('dvh'),
               bodyPx: Math.round(document.body.getBoundingClientRect().height),
               innerH: innerHeight }
    }
  }
  return { found: false }
})()"""

#: MAXIMIZE THE TERMINAL AND SAY WHAT IT WAS, so a clause can aim at its caption and hand the state
#: back. `WST_MAX` and not `WST_NORMAL` for `MINIMIZED_EATS_PRESS`' reason: on a phone it is the one
#: state that certainly has a box.
RAISE_TERM = """(() => {
  const h = globalThis.INDEX.host
  for (const f of h.frames.values()) {
    if (!String(f.prog || '').endsWith('term.mjs')) continue
    const was = f.state
    h.askState(f.id, 2)
    return new Promise((done) => setTimeout(() => done({ id: f.id, was }), 500))
  }
  return { error: 'no terminal frame' }
})()"""

#: PUT ONE FRAME'S SHOW STATE BACK, given what `RAISE_TERM` answered.
RESTORE_TERM = """((was) => {
  if (!was || was.id === undefined) return 'nothing to restore'
  globalThis.INDEX.host.askState(was.id, was.was)
  return new Promise((done) => setTimeout(() => done(was.was), 500))
})"""

#: THE TERMINAL'S CAPTION, which is the one piece of chrome a hold raises the SHELL's window menu
#: from. 40 px in from its left edge, clear of the three title buttons at the other end.
TERM_CAPTION = """(() => {
  for (const f of globalThis.INDEX.host.frames.values()) {
    if (!String(f.prog || '').endsWith('term.mjs')) continue
    const r = f.win.barEl.getBoundingClientRect()
    if (!(r.width > 0) || !(r.height > 0)) return { error: 'the caption has no box' }
    return { x: Math.round(r.x + 40), y: Math.round(r.y + r.height / 2), win: f.id }
  }
  return { error: 'no terminal frame' }
})()"""

#: The WINDOW menu's rows by verb, read off the real popup. `data-win-menu` and not the label: a
#: label is prose and a verb is what the row DOES, so a clause keyed on the verb survives a rewording.
WIN_MENU_ROWS = """(() => {
  const p = document.querySelector('.shell-popup[data-popup="window"]')
  if (!p || p.hidden) return { open: false }
  return { open: true,
    rows: [...p.querySelectorAll('[data-win-menu]')].map((r) => r.dataset.winMenu) }
})()"""

#: Where to tap for the touch-controls row, or nothing when it is not offered.
PAD_MENU_AIM = """(() => {
  const row = document.querySelector('[data-win-menu="touch-pad"]')
  if (!row) return { error: 'no touch-pad row' }
  const r = row.getBoundingClientRect()
  if (!(r.width > 0) || !(r.height > 0)) return { error: 'the row has no box' }
  return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2),
           label: row.textContent.trim() }
})()"""

#: The pad as it stands: which keys are placed, where, how big, and which are DOWN.
#:
#: `data-pad-down` is the module's own mark, set on `pointerdown` and removed on every release path
#: it wires, so the attribute and the key's held state cannot drift apart. A hidden key is excluded
#: because a key with nowhere to go is hidden rather than left at its last position.
PAD_STATE = """(() => {
  const el = document.querySelector('[data-touch-pad="1"]')
  if (!el) return { present: false }
  return { present: true, declared: el.dataset.padKeys,
    keys: [...el.querySelectorAll('[data-pad-key]')].filter((k) => !k.hidden).map((k) => {
      const r = k.getBoundingClientRect()
      return { id: k.dataset.padKey, down: Boolean(k.dataset.padDown),
               x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2),
               side: Math.round(r.width) } }) }
})()"""

#: DOES A FINGER LANDING ON A TASKBAR BUTTON RAISE A HOVER AFFORDANCE?
#:
#: `pointerenter` arrives when a finger LANDS, so a hover handler runs on the way to the click. The
#: thumbnail one opens a popup OVER the button the tap was aimed at, and WebKit withholds a first tap
#: that mutates the DOM — treating it as the hover — so the reader must tap twice. Reported from an
#: iPhone: "a press is a hover because I'm still unable to use buttons".
#:
#: DISPATCHED AS A POINTER EVENT AND NOT AS A TOUCH, which is the one place in this file that is
#: right: the subject is what a `pointerenter` LISTENER does, and on this engine a driven touch does
#: not produce one at the moment a real finger does. What is asserted is that the listener is not
#: THERE — `peeks` and `thumbs` are the shell's own counters for the two affordances, so a run where
#: they do not move is a run where nothing armed.
HOVER_AFFORDANCES = """(() => {
  const sh = globalThis.INDEX.shell
  if (!sh || !sh.stats) return { error: 'no shell' }
  const before = { peeks: sh.stats.peeks | 0, thumbOpens: sh.stats.thumbOpens | 0 }
  const show = document.querySelector('[data-show-desktop="1"]')
  const btn = document.querySelector('.task-btn')
  if (!show || !btn) return { error: 'no taskbar chrome to aim at' }
  for (const el of [show, btn]) {
    el.dispatchEvent(new PointerEvent('pointerenter',
      { bubbles: false, composed: true, pointerType: 'touch', isPrimary: true, pointerId: 1 }))
  }
  return new Promise((done) => setTimeout(() => done({
    ok: true, before,
    after: { peeks: sh.stats.peeks | 0, thumbOpens: sh.stats.thumbOpens | 0 },
    noHover: matchMedia('(hover: none)').matches,
    popupOpen: !document.querySelector('.shell-popup').hidden,
  }), 900))
})()"""

#: ASK A FLOATING WINDOW FOR MORE THAN THE WORK AREA, AND SEE WHAT IT IS GIVEN.
#:
#: `box` is what a window asked for and `placed` is what the clamp settled on — `Win.apply` is the
#: only writer of the second and never touches the first, which is why this can set one, re-run
#: `apply()`, read the other, and put the ask back.
#:
#: `clampedToDesktop` IS THE READING THAT SEPARATES THE TWO WORLDS. A window clamped to the DESKTOP
#: is as tall as the desktop, which on a shell with a bottom bar is taller than the work area; one
#: clamped to the WORK AREA is exactly the work area's height. Asserting "inside the work area"
#: alone would be satisfied by a window that happened to be small, so the height is asserted too.
OVERSIZED_ASK = """(() => {
  const h = globalThis.INDEX.host
  const wa = h.workArea()
  const s = h.into.getBoundingClientRect()
  const desktop = { w: Math.round(s.width), h: Math.round(s.height) }
  if (!(desktop.h > wa.h)) {
    return { error: 'the shell reserves no strip, so this phase cannot tell the two apart',
             workArea: wa, desktop }
  }
  for (const f of h.frames.values()) {
    if (f.role !== 0 || !f.win) continue
    const was = { ...f.win.box }
    f.win.box = { x: wa.x, y: wa.y, w: desktop.w + 500, h: desktop.h + 500 }
    f.win.apply()
    const p = { ...f.win.placed }
    f.win.box = was
    f.win.apply()
    return new Promise((done) => setTimeout(() => done({
      ok: true, id: f.id, workArea: wa, desktop, placed: [p.x, p.y, p.w, p.h],
      rightOver: (p.x + p.w) - (wa.x + wa.w),
      bottomOver: (p.y + p.h) - (wa.y + wa.h),
      clampedToDesktop: p.h === desktop.h,
    }), 300))
  }
  return { error: 'no floating window to ask', workArea: wa, desktop }
})()"""

#: EVERY CLAUSE THAT NEEDS THE PAD ON THE SCREEN, named once.
#:
#: The phase scores all of them false wherever it cannot reach the pad — a window with no caption to
#: hold, a menu with no row. Listed rather than repeated at each `else`, because a clause added to
#: one branch and forgotten in the other is a clause that silently stops being scored, which is what
#: `CLEAN_LABELS` exists to catch and what this spares it.
PAD_CLAUSES = (
    "the pad holds three keys at once",
    "the pad releases every key when the fingers lift",
    "a pad key renders the size and spacing it declares",
    "a hidden pad key is really hidden",
    "one key held by two fingers releases on the last of them",
)

#: A PAD KEY'S RENDERED BOX AND THE RENDERED GAP BETWEEN TWO OF ONE GROUP.
#:
#: `getBoundingClientRect` and not the inline `width`, because the question is what a finger meets:
#: a border grows the box unless `box-sizing` says otherwise, and that is the difference this reads.
#: The gap is taken between `up` and `down`, which are one lane apart in the same group.
PAD_RENDERED_GEOM = """(() => {
  const el = document.querySelector('[data-touch-pad="1"]')
  if (!el) return { error: 'no pad' }
  const box = (id) => {
    const k = el.querySelector(`[data-pad-key="${id}"]`)
    if (!k || k.hidden) return null
    const r = k.getBoundingClientRect()
    return { y: r.y, side: Math.round(r.width), tall: Math.round(r.height) }
  }
  const up = box('up')
  const down = box('down')
  if (!up || !down) return { error: 'the d-pad is not laid out' }
  if (up.side !== up.tall) return { error: `a key is ${up.side}x${up.tall} and not square` }
  return { side: up.side, gap: Math.round(down.y - (up.y + up.side)) }
})()"""

#: DOES THE `hidden` ATTRIBUTE ACTUALLY HIDE A PAD KEY?
#:
#: An EXPERIMENT on the real element in the real document, because the question is about declaration
#: precedence and nothing short of a computed style answers it: an inline `display` outranks every
#: stylesheet rule, so a key carrying one is drawn and pressable however the attribute is set. The
#: attribute is put back exactly as it was found — a clause may not leave a key hidden for the ones
#: after it.
PAD_HIDDEN_WORKS = """(() => {
  const k = document.querySelector('[data-pad-key]')
  if (!k) return { error: 'no pad key' }
  const was = k.hasAttribute('hidden')
  const shownDisplay = getComputedStyle(k).display
  k.hidden = true
  const hiddenDisplay = getComputedStyle(k).display
  if (!was) k.removeAttribute('hidden')
  return { shownDisplay, hiddenDisplay, restored: k.hasAttribute('hidden') === was,
           inlineHasDisplay: /(^|;)\\s*display\\s*:/.test(k.getAttribute('style') || '') }
})()"""

#: BARE THE DESKTOP, AND SAY WHAT THAT COST: `[[id, state], ...]` for every frame moved.
#:
#: NOT A `Show desktop` TAP, and that is the whole reason it exists. Show desktop is a TOGGLE, so a
#: clause that pressed it to reach the desktop flipped the minimize parity of every clause after it
#: — and the parity then differed between control worlds, because whether a window was open at that
#: point depended on whether the clause before had opened one. Measured: one extra toggle inserted
#: here took two later clauses red and four ABSENT under `--control webkit-no-count`, a world whose
#: subject is the click count and not the taskbar. `askState(WST_MIN)` is idempotent, so this says
#: what it does whatever it finds.
#:
#: The desktop is excluded by ROLE: `WROLE_DESKTOP` never minimizes, and asking it to would be
#: asking for a state it cannot hold.
BARE_DESKTOP = """(() => {
  const h = globalThis.INDEX.host
  const WST_MIN = 1, WROLE_DESKTOP = 1
  const was = []
  for (const f of h.frames.values()) {
    if (f.role === WROLE_DESKTOP) continue
    was.push([f.id, f.state])
    h.askState(f.id, WST_MIN)
  }
  return new Promise((done) => setTimeout(() => done(was), 500))
})()"""

#: EVERY FRAME'S SHOW STATE, taken WITHOUT changing one: `[[id, state], ...]`.
#:
#: `BARE_DESKTOP` captures the same list and minimizes as it goes, which is what most clauses want.
#: A clause that presses Show desktop needs the capture and NOT the minimize, because the press is
#: the thing under test.
SHOW_STATES = """(() => [...globalThis.INDEX.host.frames.values()]
  .filter((f) => f.role !== 1)
  .map((f) => [f.id, f.state]))()"""

#: PUT THE SHOW STATES BACK, given what `BARE_DESKTOP` or `SHOW_STATES` returned. One definition,
#: because a clause that moves the show states and does not hand them back is a clause the next one
#: inherits.
RESTORE_STATES = """((was) => {
  const h = globalThis.INDEX.host
  for (const [id, state] of was) h.askState(id, state)
  return new Promise((done) => setTimeout(() => done(was.length), 500))
})"""

#: DOES A MINIMIZED WINDOW STILL CATCH A PRESS AIMED THROUGH IT?
#:
#: Minimizes every frame that is not the desktop, then asks `document.elementFromPoint` at the
#: middle of each one's LAST box whether that frame is still what a finger would land on. `eaten` is
#: how many answered yes, and the fixed world's answer is 0.
#:
#: THE BOX IS READ BEFORE THE MINIMIZE and the hit test is made after, because a frame that really
#: has gone has no box to aim at afterwards — so a reading taken only after the fact cannot tell
#: "it moved out of the way" from "there was never anything there". The desktop is excluded by ROLE
#: and not by position: `WROLE_DESKTOP` never minimizes, and asking it to would be asking for a
#: state it cannot hold.
#:
#: `state`, `hidden` and `display` ride along as the diagnosis rather than as the assertion. The
#: clause is about the hit test; these say WHY it failed when it does.
MINIMIZED_EATS_PRESS = """(() => {
  const h = globalThis.INDEX.host
  const WST_MIN = 1, WST_MAX = 2, WROLE_DESKTOP = 1
  const wait = (ms) => new Promise((go) => setTimeout(go, ms))
  const subjects = () => [...h.frames.values()].filter((f) => f.role !== WROLE_DESKTOP
    && f.win && f.win.el)
  return (async () => {
    /* EVERY FRAME'S STATE ON THE WAY IN, so this clause can both set up its own world and hand the
     * screen back exactly as it found it. Both halves were learned the hard way: reading the boxes
     * as found meant a world where an earlier clause had minimized everything had no box to aim at
     * (`asked` 0, failed by the vacuity guard for a reason that is not this clause's subject), and
     * handing back WST_NORMAL instead of the state each frame HELD un-maximized a phone's windows
     * and took four clauses three sections later ABSENT. */
    const was = new Map()
    for (const f of subjects()) was.set(f.id, f.state)
    /* MAXIMIZED TO MEASURE, and it is the one state that has a box on BOTH devices this suite
     * drives: a phone's windows are maximized already and a tablet's floating window has a box
     * either way, while WST_NORMAL on a phone is a frame the layout never sized for the screen. */
    for (const f of subjects()) h.askState(f.id, WST_MAX)
    await wait(500)
    const aims = []
    for (const f of subjects()) {
      const el = f.win.el
      const r = el.getBoundingClientRect()
      if (!(r.width > 0) || !(r.height > 0)) continue
      aims.push({ id: f.id, el,
        x: Math.max(0, Math.min(innerWidth - 1, Math.round(r.x + r.width / 2))),
        y: Math.max(0, Math.min(innerHeight - 1, Math.round(r.y + r.height / 2))) })
    }
    for (const a of aims) h.askState(a.id, WST_MIN)
    await wait(500)
    const rows = []
    for (const a of aims) {
      const f = h.get(a.id)
      const hit = document.elementFromPoint(a.x, a.y)
      rows.push({ id: a.id, at: [a.x, a.y],
        state: f ? f.state : null,
        hidden: a.el.hasAttribute('hidden'),
        display: getComputedStyle(a.el).display,
        stillHit: Boolean(hit && a.el.contains(hit)) })
    }
    /* A frame that refused to minimize is not evidence either way about hiding, so it is reported
     * and excluded: what is asserted is that a frame which IS minimized takes no press. */
    const min = rows.filter((q) => q.state === WST_MIN)
    /* AND THE SCREEN IS PUT BACK TO THE STATE IT WAS IN, because the clauses after this one are
     * not about minimizing. The shared-state class docs/PRACTICES.md P11 records. */
    for (const [id, state] of was) h.askState(id, state)
    await wait(500)
    return { asked: min.length, restored: aims.length, rows,
             was: [...was], eaten: min.filter((q) => q.stillHit).length }
  })()
})()"""

SHOW_DESKTOP = """(() => {
  const b = document.querySelector('[data-show-desktop="1"]')
  if (!b) return { error: 'no Show desktop button in the taskbar' }
  const r = b.getBoundingClientRect()
  if (!(r.width > 0) || !(r.height > 0)) return { error: 'Show desktop has no box' }
  return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }
})()"""

#: The taskbar button for A given program, by the window ids it carries.
#:
#: `data-wins` and NOT the label. `src/wm/taskbar.mjs` writes the grouped window ids onto the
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

#: A point on the desktop's own paper that nothing else covers.
#:
#: `elementFromPoint` and NOT the desktop's RECT. On a phone every normal window is maximized, so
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

#: Whether the frame `TITLE_AIM` aims at is maximized — the SAME frame, through
#: `TITLE_PICK` — read off the class the shell itself toggles
#: (`Win.#applyState`). The class and not the geometry: a floating window dragged to fill the work
#: area has the same box and is not maximized, so a box comparison would score a drag as a toggle.
MAXED = _title(r"""(() => {
  const b = __TITLE__
  const w = b && b.closest('.window')
  return w ? w.classList.contains('is-maximized') : null
})()""")

POPUP = """(() => {
  const p = document.querySelector('.shell-popup')
  if (!p) return { present: false }
  const r = p.getBoundingClientRect()
  return { present: true, text: p.innerText.split('\\n').map(s => s.trim()).filter(Boolean),
           box: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] }
})()"""

#: Text the way A software keyboard sends it, and this is the declared exception to "touch only".
#:
#: `beforeinput` and NOT `Input.dispatchKeyEvent`. A physical key would exercise the `keydown`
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
    """the phone. Every window maximized, one at a time, and the taskbar is the way between them.

    The order is forced and is NOT A CONVENIENCE. On a phone the terminal covers the desktop, so
    the desktop's own gestures are unreachable until Show desktop minimizes it — and the double tap
    opens a `files` window that covers it again, so it comes last among them. Then the terminal is
    raised from the taskbar to be typed into. A gate that aimed at fixed coordinates would be
    pressing whatever happened to be on top, which is what the first draft of this file did: five
    clauses red and every one of them a gesture delivered to the wrong window.
    """
    r = out["readings"]
    c = out["clauses"]

    # ---- 1. The layout. Nothing off the screen, and what did not fit was mapped maximized.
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
    # AND A maximized window has no grips, which is Windows 7's own rule and the reason the finger
    # target is a TABLET clause and not a phone one: the resize gesture does not exist here.
    grips = page.evaluate(GRIPS)
    r["phoneGrips"] = grips
    c["a maximized window offers no resize grip"] = (
        isinstance(grips, dict) and not grips.get("error")
        and all(w * h == 0 for w, h in grips.values()))

    # ---- 1c. A REFLOW BETWEEN THE TWO TOUCH EVENTS LOSES THE TAP, which is the mechanism behind
    #          the unit above and the half of it this rig CAN measure. `svh` vs `dvh` is unreachable
    #          here — the emulator models no retractable toolbar, so all three viewport units are one
    #          number — but what a mid-gesture reflow COSTS is not, and it is the reason `dvh` was
    #          wrong: on iOS the URL bar comes and goes when a finger touches near the bottom of the
    #          screen, which is exactly where the taskbar is.
    #
    #          DRIVEN BY RESIZING THE VIEWPORT between `touchStart` and `touchEnd`, which is the same
    #          reflow by a different cause, and scored against a CONTROL TAP that does fire — or the
    #          clause would pass on a button that never worked. The viewport is put back afterwards.
    #          AND THE SHOW STATES ARE PUT BACK. Show desktop is a TOGGLE and this presses it twice,
    #          of which exactly one press lands — so without this the phase continues with everything
    #          minimized and the scroll, the band and the two-finger clauses are all scored against a
    #          desktop that is not there. Measured: four of them went red the first time this section
    #          ran. docs/PRACTICES.md P11's class, for the third time in this file.
    held = page.evaluate(SHOW_STATES)
    before_fired = _tap_show_desktop(page, resize_to=None)
    after_fired = _tap_show_desktop(page, resize_to=VIEW_H - URL_BAR_PX)
    page.evaluate(f"({RESTORE_STATES})({json.dumps(held)})", await_promise=True)
    r["reflowTap"] = {"plain": before_fired, "reflowed": after_fired}
    c["a tap survives nothing moving under it"] = before_fired.get("fired") is True
    c["a reflow under a finger is what loses a tap"] = (
        after_fired.get("fired") is False
        and after_fired.get("movedPx", 0) > 0)

    # ---- 1a. NO HOVER AFFORDANCE ARMS ON A DEVICE THAT CANNOT HOVER. See `HOVER_AFFORDANCES`:
    #          `pointerenter` arrives when a finger lands, so Aero Peek and the window thumbnail ran
    #          on the way to the click, and WebKit withholds a first tap that mutates the DOM as the
    #          hover — which is why a reader on an iPhone could see buttons light up and not use them.
    #          `(hover: none)` is asserted too, or this clause is about a device that CAN hover and
    #          passes for the wrong reason.
    hov = page.evaluate(HOVER_AFFORDANCES, await_promise=True)
    r["hoverAffordances"] = hov
    c["no hover affordance arms on a touchscreen"] = (
        hov.get("ok") is True and hov.get("noHover") is True
        and hov.get("after") == hov.get("before") and hov.get("popupOpen") is False)

    # ---- 1b. The taskbar must be ON the screen, which is a question about the UNIT the page is
    #          sized in. See `DESKTOP_VIEWPORT_UNIT` for what this can and cannot reach.
    unit = page.evaluate(DESKTOP_VIEWPORT_UNIT)
    r["viewportUnit"] = unit
    c["the desktop is sized to a viewport that holds still"] = (
        unit.get("found") is True and unit.get("stable") is True
        and unit.get("dynamic") is not True)

    # ---- 2. Show desktop, which is how a phone reaches the desktop at all.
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

    # ---- 3. The long press. A right press, and the menu is the PROCESS's rows.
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
        # the rows are the process's and NOT the page's, which is D39's own division and the thing a
        # hard-coded menu would satisfy. `menus`/`menuRows` are the KERNEL's count of a `win_menu`
        # call, so a popup with no `win_menu` behind it fails here while still being present above.
        c["the menu is the process's own rows"] = (
            s1["menus"] > s0["menus"] and s1["menuRows"] > 0 and bool(popup.get("text")))
        page.press("Escape")
        m26.settle(page, 400)
    else:
        c["a long press raises the shell's context menu"] = False
        c["the menu is the process's own rows"] = False

    # ---- 4. The one-finger scroll, and the stray moves it must NOT leak.
    if paper.get("x") is not None:
        s0 = page.evaluate(STATS)
        swipe(page, paper["x"], paper["y"], paper["x"], max(paper["y"] - 220, 30), steps=10)
        m26.settle(page, 500)
        s1 = page.evaluate(STATS)
        r["scroll"] = {"before": s0, "after": s1}
        c["a one-finger drag scrolls"] = (
            s1["touchWheels"] - s0["touchWheels"] >= 8 and s1["wheels"] - s0["wheels"] >= 8)
        # A DRAG A program never saw begin is the defect the suppression exists for: the compat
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

    # ---- 4b. A SECOND FINGER MUST NOT END THE FIRST ONE'S SCROLL, and the clause above cannot see
    #          this because it drives exactly one contact for the whole gesture.
    #
    #          `#wireTouch`'s own docstring said a second touch was "ignored rather than tracked",
    #          and both its listeners tested `e.touches.length !== 1` and dropped the track — which
    #          is CANCELLED and not ignored. A thumb resting on the glass, or a finger landing
    #          mid-swipe, ended the gesture outright, and because only a fresh `touchstart` with
    #          exactly one touch could begin another, the content stopped dead under a finger that
    #          was still moving and stayed dead until EVERY finger lifted. On a phone held one-handed
    #          that is a frequent and completely invisible failure, and it is the likeliest literal
    #          reading of "can't swipe to scroll well".
    #
    #          WHAT IS ASSERTED IS THE NOTCHES AFTER THE INTRUDER, not the total: a run that scrolled
    #          well before the second finger and not at all after it has the same total as a short
    #          clean swipe. The second contact lands at a DIFFERENT point and never moves, so it
    #          contributes no travel of its own and every notch counted after it is the first
    #          finger's.
    if paper.get("x") is not None:
        y0 = paper["y"]
        y_end = max(y0 - 240, 30)
        touch(page, "touchStart", [{"x": paper["x"], "y": y0}])
        half = (y0 + y_end) // 2
        for i in range(1, 6):
            touch(page, "touchMove", [{"x": paper["x"], "y": y0 + (half - y0) * i // 5}])
            time.sleep(0.03)
        s_mid = page.evaluate(STATS)
        # The intruder, 90 px to the side and held still for the rest of the gesture. Both points
        # are sent from here on, because `touchPoints` is the WHOLE live set in CDP.
        intruder = {"x": min(paper["x"] + 90, 380), "y": y0}
        touch(page, "touchStart", [{"x": paper["x"], "y": half}, intruder])
        for i in range(1, 6):
            touch(page, "touchMove",
                  [{"x": paper["x"], "y": half + (y_end - half) * i // 5}, intruder])
            time.sleep(0.03)
        touch(page, "touchEnd", [])
        m26.settle(page, 500)
        s_end = page.evaluate(STATS)
        r["twoFingerScroll"] = {
            "beforeIntruder": s_mid["touchWheels"], "after": s_end["touchWheels"],
            "notchesAfterIntruder": s_end["touchWheels"] - s_mid["touchWheels"]}
        c["a second finger does not end the first one's scroll"] = (
            s_end["touchWheels"] - s_mid["touchWheels"] >= 4)
        # RESET THE PAGE SCALE, BECAUSE TWO FINGERS ARE A PINCH TO A BROWSER THAT IS ALLOWED ONE.
        # In the product `touch-action: none` on the frame refuses the pinch and this is a no-op;
        # under `--control no-touch-action` the browser takes the gesture, zooms the page, and every
        # coordinate a later clause aims at is wrong -- measured as 8 red + 4 absent against that
        # control's declared 5, where the pristine tree moved exactly 5. The zoom is an artefact of
        # THIS PROBE'S gesture and not of the world under test, so undoing it is a rig correction
        # and not a mask: the five clauses the control declares still go red with it in place.
        page.call("Emulation.setPageScaleFactor", pageScaleFactor=1)
        m26.settle(page, 300)
    else:
        c["a second finger does not end the first one's scroll"] = False

    # ---- 5. The long-press drag. The rubber band, which the scroll took the press away from.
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
        # two or more, by NAME. One is satisfiable by a tap that happened to land on a row; a band
        # is the only gesture that takes several, and the names come out of the PROCESS's own
        # selection rather than off the pixels.
        c["a long press then a drag rubber-bands a selection"] = (
            len(sel) >= 2 and s1["touchPresses"] > s0["touchPresses"])
    else:
        c["a long press then a drag rubber-bands a selection"] = False

    # ---- 6. The double tap. It must still open a row, and the click count is the BROWSER's — a
    #         press synthesised by `#wireTouch` carries `detail: 1` and could not satisfy this.
    at = (page.evaluate("globalThis.INDEX.deskAimAt('Home')") or {}).get("at") or {}
    if at.get("x") is not None:
        n0 = page.evaluate("globalThis.INDEX.host.frames.size")
        d0 = page.evaluate(STATS)
        # 200 ms apart and 3 px over, because a hand is neither exact nor instant. The first
        # version of this clause tapped one pixel twice 70 ms apart, which is a spacing no finger
        # makes and which only Blink's own counter had to survive (390).
        tap(page, at["x"], at["y"])
        time.sleep(0.20)
        tap(page, at["x"] + 3, at["y"] + 2)
        m26.settle(page, 6000)
        n1 = page.evaluate("globalThis.INDEX.host.frames.size")
        d1 = page.evaluate(STATS)
        r["doubleTap"] = {"framesBefore": n0, "framesAfter": n1,
                          "touchDoubles": [d0.get("touchDoubles"), d1.get("touchDoubles")],
                          "touchTaps": [d0.get("touchTaps"), d1.get("touchTaps")]}
        c["a double tap still opens a window"] = n1 > n0
        # The clause that would have caught the DEFECT, and it is about the translator and not
        # about the outcome. `touchDoubles` is incremented by `TapCounter` and by nothing else, so
        # it says the FINGER counted this gesture -- where the clause above is satisfied by any
        # engine that counts for itself, which is how a product that worked in Chrome and in no
        # other engine stayed green here. Both taps are also asserted to have been counted, or a
        # world where the first tap is dropped and the second is called a double would pass.
        c["the finger counted the double tap itself"] = (
            (d1.get("touchDoubles") or 0) > (d0.get("touchDoubles") or 0)
            and (d1.get("touchTaps") or 0) - (d0.get("touchTaps") or 0) == 2)
    else:
        c["a double tap still opens a window"] = False
        c["the finger counted the double tap itself"] = False

    # ---- 6b. THE SAME GESTURE AT THE SPACING A HAND ACTUALLY MAKES, and it is a separate clause
    #          from the one above rather than a wider version of it. The clause above taps 3 px
    #          over, which is a mouse's accuracy, and it is what let `TapCounter` ship with the
    #          DRAG threshold as its distance: Android's `getScaledTouchSlop()` is 8 and its
    #          `getScaledDoubleTapSlop()` is 100, and the module took the first for both
    #          (`ViewConfiguration.java:181` and `:214`). MEASURED here before the fix: at 10 CSS px
    #          of spread `touchDoubles` stopped incrementing, so the finger's own count — the only
    #          count WebKit leaves a reader (390) — was gone at a spacing no hand avoids.
    #
    #          `SLOP_PX + 12` and not a bare number: the point is that it is PAST the drag threshold
    #          and well inside one icon cell, so the clause keeps asking "is this a finger's gesture
    #          or a mouse's" however either constant is next edited.
    bared = page.evaluate(BARE_DESKTOP, await_promise=True)
    at = (page.evaluate("globalThis.INDEX.deskAimAt('Computer')") or {}).get("at") or {}
    if at.get("x") is not None:
        n0 = page.evaluate("globalThis.INDEX.host.frames.size")
        d0 = page.evaluate(STATS)
        spread = _slop() + 12
        tap(page, at["x"], at["y"])
        time.sleep(0.20)
        tap(page, at["x"] + spread, at["y"] + 2)
        m26.settle(page, 6000)
        d1 = page.evaluate(STATS)
        r["handDoubleTap"] = {
            "spreadPx": spread,
            "framesBefore": n0, "framesAfter": page.evaluate("globalThis.INDEX.host.frames.size"),
            "touchDoubles": [d0.get("touchDoubles"), d1.get("touchDoubles")],
        }
        # THE TRANSLATOR AND NOT THE OUTCOME, for the reason clause 6's second half gives: Blink
        # counts for itself over a spacing this wide, so a clause reading only "did a window open"
        # is green in the engine the suite drives and says nothing about the one it cannot.
        c["a double tap a hand's width apart is still a double"] = (
            (d1.get("touchDoubles") or 0) > (d0.get("touchDoubles") or 0))
    else:
        c["a double tap a hand's width apart is still a double"] = False
    # AND THE SCREEN GOES BACK, including whatever this clause's own double tap opened: a frame
    # `BARE_DESKTOP` never saw is left where it is, which is what an open window is for.
    r["handDoubleTapRestored"] = page.evaluate(f"({RESTORE_STATES})({json.dumps(bared)})",
                                               await_promise=True)

    # ---- 6c. A MINIMIZED WINDOW MUST TAKE NO PRESS, and this is the clause whose absence cost the
    #          whole product on a phone. `src/wm/window.mjs` hides a minimized frame by setting
    #          `el.hidden`; `src/wm/aero.mjs` gives `.aero-desktop .window` an author
    #          `display: block`, and an author `display` beats the UA sheet's
    #          `[hidden] { display: none }` whatever the specificity. So a minimized window kept a
    #          live border box and `elementFromPoint` kept answering its canvas — and because
    #          `screenMustFill` maximizes every window on a phone, ONE minimized window covered the
    #          entire desktop and no icon on it could be opened at all.
    #
    #          IT IS SCORED OFF THE HIT TEST AND NOT OFF THE COMPUTED STYLE. `display: none` is one
    #          way to be out of the way and `visibility`/`opacity`/a moved box are others — only
    #          two of which actually stop a press — so what is asserted is the thing a reader hits
    #          (`~/.claude/rules/verification.md`: assert what the reader would hit).
    hitq = page.evaluate(MINIMIZED_EATS_PRESS, await_promise=True)
    r["minimizedHit"] = hitq
    # `asked > 0` IS PART OF THE CLAUSE. Without it a phase that had no minimizable frame left
    # would score "nothing ate a press" as a pass, which is the vacuous green the harness-honesty
    # rule forbids: a check must fail when it cannot reach what it was pointed at.
    c["a minimized window takes no press"] = (
        (hitq.get("asked") or 0) > 0 and hitq.get("eaten") == 0)

    # ---- 6d. THE ON-SCREEN CONTROL PAD: KEYS THAT STAY DOWN, AND SEVERAL AT ONCE.
    #
    #          The one thing a phone cannot otherwise give a program. Every gesture
    #          `src/wm/touch.mjs` translates is an INSTANT -- even the hold reaches a process as a
    #          press and a release in the same turn -- and the platform keyboard a phone offers has
    #          no arrows, cannot deliver a bare modifier, and for a character arriving as TEXT sends
    #          a press with no release at all. `src/bin/doom.mjs` is built on "which keys are down
    #          right now" (`HELD_ACTIONS`, `thrustHeld`), so none of that reaches it.
    #
    #          ON THE TERMINAL AND NOT ON `doom`. The pad is SHELL chrome and nothing in it names a
    #          program, so the subject is reachable on any window -- and a WAD takes about twenty
    #          seconds to load, which is `SAVER_SLEEP_AFTER_S` exactly, so a phase that waited for
    #          one would be measuring a blanked screen. Doom's own half is asserted where it
    #          belongs: `bench/m37-doom/controls.mjs` resolves a TAB record to the `use` action.
    #
    #          WHAT IS ASSERTED IS `keys` AND `keyReleases`, the host's own counters, because a pad
    #          key and a physical key are indistinguishable by the time they are records -- which is
    #          the design (`setTouchPad` dispatches a real `KeyboardEvent` at the window's keyboard
    #          helper rather than building a record). A clause reading the pad's own counter would
    #          say a button was pressed and not that a program was told.
    #
    #          THE TERMINAL IS RAISED FIRST, and that is a consequence of this change rather than
    #          setup for its own sake: `.aero-desktop .window[hidden]` now really is `display: none`
    #          (constraint 477), so a MINIMIZED frame has no box at all and its caption cannot be
    #          aimed at. Before that fix it had one and could be, which is the whole defect. The
    #          state is put back afterwards, per docs/PRACTICES.md P11.
    termWas = page.evaluate(RAISE_TERM, await_promise=True)
    r["padTermWas"] = termWas
    pad = page.evaluate(TERM_CAPTION)
    if pad.get("x") is not None:
        hold(page, pad["x"], pad["y"])
        m26.settle(page, 900)
        rows = page.evaluate(WIN_MENU_ROWS)
        r["padMenu"] = rows
        c["the window menu offers touch controls"] = "touch-pad" in (rows.get("rows") or [])
        aim = page.evaluate(PAD_MENU_AIM)
        if aim.get("x") is not None:
            tap(page, aim["x"], aim["y"])
            m26.settle(page, 1200)
            up = page.evaluate(PAD_STATE)
            r["pad"] = up
            s0 = page.evaluate(STATS)
            keys = {k["id"]: k for k in (up.get("keys") or [])}
            want = ("up", "right", "fire")
            if all(k in keys for k in want):
                # THREE TOUCH POINTS, one per key, all down together. The pad is DOM elements for
                # exactly this reason: each finger is its own `pointerId` on its own element, so
                # three keys held are three independent downs and no release until each lifts.
                touch(page, "touchStart",
                      [{"x": keys[k]["x"], "y": keys[k]["y"]} for k in want])
                time.sleep(0.25)
                lit = sorted(k["id"] for k in (page.evaluate(PAD_STATE).get("keys") or [])
                             if k["down"])
                s1 = page.evaluate(STATS)
                touch(page, "touchEnd", [])
                m26.settle(page, 600)
                s2 = page.evaluate(STATS)
                after = page.evaluate(PAD_STATE)
                stuck = sorted(k["id"] for k in (after.get("keys") or []) if k["down"])
                r["padHold"] = {
                    "lit": lit, "stuck": stuck,
                    "padKeys": [s0.get("touchPadKeys"), s1.get("touchPadKeys"),
                                s2.get("touchPadKeys")],
                    # `present` BESIDE `stuck`, or an empty `stuck` reads as "nothing is held" when
                    # the truth is "there is no pad left to hold anything" -- two states one list
                    # cannot tell apart.
                    "presentAfter": after.get("present"),
                    "keysWhileHeld": (s1.get("keys") or 0) - (s0.get("keys") or 0),
                    "releasesWhileHeld": (s1.get("keyReleases") or 0) - (s0.get("keyReleases") or 0),
                    "releasesAfterLift": (s2.get("keyReleases") or 0)
                    - (s1.get("keyReleases") or 0)}
                # THREE DOWNS AND NOTHING RELEASED WHILE THE FINGERS ARE STILL THERE. The second
                # half is the clause: three presses that released themselves would satisfy the
                # first and would be exactly the instant every other gesture here already is.
                c["the pad holds three keys at once"] = (
                    lit == ["fire", "right", "up"]
                    and r["padHold"]["keysWhileHeld"] >= 3
                    and r["padHold"]["releasesWhileHeld"] == 0)
                # AND LETS GO. A key stuck down is the one failure a pad may not have: a program
                # built on held keys would walk into a wall for ever.
                c["the pad releases every key when the fingers lift"] = (
                    not stuck and r["padHold"]["releasesAfterLift"] >= 3)
            else:
                c["the pad holds three keys at once"] = False
                c["the pad releases every key when the fingers lift"] = False
            # ---- A KEY'S BOX IS THE SIZE THE MODULE DECLARED, border and all. The skin adds a 1 px
            #      border, so without `box-sizing: border-box` a key laid out at 44 renders 46 and
            #      the gap between two keys of a group comes out 6 against a declared 8 — the WCAG
            #      spacing argument `PAD_GAP_PX` is justified by, failing for the thing on screen.
            #      Asserted against the module's own figures, read out of the file, so the clause is
            #      about the AGREEMENT and not about either number.
            r["padGeom"] = page.evaluate(PAD_RENDERED_GEOM)
            # `TARGET_MIN_PX` and not `PAD_KEY_PX`: the latter is DERIVED from it
            # (`PAD_KEY_PX = TARGET_MIN_PX`) rather than written as a literal, so there is no
            # `export const PAD_KEY_PX = <n>;` to read — and reading the figure it is derived from is
            # the same assertion with one fewer hop.
            c["a pad key renders the size and spacing it declares"] = (
                r["padGeom"].get("side") == _const("TARGET_MIN_PX")
                and r["padGeom"].get("gap") == _const("PAD_GAP_PX", "src/wm/touchpad.mjs"))
            # ---- AND `hidden` REALLY HIDES ONE. `layout` hides a key with nowhere to go, and an
            #      inline `display` would outrank the sheet's `[hidden]` rule and leave it drawn and
            #      pressable over the program's picture — constraint 477's trap inside the change
            #      that fixed 477. Driven as an EXPERIMENT on the real element in the real document:
            #      set the attribute, read the computed display, put it back.
            r["padHides"] = page.evaluate(PAD_HIDDEN_WORKS)
            c["a hidden pad key is really hidden"] = r["padHides"].get("hiddenDisplay") == "none"

            # ---- TWO FINGERS ON ONE KEY, AND ONE OF THEM LIFTS. The down-state is a set of pointer
            #      ids per key, not a flag, so the key is released when the LAST finger comes off.
            #      With a flag the second finger's lift dispatched the release while the first was
            #      still down — a trigger let go with a finger on it.
            fire = keys.get("fire")
            if fire:
                s3 = page.evaluate(STATS)
                a = {"x": fire["x"] - 8, "y": fire["y"]}
                b2 = {"x": fire["x"] + 8, "y": fire["y"]}
                touch(page, "touchStart", [a])
                time.sleep(0.08)
                touch(page, "touchStart", [a, b2])
                time.sleep(0.08)
                # The SECOND finger lifts; CDP's point list is the whole live set, so this is "only
                # the first is still down".
                touch(page, "touchEnd", [a])
                time.sleep(0.15)
                s4 = page.evaluate(STATS)
                still = [k["id"] for k in (page.evaluate(PAD_STATE).get("keys") or [])
                         if k["down"]]
                touch(page, "touchEnd", [])
                m26.settle(page, 400)
                s5 = page.evaluate(STATS)
                r["padTwoOnOne"] = {
                    "downs": (s4.get("keys") or 0) - (s3.get("keys") or 0),
                    "releasesAfterFirstLift": (s4.get("keyReleases") or 0)
                    - (s3.get("keyReleases") or 0),
                    "stillDown": still,
                    "releasesAfterLast": (s5.get("keyReleases") or 0) - (s4.get("keyReleases") or 0)}
                # ONE down for two fingers, NO release while one is still there, and one release
                # when it goes. All three, because any two of them hold in the broken world.
                c["one key held by two fingers releases on the last of them"] = (
                    r["padTwoOnOne"]["downs"] == 1
                    and r["padTwoOnOne"]["releasesAfterFirstLift"] == 0
                    and still == ["fire"]
                    and r["padTwoOnOne"]["releasesAfterLast"] == 1)
            else:
                c["one key held by two fingers releases on the last of them"] = False

            # And it goes away again, so the clauses after this run over the shell they expect.
            hold(page, pad["x"], pad["y"])
            m26.settle(page, 900)
            off = page.evaluate(PAD_MENU_AIM)
            if off.get("x") is not None:
                tap(page, off["x"], off["y"])
                m26.settle(page, 800)
            r["padAfterOff"] = page.evaluate(PAD_STATE)
        else:
            for label in PAD_CLAUSES:
                c[label] = False
    else:
        c["the window menu offers touch controls"] = False
        for label in PAD_CLAUSES:
            c[label] = False
    r["padTermRestored"] = page.evaluate(f"({RESTORE_TERM})({json.dumps(termWas)})",
                                         await_promise=True)

    # ---- The tap's missing up. A tap's compatibility `mousedown` arrives AFTER its `pointerup`,
    # so the UP this host sends from `pointerup` precedes the DOWN and nothing follows it — the
    # kernel is left holding `{down: true}` for ever and `beginDrag`'s "a drag needs a live press"
    # gate passes with nothing on the screen (378). `tapPairs` counts the UPs sent as the DOWN's
    # partner, so it is the only reading that can tell the fixed world from the broken one: in both
    # worlds the tap WORKS and every other clause here is green.
    s_tap = page.evaluate(STATS)
    r["tapPairs"] = s_tap["tapPairs"]
    c["a tap on a surface sends its own UP"] = s_tap["tapPairs"] > 0

    # ---- 7. The keyboard. Raise the terminal from the taskbar, tap it, and type.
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
    # and the helper takes no pixel from the window it sits in. One CSS pixel, which is why no other
    # clause could see it: every gesture in this file aims at a midpoint (constraint 390).
    corner = page.evaluate(CLIENT_CORNER)
    r["clientCorner"] = corner
    c["the keyboard helper takes no pixel from the client"] = (
        isinstance(corner, dict) and corner.get("hit") is not None
        and "soft-keys" not in str(corner.get("hit")))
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
    # the echo and the output are two occurrences, which is what separates "the bytes reached the
    # pty" from "the shell ran the command". `echo m35` is chosen for exactly that: the line
    # discipline echoes `echo m35` and the program prints `m35`, so a count of 1 means the command
    # was typed and never ran.
    c["a reader can type a command and the shell runs it"] = (
        gained.count("m35") >= 2 and re.search(r"\$\s*$", gained) is not None)

    # ---- the chrome a hand actually aims at, and it goes LAST because the tap destroys a window.
    #
    # The size clauses are the ones that catch the defect, and the tap clause is not. A dispatched
    # tap lands on the exact midpoint of whatever it is given, so it succeeded against 48x19 and
    # would have gone on succeeding — a driver never misses. The reported symptom was a reader
    # missing a 19 px target and landing on the caption, where a hold is the window menu, and no
    # gesture a harness can dispatch reproduces a near miss. So the assertion is the geometry
    # (constraint 384), and the tap is here only to keep the compat chain honest: every chrome
    # button in this shell fires on `click`, which is synthesised after `touchend` and which
    # nothing in M35 had ever asserted arrives.
    sizes = page.evaluate(CHROME_SIZES)
    r["chromeSizes"] = sizes
    floor = 24  # WCAG 2.2 SC 2.5.8 (Minimum). Not TARGET_MIN_PX: a 44 px box does not fit a 29 px
    # caption, and WIN_CAP_H must not grow — the kernel accounts the border box from it (49, D37).
    ok = isinstance(sizes, dict) and not sizes.get("error")
    boxes = [sizes.get(k) for k in ("close", "max", "min")] if ok else []
    c["a title box clears the WCAG minimum"] = (
        bool(boxes) and all(b and min(b) >= floor for b in boxes))
    tray = sizes.get("tray") if ok else None
    c["a tray icon clears the WCAG minimum"] = bool(tray) and min(tray) >= floor
    # And the caption did NOT grow to make room, which is the half a bigger number would have got
    # wrong: `WIN_CAP_H` is the kernel's own figure for the frame it accounts.
    cap = sizes.get("caption") if ok else None
    r["captionH"] = cap[1] if cap else None

    before_wins = page.evaluate(FRAMES)
    aimc = sizes.get("closeMid") if ok else None
    if not aimc:
        c["a tap on the close box closes the window"] = False
        return
    tap(page, aimc[0], aimc[1])
    m26.settle(page, 900)
    after_wins = page.evaluate(FRAMES)
    r["winsAroundClose"] = [len(before_wins or []), len(after_wins or [])]
    r["statsAfterClose"] = page.evaluate(STATS)
    c["a tap on the close box closes the window"] = (
        isinstance(before_wins, list) and isinstance(after_wins, list)
        and len(after_wins) == len(before_wins) - 1)


def tablet_phase(page, out) -> None:
    """the tablet. A coarse pointer and a work area wide enough to FLOAT windows, which is the only
    device where a resize grip and a caption drag exist at all.

    It is NOT an extra for completeness. `src/wm/aero.mjs`'s coarse-pointer grip rule is written for
    exactly this device and a phone can never exercise it — `.is-maximized .window-grip` is
    `display: none`, so the clause would be scoring a hidden element. Two viewports is what makes
    both halves of that CSS reachable.
    """
    r = out["readings"]
    c = out["clauses"]
    frames = page.evaluate(FRAMES)
    r["tabletFrames"] = frames
    normals = [f for f in frames if f["role"] == 0]
    # the premise of this phase, asserted rather than assumed. If the terminal is maximized here
    # too then the fit test is wrong about this width and every clause below is about a docked
    # window — which is the stale-rig failure, so it is a clause and not a comment.
    c["a tablet floats its windows"] = len(normals) > 0 and all(f["state"] != 2 for f in normals)

    # ---- A FLOATING WINDOW IS CLAMPED TO THE WORK AREA AND NOT TO THE DESKTOP, which is the ask
    #      "all applications open constrained to the size of the display" read as the display a
    #      reader can actually reach. `Win.apply` was handed `surface()` — the whole desktop — so a
    #      window asking for more height than the work area had was clamped to the desktop and its
    #      last rows sat under the taskbar. Measured on a 1280x620 viewport before the change:
    #      `doom` asked 960x600 and was placed 960x600 against a 580 px work area; after it, 960x580.
    #
    #      THE TABLET PHASE AND NOT THE PHONE'S, because a phone maximizes every window
    #      (`screenMustFill`) so the floating clamp never runs there and the clause would be
    #      satisfied by `boxForState` instead of by the thing under test. It is also the only phase
    #      here with BOTH a floating window and a taskbar; `www/m13.html` and `www/m16.html` carry no
    #      shell, so `workArea()` answers the whole surface there and this change is a no-op on them.
    #
    #      DRIVEN THROUGH `apply()` WITH AN OVERSIZED ASK, rather than hoping a window happens not to
    #      fit: `box` is the clamp's own input and `apply()` is the function being checked, so this
    #      asks it the question directly and puts the box back.
    r["workAreaClamp"] = page.evaluate(OVERSIZED_ASK, await_promise=True)
    wac = r["workAreaClamp"]
    c["a window too big for the work area is clamped to it"] = (
        wac.get("ok") is True and wac.get("bottomOver") == 0 and wac.get("rightOver") == 0
        and wac.get("clampedToDesktop") is False)

    grips = page.evaluate(GRIPS)
    r["tabletGrips"] = grips
    floor = _target_min()
    r["targetMinPx"] = floor
    ok = isinstance(grips, dict) and not grips.get("error")
    c["a corner grip is a finger-sized target"] = (
        ok and all(g in grips and min(grips[g]) >= floor for g in ("nw", "ne", "sw", "se")))
    # the edges get half the corner's FIGURE, which still clears WCAG 2.5.8 (Minimum)'s 24 CSS px.
    # A full-size edge would eat 88 px of a narrow window's client area (src/wm/aero.mjs).
    c["an edge grip clears the WCAG minimum"] = (
        ok and min(grips.get("n", [0, 0])[1], grips.get("s", [0, 0])[1],
                   grips.get("w", [0, 0])[0], grips.get("e", [0, 0])[0]) >= 24)

    aim = page.evaluate(TITLE_AIM)
    r["captionAim"] = aim
    if aim.get("x") is None:
        c["a finger drags a window by its caption"] = False
        c["a caption drag moves the window without resizing it"] = False
        return
    before = page.evaluate(FRAMES)
    # Left and down, and the direction is load-bearing. The shell stages this window at x=461 on
    # a 1024 px work area, so 77 px of it -- the close box included -- is off the viewport before
    # anything is driven. That is measurably not this milestone's doing: `fillAsks` is 0 at this
    # size, so the phone rule never ran, and the same box appears with `mobile=False`. `clampBox`
    # permits it by design -- both of its bounds are on the left edge, so a window may hang off the
    # right while `MIN_VISIBLE` px of title bar stay grabbable. The grip clauses below hit-test the
    # close box and a point outside the viewport has no element under it, so the drag that proves a
    # finger can move a window is also what brings the window into a state they can be scored in.
    # (382)
    swipe(page, aim["x"], aim["y"], aim["x"] - 150, aim["y"] + 150, steps=10)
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
    # 100 OF 150 px and NOT "moved at all". The cancelled world moved it 2 px, measured, so a
    # `> 0` clause is green in the world this milestone exists to rule out (constraint 365).
    c["a finger drags a window by its caption"] = moved >= 100
    # and the size is what separates A drag from A RESIZE, which is the half this clause lacked.
    # A drag preserves `w` and `h`; an n-edge resize dragged 150 px down shrinks `h` by 150 and
    # moves `y` by 150, so the clause above alone was satisfied by the defect it should have
    # caught (376, and 375 for the general shape).
    c["a caption drag moves the window without resizing it"] = moved >= 100 and resized <= 2
    movedX = 0
    for b, a in zip(before, after):
        if b["role"] == 0:
            movedX = max(movedX, abs(a["box"][0] - b["box"][0]))
    r["captionMovedXPx"] = movedX
    # Both axes, because a drag that only moved vertically would satisfy the clause above and
    # leave the window exactly as far off the right edge as it started -- which is the state the
    # clauses after this one cannot be scored in.
    c["a caption drag moves the window on both axes"] = movedX >= 100 and moved >= 100

    # ---- What a grown grip sits on top of. Asked BEFORE the drag, because the drag's own clause
    # cannot answer it: an n-edge resize moves a window's `y` exactly as a drag does, so a clause
    # reading `box[1]` scores a resize as a successful drag — which is what it did (376).
    pts = page.evaluate(CHROME_POINTS)
    r["chromePoints"] = pts
    if pts.get("error"):
        # The finger drag above was ALSO what brought the close box on screen, and in a world where
        # the browser claims that drag it does not. So reposition with a MOUSE and ask again -- see
        # `mouse_drag`'s docstring for why that is setup and not a gesture under test. Recorded, so
        # a reader can see which runs needed it; the refusal below still stands if it does not help.
        aim2 = page.evaluate(DRAG_HANDLE)
        r["repositionAim"] = aim2
        if aim2.get("x") is not None:
            mouse_drag(page, aim2["x"], aim2["y"], max(20, aim2["x"] - 300), aim2["y"] + 40)
            m26.settle(page, 300)
            pts = page.evaluate(CHROME_POINTS)
            r["chromePoints"] = pts
            r["repositionedByMouse"] = True
    if pts.get("error"):
        # the measurement does NOT exist, so the clause is not scored and the run REFUSES. A point
        # outside the viewport cannot be hit-tested at all, so a red here would be a claim about
        # grips drawn from an absence of pixels — which is the stale-rig failure this file refuses
        # everywhere else. If every staged window hangs off this viewport, that is a finding about
        # placement and it needs its own clause, not this one going red.
        # and the REPOSITION's own reading is part of the refusal, because without it the two
        # causes are indistinguishable: a handle that was never found, and a handle that was found
        # and dragged the wrong thing. Both printed the same sentence over the same box, and the
        # second one -- a drag that RESIZED the window, `h` 400 to 250 with `x` unchanged -- read
        # as the first for two runs.
        raise SystemExit(
            "bench/m35-touch/probe.py is stale as a rig: " + pts["error"] + "\n"
            f"  candidates {pts.get('candidates')}  boxes {pts.get('boxes')}  "
            f"viewport {pts.get('viewport')}\n"
            f"  reposition aim {r.get('repositionAim')!r}  tried {r.get('repositionedByMouse')}\n"
            "The grip clauses hit-test the close box, so they need one window with it on screen.")
    if "close" not in pts or "bar" not in pts:
        c["a grown grip does not cover the close box"] = False
        c["a grown grip leaves the caption draggable"] = False
    else:
        hit_close = page.evaluate(f"({HIT_AT})({pts['close'][0]}, {pts['close'][1]})")
        hit_bar = page.evaluate(f"({HIT_AT})({pts['bar'][0]}, {pts['bar'][1]})")
        r["hitClose"] = hit_close
        r["hitBar"] = hit_bar
        # The close box must be reachable by the point at its own centre. A grip there means a
        # press on Close resizes the window instead of closing it — for a mouse too, since
        # `(pointer: coarse)` is a property of the device and not of the gesture.
        c["a grown grip does not cover the close box"] = (
            hit_close.get("grip") is None and hit_close.get("inButtons") is True)
        # And the caption must still be grabbable where a hand aims. `grip-n` grown inward left
        # 5 px of a 29 px caption, which is below any target floor this file cites.
        c["a grown grip leaves the caption draggable"] = (
            hit_bar.get("grip") is None and hit_bar.get("inBar") is True)


    probe = page.evaluate(SHELL_STATS)
    if probe.get("error"):
        raise SystemExit(
            "bench/m35-touch/probe.py is stale as a rig: " + probe["error"] + "\n"
            "The caption and jump-list clauses read the Taskbar's own counters, so they cannot be "
            "scored without one. Point the probe at a page that stages a shell rather than "
            "dropping the clauses.")

    # ---- The caption's own menu. A hold on the title bar, which `#wireTouch` cannot reach: it is
    # wired on the window BODY and the caption is its SIBLING, so without the
    # `wireLongPress(win.barEl, ...)` call in `WinHost.#create` this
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
        # two counters and NOT one, because they are two menus. `touchMenus` is a hold inside a
        # window BODY and ends in a process's `win_menu` rows; this ends in `Win.onMenu` and the
        # shell draws it. A single counter would let either gesture satisfy a clause about the
        # other, which is the drift the split exists to stop.
        # the positive half is part of the claim. Two equalities alone are green in a world where
        # the hold did nothing at all, which is `no-chrome-hold`'s world — the same vacuous-truth
        # trap `bench/m35-touch/probe.mjs`'s `every` clause fell into.
        c["the caption's menu is the SHELL's and not a process's"] = (
            sh1["windowMenus"] > sh0["windowMenus"]
            and s1["touchMenus"] == s0["touchMenus"] and s1["menus"] == s0["menus"])
        page.press("Escape")
        m26.settle(page, 400)

    # ---- A double tap on the caption maximizes and restores, and the engine does not carry that
    # gesture either. It runs AFTER the caption's menu and the order is forced: driven before
    # it, the four taps left the frame restored to a box whose caption the following hold no
    # longer landed on, and two menu clauses went red over a menu that was fine.
    # `src/wm/window.mjs` binds it to `dblclick`, which Blink synthesises from a
    # touch double tap and WebKit does not, so the caption had the same defect as the icon grid one
    # layer out (390). It is driven HERE, in the tablet phase, because a phone's windows are already
    # maximized and the gesture there would RESTORE one into a float that later clauses would then
    # be aiming at. The assertion is the class the shell itself toggles.
    aimd = page.evaluate(TITLE_AIM)
    if aimd.get("x") is None:
        c["a double tap on the caption toggles maximize"] = False
    else:
        d0 = page.evaluate(STATS)
        was = page.evaluate(MAXED)
        tap(page, aimd["x"], aimd["y"])
        time.sleep(0.20)
        tap(page, aimd["x"] + 2, aimd["y"])
        m26.settle(page, 900)
        now = page.evaluate(MAXED)
        d1 = page.evaluate(STATS)
        r["captionDouble"] = {"maxedBefore": was, "maxedAfter": now,
                              "captionDoubles": [d0.get("touchCaptionDoubles"),
                                                 d1.get("touchCaptionDoubles")]}
        # Both halves: the window's state moved AND the translator is what moved it. The state alone
        # is satisfied by any engine that sends its own `dblclick`, which is how the icon grid's
        # clause stayed green over a product that was dead on WebKit.
        #
        # A TOGGLE and not a direction, which the first version of this clause got wrong: it
        # required `was is False`, and the caption-drag clauses above move the window far enough to
        # arm Aero Snap, so the frame reaching here is sometimes already maximized. Asserting the
        # direction made the clause depend on where a previous gesture had left the window.
        # Both DIRECTIONS, and the second is an assertion rather than a cleanup. It was a cleanup
        # first, and it silently did nothing: it reused the coordinates taken before the toggle, and
        # a maximized frame's caption is not where a floating one's was, so every later clause was
        # aiming at a maximized window by accident. A gesture that has to be undone is a gesture
        # worth asserting, and `captionDoubleRestored` is the reading that showed the miss.
        aimr = page.evaluate(TITLE_AIM)
        time.sleep(0.6)  # DOUBLE_TAP_MS, or this pair's first tap is the THIRD of the run above
        if aimr.get("x") is not None:
            tap(page, aimr["x"], aimr["y"])
            time.sleep(0.20)
            tap(page, aimr["x"] + 2, aimr["y"])
            m26.settle(page, 900)
        back = page.evaluate(MAXED)
        d2 = page.evaluate(STATS)
        r["captionDoubleRestored"] = {"aim": aimr, "maxed": back,
                                      "captionDoubles": d2.get("touchCaptionDoubles")}
        c["a double tap on the caption toggles maximize"] = (
            isinstance(was, bool) and isinstance(now, bool) and now is not was
            and back is was
            and (d1.get("touchCaptionDoubles") or 0) > (d0.get("touchCaptionDoubles") or 0)
            and (d2.get("touchCaptionDoubles") or 0) > (d1.get("touchCaptionDoubles") or 0))

    # ---- The jump list. The Superbar's own right-press gesture, on a page-side button that is not
    # a window at all — so it needs its own wiring for the caption's reason.
    btn = page.evaluate(f"({TASK_BTN_FOR})('term.mjs')")
    r["jumpButton"] = btn
    if btn.get("x") is None:
        c["a hold on a taskbar button opens its jump list"] = False
    else:
        sh0 = page.evaluate(SHELL_STATS)
        # A hold the page does not consume cannot be delivered here at all, and this is the one
        # gesture in the file where that is true. `.taskbar-band` is `touch-action: pan-x` because
        # it is a real scroller (365), so when nothing cancels the stream Chrome begins a pan and
        # never acknowledges the `touchStart` -- measured, the 30 s websocket timeout elapses and
        # `cdp.CDPError` kills the run. It reproduced three times in `long-press-off` and
        # `no-chrome-hold`, the two worlds with no long-press wiring, and NEVER in the clean run or
        # in `no-click-swallow`, where the right press is still dispatched and cancels the gesture.
        # The caption is the control for it: the same absent wiring there completes, because
        # `.aero-desktop .window` is `touch-action: none` and there is no pan to claim the stream.
        #
        # So this is the LAST gesture in the run by design, and the two clauses are scored red with
        # the channel death recorded as the reason rather than left to a traceback. A red here is
        # an assertion from an absence, which is why it is DECLARED in both controls' MOVES entries
        # instead of being inferred: a world where the gesture cannot be driven is a world where
        # the jump list does not open, and the band's own pan is why.
        try:
            hold(page, btn["x"], btn["y"])
            m26.settle(page, 900)
            sh1 = page.evaluate(SHELL_STATS)
            popup = page.evaluate(POPUP)
        except cdp.CDPError as exc:
            # The two labels go absent and NOT red. Neither was measured -- the gesture never
            # reached the page -- so a red would be a claim about a jump list drawn from a dead
            # socket, which is the stale-rig failure this file refuses everywhere else. An absent
            # label is the honest shape and it is DECLARED per control, so a world that loses one
            # without saying so still fails. The same rule as an unmeasurable check under
            # `--negative no-isolation`: the control is satisfied by the measurement going away.
            #
            # It also matters that this is not red: `no-chrome-hold`'s own declaration turns on
            # "does not also toggle the window" being GREEN in a world where the hold did nothing,
            # because three equalities survive an absent gesture. Forcing it red here would have
            # quietly inverted that reasoning while the control still looked exact.
            r["bandHoldUndeliverable"] = str(exc)
            for label in ("a hold on a taskbar button opens its jump list",
                          "a hold on a taskbar button does not also toggle the window"):
                c.pop(label, None)
            print(f"\nthe band hold could not be delivered: {exc}")
            print("  `.taskbar-band` is `touch-action: pan-x` and nothing cancelled the stream, "
                  "so Chrome claimed it as a pan and never acknowledged the touchStart.")
            print("  Both band labels are ABSENT rather than red; see this control's MOVES entry.")
            return
        r["jumpHold"] = {"shell": [sh0, sh1], "popup": popup}
        c["a hold on a taskbar button opens its jump list"] = (
            sh1["touchJumpOpens"] > sh0["touchJumpOpens"]
            and sh1["jumpOpens"] > sh0["jumpOpens"]
            and popup.get("present") is True)
        # and it must not also activate the button. A taskbar button is a real `<button>` whose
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
                # the rig itself is gated, which is the harness-honesty rule: fail when not reading
                # what it was pointed at, rather than reporting clean. A run whose primary pointer
                # is not coarse, or whose viewport is not the width this phase is about, is a run
                # about a different device — and every clause below would still score.
                if not media.get("coarse") or media.get("anyFine") or media.get("innerW") != w:
                    out["fatal"] = (
                        f"the {label} rig is not the device it claims: expected a coarse primary "
                        f"pointer at {w} CSS px and got {media!r}")
                    return out
                # A dead channel must name what it had reached. `cdp.CDPError` unwinds out of
                # whichever `Input.dispatchTouchEvent` was in flight and the readings die with the
                # frame, so a `lost the channel to Chrome: timed out` says only that -- no phase,
                # no last gesture, and nothing to tell contention from a page that stopped
                # answering. Measured: two controls failed this way three times each with no state
                # in the traceback at all, which cost a diagnosis. The clauses scored so far ARE
                # the breadcrumb, so they are printed and the error re-raised unchanged.
                try:
                    phase_fn(page, out)
                except cdp.CDPError as exc:
                    print(f"\nthe channel died during the {label} phase: {exc}")
                    print(f"  clauses scored before it: {len(out['clauses'])}")
                    for n, ok in out["clauses"].items():
                        print(f"    {'ok  ' if ok else 'FAIL'}  {n}")
                    keys = sorted(out["readings"])
                    print(f"  readings held: {', '.join(keys)}")
                    for k in ("jumpButton", "captionAimAfterDrag", "captionHold", "chromePoints"):
                        if k in out["readings"]:
                            print(f"    {k} = {out['readings'][k]!r}"[:400])
                    raise
            # and this read is itself behind the channel, so it cannot assume one. A phase that
            # ended with the socket gone has no console to report, and claiming "the page reported
            # no errors" off a failed evaluate would be the cheeriest possible lie.
            try:
                out["readings"]["errors"] = page.evaluate("globalThis.INDEX.errors")
                out["clauses"]["the page reported no errors"] = not out["readings"]["errors"]
            except cdp.CDPError as exc:
                out["readings"]["errorsUnreadable"] = str(exc)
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
    # The caption's double tap, printed rather than left to the readings dump: that dump is cut
    # at 4000 characters and this reading sits past it, so a red clause printed no evidence.
    print(f"          caption double {json.dumps(r.get('captionDouble'))} "
          f"restored {r.get('captionDoubleRestored')}")
    # The pad's own readings, printed for the reason above: they sit past the dump's cut, and a red
    # hold clause with no numbers beside it says only that something about three fingers went wrong.
    print(f"          pad {json.dumps(r.get('padHold'))} menu "
          f"{json.dumps((r.get('padMenu') or {}).get('rows'))} "
          f"off {json.dumps((r.get('padAfterOff') or {}).get('present'))}")

    if not names:
        # the registry first, because a clause that was never scored is invisible to `red`. A run
        # that quietly scores 23 of 23 looks better than one that scores 23 of 25.
        lost = sorted(set(CLEAN_LABELS) - set(clauses))
        strays = sorted(set(clauses) - set(CLEAN_LABELS))
        if lost or strays:
            if lost:
                print(f"\nthe clean run did not score {len(lost)} registered label(s):")
                for n in lost:
                    print(f"  {n}")
            if strays:
                print(f"\n{len(strays)} label(s) are not in CLEAN_LABELS:")
                for n in strays:
                    print(f"  {n}")
            print("CLEAN_LABELS is the registry; edit it with the clause, not after it.")
            return 1
        if red:
            print("\nthe clean run must be 100%. Red:")
            for n in red:
                print(f"  {n}")
            print(json.dumps(r, indent=2, default=str)[:4000])
            return 1
        print("clean")
        return 0

    #: A label may be declared ABSENT as well as red, and both directions are scored. An absent
    #: label is one whose measurement does not exist in this control's world -- the band hold is
    #: the only one, because nothing cancels `pan-x` and the gesture never reaches the page. The
    #: rule it follows is the suite's own: an unmeasurable clause must DECLARE that, and then the
    #: control is satisfied by the measurement going away. Undeclared, it is a stray.
    present = set(clauses)
    full = set(CLEAN_LABELS)
    bad = 0
    for name in names:
        spec = MOVES[name]
        want = set(spec["clauses"])
        want_gone = set(spec.get("absent", ()))
        missing = sorted(want - set(red))
        extra = sorted(set(red) - want)
        gone = full - present
        not_gone = sorted(want_gone & present)
        gone_undeclared = sorted(gone - want_gone)
        print(f"\ncontrol {name}: {spec['why']}")
        print(f"  declared {len(want)} red + {len(want_gone)} absent; "
              f"moved {len(red)} red + {len(gone)} absent")
        if missing:
            print(f"  did NOT move: {'; '.join(missing)}")
            bad += 1
        if extra:
            print(f"  ALSO moved: {'; '.join(extra)}")
            bad += 1
        if not_gone:
            print(f"  declared ABSENT but was scored: {'; '.join(not_gone)}")
            bad += 1
        if gone_undeclared:
            print(f"  went ABSENT undeclared: {'; '.join(gone_undeclared)}")
            bad += 1
        if not (missing or extra or not_gone or gone_undeclared):
            print("  moved exactly its declared subset")
    return 3 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
