#!/usr/bin/env python3
"""CAN A READER SCROLL THE TERMINAL BACK, AND DOES OUTPUT YANK THEM TO THE BOTTOM?

Reported as "scrolling in terminal doesnt seem to work", and it did not, by any route. The cause is
two halves that only read as a defect together:

  1. `src/wm/winhost.mjs`'s wheel listener calls `preventDefault()` -- correctly, so the host
     document does not ALSO act on the notch -- and `src/wm/terminal.mjs` had NO wheel reader
     (`grep -c wheel` answered 0). So the native scroll was refused and the `WEV_WHEEL` was posted
     to a window nothing read it on: the notch was consumed and dropped. A `pre` styled
     `overflow: auto` that no gesture can reach is the live-looking-button defect.
  2. `render()` pinned `scrollTop = scrollHeight` on EVERY render, which is every byte of output.
     Even with (1) fixed, scrolling up and then receiving one line snaps the view back down, so the
     scrollback cannot be read.

Fixing only (1) leaves a terminal that scrolls and will not stay; fixing only (2) leaves one that
cannot scroll at all. Hence two controls, one per half, each with its own declared subset.

The CDP wheel delta is DEVICE px and the `wheel` event delivers `deltaY / devicePixelRatio`
(constraint 297), so this asserts a DIRECTION and a SETTLED OFFSET and never a dispatched constant.

Reuses bench/m26-desktop/probe.py's server, driver and screen reader.
"""
import sys
import time
import pathlib

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "bench" / "m26-desktop"))
sys.path.insert(0, str(REPO / "scripts"))

import probe as M26  # noqa: E402
import cdp  # noqa: E402

PIN_LINE = "    if (wasAtTail) el.scrollTop = el.scrollHeight;\n"
SCROLL_BLOCK = "      if (want !== 0) {\n"

CONTROLS = {
    # The wheel never reaches the pre: the half that shipped.
    #
    # IT MOVES THREE AND NOT TWO, AND THE THIRD IS DECLARED RATHER THAN TOLERATED. This control was
    # first declared as moving the two scroll clauses, and the run exited 4 by name because
    # `theScrollSurvivedNewOutput` turned too. That is right and is not a second defect: with the
    # wheel unable to reach the pre the reader is still AT the tail, so `render` correctly follows it
    # and `scrollTop` RISES with the new output (measured 291 -> 326). There was no scroll for the
    # output to survive, so the clause is UNMEASURABLE in this world rather than failing in it --
    # `bench/m26-desktop/probe.py`'s `fatal-refusal` control is the precedent for naming that
    # instead of narrowing the clause to hide it.
    "no-term-wheel": {
        "file": "src/wm/winhost.mjs",
        "find": SCROLL_BLOCK,
        "into": "      if (false) {\n",
        "owed": {"theWheelScrolledBack", "theWheelStoppedAtTheTop",
                 "theScrollSurvivedNewOutput"},
    },
    # The unconditional pin is back: the reader can scroll, and one line of output drags them down.
    "pin-to-bottom": {
        "file": "src/wm/terminal.mjs",
        "find": PIN_LINE,
        "into": "    el.scrollTop = el.scrollHeight;\n",
        "owed": {"theScrollSurvivedNewOutput"},
    },
}

TERM_RECT = r"""(() => {
  const el = document.querySelector('.terminal');
  if (!el) return { error: 'no .terminal' };
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2),
           scrollTop: el.scrollTop, scrollHeight: el.scrollHeight,
           clientHeight: el.clientHeight, overflowY: getComputedStyle(el).overflowY,
           whiteSpace: getComputedStyle(el).whiteSpace };
})()"""


def term(page):
    return page.evaluate(TERM_RECT) or {}


def override(name):
    if not name:
        return M26.served_tree(())
    c = CONTROLS[name]
    p = REPO / c["file"]
    s = p.read_text()
    if s.count(c["find"]) != 1:
        raise SystemExit(f"STALE AS A RIG: {c['file']} has no unique anchor for {name}")
    return {"/" + c["file"]: s.replace(c["find"], c["into"]).encode()}


def main():
    name = None
    if "--control" in sys.argv:
        name = sys.argv[sys.argv.index("--control") + 1]
        if name not in CONTROLS:
            raise SystemExit(f"unknown control {name}; have {sorted(CONTROLS)}")
    print("control:", name or "(none)")

    httpd, port = M26.serve_repo(override(name))
    clauses = {}
    try:
        with cdp.Browser(extra_args=("--headless=new",)) as browser:
            page = browser.page()
            page.emulate_device(width=M26.VIEW_W, height=M26.VIEW_H,
                                scale_factor=2, mobile=False)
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
                print("FATAL phase", phase)
                return 4
            M26.settle(page, 1200)
            if M26.focus_prompt(page).get("error"):
                print("FATAL no prompt")
                return 4

            # OVERFLOW IT FIRST. A wheel over a pre with nothing above its viewport is a wheel with
            # nowhere to go, and a clause run against that world would pass for a broken terminal.
            for _ in range(6):
                M26.typed(page, "ls /usr/bin")
            t0 = term(page)
            print("after filling:", {k: t0.get(k) for k in
                                     ("scrollTop", "scrollHeight", "clientHeight",
                                      "overflowY", "whiteSpace")})
            clauses["theTerminalHasSomethingToScroll"] = (
                t0.get("scrollHeight", 0) - t0.get("clientHeight", 0) > 20)

            # WHEEL UP, paced: a non-passive listener makes unacked notches coalesce before script
            # sees them (check.py's own gapMs note).
            for _ in range(8):
                page.call("Input.dispatchMouseEvent", type="mouseWheel",
                          x=t0["x"], y=t0["y"], deltaX=0, deltaY=-120,
                          button="none", buttons=0, modifiers=0)
                time.sleep(0.02)
            M26.settle(page, 300)
            t1 = term(page)
            print("after wheeling up  :", t1.get("scrollTop"))
            clauses["theWheelScrolledBack"] = t1.get("scrollTop", 0) < t0.get("scrollTop", 0)

            # NEW OUTPUT MUST NOT DRAG THE READER DOWN.
            M26.typed(page, "echo while-scrolled-up")
            M26.settle(page, 300)
            t2 = term(page)
            print("after new output   :", t2.get("scrollTop"))
            clauses["theScrollSurvivedNewOutput"] = t2.get("scrollTop", 0) <= t1.get("scrollTop", 0) + 4

            # AND IT CLAMPS AT THE TOP rather than running negative.
            for _ in range(40):
                page.call("Input.dispatchMouseEvent", type="mouseWheel",
                          x=t0["x"], y=t0["y"], deltaX=0, deltaY=-240,
                          button="none", buttons=0, modifiers=0)
                time.sleep(0.01)
            M26.settle(page, 300)
            t3 = term(page)
            print("after wheeling past:", t3.get("scrollTop"))
            clauses["theWheelStoppedAtTheTop"] = t3.get("scrollTop", -1) == 0

            print()
            for k in sorted(clauses):
                print(f"  {'ok  ' if clauses[k] else 'FAIL'} {k}")
            moved = {k for k, v in clauses.items() if not v}
            print()
            if name:
                owed = CONTROLS[name]["owed"]
                print("moved   :", sorted(moved))
                print("declared:", sorted(owed))
                good = moved == owed
                print("VERDICT:", "the proof SUCCEEDED" if good
                      else "the control did not move what it declares")
                return 0 if good else 4
            print("VERDICT:", "ok" if not moved else "BAD")
            return 0 if not moved else 1
    finally:
        httpd.shutdown()


if __name__ == "__main__":
    raise SystemExit(main())
