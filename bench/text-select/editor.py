#!/usr/bin/env python3
"""IS THE EDITOR'S SELECTION DRAWN, AND IS IT DRAWN DIFFERENTLY WHEN THE KEYBOARD LEAVES?

The half `bench/text-select/probe.mjs` cannot answer. That probe asserts the span arithmetic under
plain node; this asserts that the arithmetic reaches the canvas, and WHICH OP it reaches it as.

READ OFF THE RENDERER'S OWN RECORD AND NOT OFF PIXELS. `Surface.report().rects` holds what the last
batch drew, with the op's own coordinates and a `fill` flag that separates `DL_FILL_RECT` from
`DL_STROKE_RECT` — so "a filled block while focused, an outline while not" is two readings of one
record rather than a screenshot, which cannot tell an inert frame from a working one (`CLAUDE.md`).
The selection's colour is black on a near-black paper by instruction, which is precisely the case a
pixel sample would struggle with and this record does not.

  python3 bench/text-select/editor.py
  python3 bench/text-select/editor.py --control never-outlines
  python3 bench/text-select/editor.py --control no-drag
  python3 bench/text-select/editor.py --control caret-hairline

THE CARET IS HERE TOO, and for the same reason: it is drawn in the same ink with the same pair of
states, and `split_marks` is what keeps the two apart.
"""
import pathlib
import sys
import time

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "bench" / "m26-desktop"))
sys.path.insert(0, str(REPO / "scripts"))

import probe as M26  # noqa: E402
import cdp  # noqa: E402

#: BLACK, as `src/bin/editor.mjs`'s `MARK_INK` — the caret's colour and the selection's, which are
#: one constant there. Spelled here because a probe asserting against a constant it imported from
#: its subject asserts nothing; if the colour changes, this fails and is meant to.
MARK_RGBA = 0x000000FF

CONTROLS = {
    "never-outlines": {
        "what": "the focus event is dropped, as this program dropped it before a selection "
                "existed — so the mark stays filled after the keyboard has gone",
        "file": "src/bin/editor.mjs",
        "find": "          const next = (ev.a | 0) !== 0;\n",
        "with": "          const next = true;\n",
        "moves": ["outlinedWhileIdle", "caretOutlinedWhileIdle"],
    },
    "caret-hairline": {
        "what": "the caret is a one-pixel line again, which is what this program drew before the "
                "block — the mark is still there and still black, and it no longer says which "
                "CELL the next character goes into",
        "file": "src/bin/editor.mjs",
        "find": "      const caretW = cell.w / S;\n",
        "with": "      const caretW = 1;\n",
        "moves": ["caretSteppedItsOwnWidth"],
    },
    "no-drag": {
        "what": "a move sample during a press does not move the caret, so a drag marks nothing "
                "and only a click's own empty anchor is left",
        "file": "src/bin/editor.mjs",
        "find": "          if (textDrag && (ev.mods & WPTR_MOVE)) {\n",
        "with": "          if (false && (ev.mods & WPTR_MOVE)) {\n",
        "moves": ["marked", "filledWhileFocused", "outlinedWhileIdle", "typedOver"],
    },
}

#: THE EDITOR'S WINDOW: its client box in viewport coordinates, and what its last batch drew.
#: `prog` is the kernel's own word for what a pid is running, so the window is found by what it IS
#: rather than by a title a reader could have changed.
EDITOR = r"""(() => {
  const host = globalThis.INDEX && globalThis.INDEX.host;
  if (!host) return { error: 'no host on the page' };
  for (const [id, entry] of host.frames) {
    if (!String(entry.prog || '').includes('editor')) continue;
    if (!entry.surface) return { error: 'the editor window is not surfaced' };
    const r = entry.surface.report();
    const box = entry.win.bodyEl.getBoundingClientRect();
    return {
      id,
      box: { x: box.left, y: box.top, w: box.width, h: box.height },
      rects: r.rects.map((q) => ({ fill: q.fill, x: q.x, y: q.y, w: q.w, h: q.h, rgba: q.rgba })),
      runs: r.runs.map((q) => q.text),
    };
  }
  return { error: 'no editor window' };
})()"""


def marks(state):
    """Every rect drawn in `MARK_RGBA`, filled or stroked — the selection's spans AND the caret."""
    return [q for q in state.get("rects", []) if q["rgba"] == MARK_RGBA]


def split_marks(state):
    """The spans and the caret, told apart BY ORDER and not by size.

    `src/bin/editor.mjs` pushes the selection's spans and THEN the caret, both in `MARK_INK` — one
    constant, because a caret and a selection are both "where the text is marked" — so the colour
    alone is not a discriminator and the caret is the last of them. `www/m29.html`'s `caretRect`
    walks the same batch backwards for the same reason.

    NOT BY WIDTH. A caret is one cell and a span is usually several, but a selection of exactly one
    character is a span one cell wide, and a probe that guessed would then report the caret twice
    and the span never.
    """
    found = marks(state)
    if not found:
        return [], None
    return found[:-1], found[-1]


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


def drag(page, x0, x1, y):
    """A real press, two moves and a release. TWO MOVES because one sample cannot tell a drag that
    follows the hand from one that jumps to the release point."""
    steps = (("mousePressed", x0), ("mouseMoved", x0 + (x1 - x0) / 3),
             ("mouseMoved", x1), ("mouseReleased", x1))
    for kind, x in steps:
        page.call("Input.dispatchMouseEvent", type=kind, x=x, y=y, button="left",
                  buttons=1, clickCount=1)
        time.sleep(0.08)
    time.sleep(0.4)


def main() -> int:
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
            r = M26.focus_prompt(page)
            if r.get("error"):
                print("FATAL could not reach the prompt:", r)
                return 4

            M26.typed(page, "editor /tmp/sel.txt")
            time.sleep(1.5)
            state = page.evaluate(EDITOR)
            if state.get("error"):
                print("FATAL", state["error"])
                return 4

            # THE DOCUMENT IS TYPED HERE, not loaded: the window opens focused, so these keys go to
            # the editor and the probe does not depend on a file existing on a fresh volume.
            page.type_keys("hello world")
            time.sleep(0.5)
            before = page.evaluate(EDITOR)
            print("  the editor drew its line                :", before["runs"][:2])

            # A DRAG ACROSS THE FIRST LINE. The y is one line box below the client top plus the
            # program's own padding, both CSS px, taken from the measured client rect.
            box = before["box"]
            y = box["y"] + 6 + 8
            drag(page, box["x"] + 8, box["x"] + 60, y)
            focused = page.evaluate(EDITOR)
            spans, caret = split_marks(focused)
            fills = [q for q in spans if q["fill"]]
            strokes = [q for q in spans if not q["fill"]]
            marked = len(spans) > 0
            filled_while_focused = len(fills) > 0 and len(strokes) == 0
            caret_filled = caret is not None and caret["fill"]
            print("  a drag marked a run                     :", marked,
                  f"({len(fills)} filled, {len(strokes)} outlined)")
            print("  ...drawn FILLED while focused           :", filled_while_focused)
            print("  the caret is a FILLED block             :", caret_filled,
                  f"({caret['w'] if caret else '-'} x {caret['h'] if caret else '-'} surface px)")

            # THE KEYBOARD GOES ELSEWHERE AND THE SELECTION STAYS. Focusing the taskbar is a
            # reader's real gesture; the editor is told through `WEV_FOCUS` and repaints.
            page.evaluate("(() => { const t = document.querySelector('.taskbar');"
                          " if (t) { t.tabIndex = -1; t.focus(); } })()")
            time.sleep(0.8)
            idle = page.evaluate(EDITOR)
            ispans, icaret = split_marks(idle)
            ifills = [q for q in ispans if q["fill"]]
            istrokes = [q for q in ispans if not q["fill"]]
            outlined_while_idle = len(istrokes) > 0 and len(ifills) == 0
            # AND THE CARET WITH THEM, over exactly the cell it filled. The stroke op's recorded
            # extent is the op's own, so a block that grew by its border width when the window lost
            # the keyboard would move this and nothing else.
            caret_outlined = (icaret is not None and not icaret["fill"] and caret is not None
                              and icaret["w"] == caret["w"] and icaret["h"] == caret["h"])
            print("  ...and OUTLINED once it is not          :", outlined_while_idle,
                  f"({len(ifills)} filled, {len(istrokes)} outlined)")
            print("  the caret is an OUTLINE of the same cell :", caret_outlined,
                  f"({caret['w'] if caret else '-'} -> {icaret['w'] if icaret else '-'})")

            # AND TYPING OVER IT REPLACES IT. The window is re-focused first, because a blocked or
            # unfocused window is not where a reader's keys go.
            page.evaluate("(() => { const host = globalThis.INDEX.host;"
                          " for (const [, e] of host.frames)"
                          "   if (String(e.prog||'').includes('editor') && e.surface)"
                          "     e.surface.el.focus(); })()")
            time.sleep(0.5)
            page.type_keys("X")
            time.sleep(0.6)
            after = page.evaluate(EDITOR)
            # EVERY RUN AND NOT `runs[0]`: the STATUS STRIP is drawn before the clip and is
            # therefore the first run on the canvas, so reading index 0 asks the position
            # indicator whether the document changed. The first version of this probe did exactly
            # that and reported a correct replacement as a failure.
            runs = after["runs"] or []
            typed_over = any(q.startswith("X") for q in runs) \
                and not any("hello" in q for q in runs)
            print("  ...and typing over it replaced the run  :", typed_over, runs)

            # ---- THE CARET IS ONE ADVANCE WIDE, PUT TO THE PROGRAM RATHER THAN DERIVED ---------
            # One more character, and the block must step by exactly its own width. That ties the
            # width to the ADVANCE without this probe knowing either number: a caret drawn one
            # pixel wide steps a whole cell and fails, and one drawn a cell wide at the wrong cell
            # steps by the wrong amount and fails too.
            _, caret_before = split_marks(after)
            page.type_keys("Y")
            time.sleep(0.6)
            stepped = page.evaluate(EDITOR)
            _, caret_after = split_marks(stepped)
            caret_stepped = (caret_before is not None and caret_after is not None
                             and caret_before["w"] > 0
                             and caret_after["x"] - caret_before["x"] == caret_before["w"])
            print("  the caret stepped its own width         :", caret_stepped,
                  f"({caret_before['x'] if caret_before else '-'} -> "
                  f"{caret_after['x'] if caret_after else '-'}, "
                  f"w {caret_before['w'] if caret_before else '-'})")

            readings = {
                "marked": marked,
                "filledWhileFocused": filled_while_focused,
                "outlinedWhileIdle": outlined_while_idle,
                "typedOver": typed_over,
                "caretFilledWhileFocused": caret_filled,
                "caretOutlinedWhileIdle": caret_outlined,
                "caretSteppedItsOwnWidth": caret_stepped,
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
