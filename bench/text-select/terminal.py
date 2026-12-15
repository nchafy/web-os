#!/usr/bin/env python3
"""CAN A READER MARK TEXT ON THE SCREEN, AND WALK BACK THROUGH WHAT THEY TYPED?

The half of `bench/text-select/probe.mjs` that only a browser can answer. Two subjects:

  1. THE UP ARROW. It scrolled the screen, because `bytesForKey` answers null for an arrow and the
     press reached no process at all — so the browser's own default action on the `pre` was the
     whole of what the key did. The clause is the SCREEN: the last line carries the previous
     command, and the scroll offset did not move.

  2. THE SELECTION, which `.aero-desktop { user-select: none }` had turned off entirely. A real
     mouse drag across the screen, and then the two states: a filled block while the keyboard is
     here (the browser's own `::selection`, read back as its computed background) and an OUTLINE
     while it is elsewhere (`.terminal-sel-box` nodes, counted).

  3. THE BLOCK CURSOR, which did not exist: the terminal drew the pty's text and nothing said where
     the next character would land. A FILLED cell where the keyboard is and an OUTLINE of the same
     cell where it is not, read off the computed style, with the cell and the position measured by
     this page's own Ranges rather than taken from the widget's claim.

  python3 bench/text-select/terminal.py
  python3 bench/text-select/terminal.py --control no-keysym
  python3 bench/text-select/terminal.py --control no-select
  python3 bench/text-select/terminal.py --control cursor-cell-constant
  python3 bench/text-select/terminal.py --control cursor-never-outlines

Each control patches the SERVED source and declares the readings it must move.
"""
import pathlib
import sys
import time

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "bench" / "m26-desktop"))
sys.path.insert(0, str(REPO / "scripts"))

import probe as M26  # noqa: E402
import cdp  # noqa: E402

#: The two worlds this probe can serve, each a whole line so a patch cannot land inside a comment
#: that quotes the same expression. `moves` names the readings the control must take down.
CONTROLS = {
    "no-keysym": {
        "what": "the widget drops a key that is not bytes, which is the tree as it shipped: the "
                "arrow reaches no process and the browser scrolls the screen instead",
        "file": "src/wm/terminal.mjs",
        "find": "    const sym = bytes ? 0 : (this.symFor ? this.symFor(event) : 0);\n",
        "with": "    const sym = 0;\n",
        "moves": ["recalled", "didNotScroll"],
    },
    "no-select": {
        "what": "the screen is not selectable, which is the tree as it shipped: "
                "`.aero-desktop`'s own `user-select: none` is inherited and nothing overrides it",
        "file": "src/wm/aero.mjs",
        "find": "  .aero-desktop .terminal { user-select: text; -webkit-user-select: text }\n",
        "with": "  .aero-desktop .terminal { user-select: none }\n",
        "moves": ["selectedText", "filledWhileFocused", "outlinedWhileIdle"],
    },
    "cursor-cell-constant": {
        "what": "the block's width is a hard-coded advance instead of a measured glyph — the "
                "defect a font STACK makes available, since which family renders is the reader's "
                "machine's answer and not this repo's",
        "file": "src/wm/terminal.mjs",
        "find": "    if (this.cellW > 0) return this.cellW;\n",
        "with": "    return 3;\n",
        "moves": ["cursorIsOneCell"],
    },
    "cursor-never-outlines": {
        "what": "the idle rule matches nothing, so the block stays FILLED with the keyboard "
                "elsewhere — which is the whole of what this change is about, drawn as a window "
                "that still looks like the one being typed into",
        "file": "src/wm/aero.mjs",
        "find": ".aero-desktop .terminal.${IDLE_CLASS} .terminal-cur {\n",
        "with": ".aero-desktop .terminal.not-a-class-anything-wears .terminal-cur {\n",
        "moves": ["cursorOutlinedWhileIdle"],
    },
}

#: What the screen's selection looks like RIGHT NOW, read off the document rather than inferred.
#: `getSelection().toString()` is what a reader marked; the computed `background-color` of a
#: `::selection` is not readable from script, so the FILLED state is asserted by the absence of
#: outline boxes beside a non-empty selection plus the widget's own `focused` flag — two readings
#: that cannot both be satisfied by a widget that draws nothing.
STATE = r"""(() => {
  const pre = document.querySelector('.aero-desktop .terminal');
  if (!pre) return { error: 'no terminal' };
  const sel = document.getSelection();
  return {
    text: sel ? String(sel) : '',
    boxes: pre.querySelectorAll('.terminal-sel-box').length,
    idleClass: pre.classList.contains('is-sel-idle'),
    selectable: getComputedStyle(pre).userSelect,
    scrollTop: pre.scrollTop,
    screen: pre.textContent,
  };
})()"""

#: THE BLOCK CURSOR AS IT IS DRAWN, plus the two figures it is asserted against — AND THIS PAGE
#: MEASURES BOTH ITSELF. The widget's own `cursorDrawn`/`cursorFilled` are its claim about what it
#: did; the cell here is a Range over the first character of the LAST line and the position is a
#: collapsed Range at the end of the screen's text, so the reading shares no arithmetic with
#: `#drawCursor` beyond the browser's own layout. A hard-coded advance is exactly the defect a font
#: STACK makes available, and a probe that re-used the widget's number could not see it.
CURSOR = r"""(() => {
  const pre = document.querySelector('.aero-desktop .terminal');
  if (!pre) return { error: 'no terminal' };
  const cur = pre.querySelector('.terminal-cur');
  if (!cur) return { error: 'no cursor element' };
  const cs = getComputedStyle(cur);
  const r = cur.getBoundingClientRect();
  const node = [...pre.childNodes].find((n) => n.nodeType === 3);
  const data = node ? node.data : '';
  let cellW = 0;
  let endX = null;
  let endY = null;
  if (node && data.length) {
    const first = data.lastIndexOf('\n') + 1;
    if (first < data.length) {
      const a = document.createRange();
      a.setStart(node, first);
      a.setEnd(node, first + 1);
      cellW = a.getBoundingClientRect().width;
    }
    /* WHERE THE LAST VISIBLE CHARACTER OF THE SCREEN IS DRAWN, as its own rect.
     *
     * TWO NAIVE READINGS WERE WRONG BEFORE THIS ONE, in opposite directions, and both were wrong
     * about the SCREEN rather than about the cursor. `data.length` is 11 cells too far right: the
     * line discipline's VERASE writes `\b` space `\b`, so an erased character leaves a SPACE in the
     * buffer past where the cursor now is. Stripping those spaces is then one cell too far LEFT,
     * because the prompt's own trailing space is one of them and it is a real column. So neither
     * end of the text answers "where does the next byte land" — only putting a byte there does,
     * which is what the clause built on this does. */
    const tail = data.slice(first).replace(/ +$/, '');
    if (tail.length > 0) {
      const b = document.createRange();
      b.setStart(node, first + tail.length - 1);
      b.setEnd(node, first + tail.length);
      const rb = b.getBoundingClientRect();
      endX = rb.left;
      endY = rb.top;
    }
  }
  return {
    display: cs.display,
    background: cs.backgroundColor,
    borderWidth: cs.borderTopWidth,
    borderColor: cs.borderTopColor,
    w: r.width, h: r.height, x: r.left, y: r.top,
    cellW, endX, endY,
  };
})()"""

#: A REAL DRAG ACROSS THE FIRST LINE OF THE SCREEN, in viewport coordinates taken from the element's
#: own rect — never from a constant, which is the geometry that does not survive a second engine.
DRAG_POINTS = r"""(() => {
  const pre = document.querySelector('.aero-desktop .terminal');
  const r = pre.getBoundingClientRect();
  const cs = getComputedStyle(pre);
  const line = parseFloat(cs.lineHeight) || 16;
  const y = r.top + parseFloat(cs.paddingTop) + line / 2;
  return { x0: r.left + parseFloat(cs.paddingLeft) + 1, x1: r.left + r.width - 8, y };
})()"""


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

            # ---- 1. THE UP ARROW -----------------------------------------------------------
            # TWO COMMANDS AND NOT ONE: a widget that recalled the line still being typed would
            # satisfy a clause with one, and the arrow must reach the LAST committed command.
            M26.typed(page, "echo first")
            M26.typed(page, "echo second")
            time.sleep(0.4)
            before = page.evaluate(STATE)
            # ENOUGH OUTPUT TO MAKE THE SCREEN SCROLLABLE, or "it did not scroll" is a reading that
            # cannot fail: a `pre` with no overflow has nowhere to scroll to and answers
            # `scrollTop: 0` whether or not the browser took the key. The first run of this probe
            # reported exactly that, with every other reading green.
            for _ in range(4):
                M26.typed(page, "ls /usr/bin")
            time.sleep(0.8)
            armed = page.evaluate(STATE)
            page.press("ArrowUp")
            time.sleep(0.5)
            after = page.evaluate(STATE)
            recalled_line = after["screen"].rsplit("\n", 1)[-1]
            recalled = recalled_line.endswith("ls /usr/bin")
            did_not_scroll = after["scrollTop"] >= armed["scrollTop"]
            scrollable = armed["scrollTop"] > 0
            print()
            print("  the screen was scrollable to begin with :", scrollable,
                  f"(scrollTop {armed['scrollTop']})")
            print("  Up put the last command on the prompt   :", recalled,
                  repr(recalled_line[-40:]))
            print("  ...and did not scroll the screen away   :", did_not_scroll,
                  f"({armed['scrollTop']} -> {after['scrollTop']})")

            # Walk back down: the prompt must come back to the empty line it was on.
            page.press("ArrowDown")
            time.sleep(0.4)
            down = page.evaluate(STATE)
            came_back = not down["screen"].rsplit("\n", 1)[-1].endswith("ls /usr/bin")
            print("  Down walked back to the typed line      :", came_back)

            # ---- 2. THE BLOCK CURSOR, FILLED -----------------------------------------------
            # The keyboard is still in the terminal here: nothing above moved it.
            cur_on = page.evaluate(CURSOR)
            if cur_on.get("error"):
                print("FATAL the cursor:", cur_on)
                return 4
            cursor_drawn = (cur_on["display"] == "block"
                            and cur_on["w"] > 0 and cur_on["h"] > 0)
            cursor_is_one_cell = cur_on["cellW"] > 0 and abs(cur_on["w"] - cur_on["cellW"]) < 0.5
            cursor_filled = (cur_on["background"] == "rgb(0, 0, 0)"
                             and cur_on["borderWidth"] == "0px")
            print()
            print("  the cursor is a drawn block             :", cursor_drawn,
                  f"({cur_on['w']:.2f} x {cur_on['h']:.2f} px)")
            print("  ...one measured cell wide               :", cursor_is_one_cell,
                  f"(cell {cur_on['cellW']:.2f} px)")
            print("  ...and SOLID while focused              :", cursor_filled,
                  f"({cur_on['background']}, border {cur_on['borderWidth']})")

            # ---- 3. AND IT IS WHERE THE NEXT BYTE LANDS ------------------------------------
            # THE DEFINITION, PUT TO THE SCREEN RATHER THAN DERIVED. One printable key: the
            # character the pty echoes must be drawn in the cell the block was occupying, and the
            # block must then be one cell to the right of it. No arithmetic over `col` and no end
            # of the text node — both of those were wrong, in opposite directions, before this.
            #
            # IT IS ALSO A READING ABOUT THE PTY AND NOT THE KEYBOARD (constraint 161): `write` is
            # the only writer of `col`, so the echo is what moved the block.
            page.type_keys("x")
            time.sleep(0.5)
            cur_typed = page.evaluate(CURSOR)
            landed_in_the_block = (cur_typed.get("endX") is not None
                                   and abs(cur_typed["endX"] - cur_on["x"]) < 0.5
                                   and abs(cur_typed["endY"] - cur_on["y"]) < 0.5)
            moved_one_cell = (cur_on["cellW"] > 0
                              and abs(cur_typed["x"] - cur_on["x"] - cur_on["cellW"]) < 0.5)
            cursor_showed_the_landing = landed_in_the_block and moved_one_cell
            print("  ...and the echoed byte landed IN it     :", cursor_showed_the_landing,
                  f"(block was x {cur_on['x']:.2f}, byte drawn at {cur_typed.get('endX')}, "
                  f"block now {cur_typed.get('x', 0):.2f})")
            # Leave the line as it was found, so the drag below marks the screen and not a draft.
            page.press("Backspace")
            time.sleep(0.4)

            # ---- 2. THE SELECTION ----------------------------------------------------------
            pts = page.evaluate(DRAG_POINTS)
            for kind, x in (("mousePressed", pts["x0"]), ("mouseMoved", (pts["x0"] + pts["x1"]) / 2),
                            ("mouseMoved", pts["x1"]), ("mouseReleased", pts["x1"])):
                page.call("Input.dispatchMouseEvent", type=kind, x=x, y=pts["y"],
                          button="left", buttons=1, clickCount=1)
                time.sleep(0.05)
            time.sleep(0.3)
            focused = page.evaluate(STATE)
            selected_text = len(focused["text"]) > 0
            filled_while_focused = selected_text and focused["boxes"] == 0 \
                and not focused["idleClass"]
            print()
            print("  a mouse drag marked text                :", selected_text,
                  repr(focused["text"][:40]))
            print("  ...drawn FILLED while focused           :", filled_while_focused,
                  f"(boxes {focused['boxes']}, idle {focused['idleClass']})")

            # MOVE THE KEYBOARD AWAY AND KEEP THE SELECTION. Focusing the taskbar's own orb is a
            # reader's real gesture and leaves the document selection alone.
            page.evaluate("(() => { const o = document.querySelector('.start-orb, .taskbar');"
                          " if (o) { o.tabIndex = -1; o.focus(); } })()")
            time.sleep(0.4)
            idle = page.evaluate(STATE)
            outlined_while_idle = idle["idleClass"] and idle["boxes"] > 0
            print("  ...and OUTLINED once it is not          :", outlined_while_idle,
                  f"(boxes {idle['boxes']}, idle {idle['idleClass']})")
            print("  the screen's own `user-select`          :", focused["selectable"])

            # ---- 4. THE BLOCK CURSOR, OUTLINED ---------------------------------------------
            # The same element, the same cell, and the keyboard is now on the taskbar.
            cur_off = page.evaluate(CURSOR)
            cursor_outlined = (cur_off.get("background") == "rgba(0, 0, 0, 0)"
                               and cur_off.get("borderWidth") == "1px"
                               and cur_off.get("borderColor") == "rgb(0, 0, 0)")
            # AND IT DID NOT MOVE OR RESIZE. `box-sizing: border-box` is what makes the outline grow
            # inward; without it the block is two pixels wider when a window loses the keyboard.
            cursor_same_box = (cursor_drawn and abs(cur_off.get("w", 0) - cur_on["w"]) < 0.5
                               and abs(cur_off.get("x", 0) - cur_on["x"]) < 0.5)
            print()
            print("  the cursor is OUTLINED while idle       :", cursor_outlined,
                  f"({cur_off.get('background')}, border {cur_off.get('borderWidth')})")
            print("  ...over exactly the same cell           :", cursor_same_box,
                  f"({cur_on['w']:.2f} -> {cur_off.get('w', 0):.2f} px)")

            readings = {
                "recalled": recalled,
                "didNotScroll": did_not_scroll and scrollable,
                "cameBack": came_back,
                "selectedText": selected_text,
                "filledWhileFocused": filled_while_focused,
                "outlinedWhileIdle": outlined_while_idle,
                "cursorDrawn": cursor_drawn,
                "cursorIsOneCell": cursor_is_one_cell,
                "cursorShowedTheLanding": cursor_showed_the_landing,
                "cursorFilledWhileFocused": cursor_filled,
                "cursorOutlinedWhileIdle": cursor_outlined,
                "cursorKeptItsCell": cursor_same_box,
            }
            print()
            if control:
                c = CONTROLS[control]
                moved = sorted(n for n, v in readings.items() if not v)
                print("moved:", moved)
                good = moved == sorted(c["moves"])
                print("declared:", sorted(c["moves"]))
                print("VERDICT:", "the proof SUCCEEDED" if good else "the control proved nothing")
                return 0 if good else 4
            bad = [n for n, v in readings.items() if not v]
            print("VERDICT:", "ok" if not bad else f"BAD: {bad}")
            return 0 if not bad else 1
    finally:
        httpd.shutdown()


if __name__ == "__main__":
    raise SystemExit(main())
