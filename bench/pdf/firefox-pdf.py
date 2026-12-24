#!/usr/bin/env python3
"""Does a PDF read inside a real process, in a second engine, at a real prompt?

    pkill -9 -f "showup-firefox-"
    python3 bench/pdf/firefox-pdf.py
    python3 bench/pdf/firefox-pdf.py --headed

Run the pkill on its OWN line, never in a compound command: `pkill -f` matches the whole command
line, so a compound containing the pattern kills the shell running it (CLAUDE.md).

What this reaches that `bench/pdf/probe.mjs` cannot. That probe drives `src/views/pdf.mjs` under
plain node, where every binding exists. A real process runs in a realm `src/libos/lockdown.mjs` has
stripped, loaded through `src/kernel/exec.mjs`'s allowlist, reading a file out of a provider mount
over HTTP range requests, in an engine the registered suite never drives. Each of those four is a
way the parse can be correct and still not run, and none of them is visible from node:

  - a view named in `PROGRAM_IMPORTS` but not preloaded by `src/libos/process.mjs` is fetched per
    spawned process, or fails to link at all
  - a binding the parse needs that the strip removed answers -ENOEXEC or faults the process
  - a file the manifest does not carry is simply never fetched, and the read answers -ENOENT
  - an engine difference in `String.prototype.normalize`, `TextDecoder` or typed-array behaviour
    changes what the fold produces

`--text` is the verb under test because its output is WORDS rather than pixels, and a window
manager cannot be checked by screenshot (CLAUDE.md): an inert window and a working one are the same
picture, where a line of the document's own text at a prompt is not.

Every case carries its own negative half, which is `bench/m14-shell/coreutils.py`'s rule and the
reason the refusals are here beside the readings. A row that only asserts the happy path passes for
a program that prints a success it did not have -- and this program's whole claim is that it says
what it could NOT read, so the refusals are the half that matters.
"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import re
import sys
import threading
import time

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parent.parent
sys.path.insert(0, str(REPO / "scripts"))

import bidi   # noqa: E402
import serve  # noqa: E402

TERM_AT = """JSON.stringify((() => {
  const t = document.querySelector('.terminal')
  if (!t) return null
  const r = t.getBoundingClientRect()
  return { x: Math.round(r.left + 30), y: Math.round(r.top + 20) }
})())"""

SCREEN = "(document.querySelector('.terminal') || {}).textContent || ''"

#: The document is `src/share/sample.pdf` and every string below is one `scripts/mkpdf.py` wrote.
#: A string read back off this parse would be a figure the subject cannot fail.
SAMPLE = "/usr/share/sample.pdf"

#: (command, [substrings that must appear], [substrings that must NOT])
CASES = [
    # ---- the document reads, and the words are the document's -----------------------------
    ("pdfview --text %s | head -4" % SAMPLE,
     ["Reading a PDF in web-os", "page 1 of 3"], ["pdfview:", "ENOENT", "ENOEXEC"]),
    # The page the form XObject is on. Its text is drawn under the form's own matrix, so a parser
    # that ignored `Do` prints the heading and not this line -- which is why both are asserted.
    ("pdfview --text %s | tail -6" % SAMPLE,
     ["inside a form XObject", "page 3 of 3"], ["pdfview:"]),
    # The WinAnsi high bytes. 0x93, 0x94 and 0x97 are a left double quote, a right one and an em
    # dash, none of which Latin-1 has at those positions, so the line is the gate on `charsOf`'s
    # WinAnsi table.
    #
    # THIS ASSERTED `""--` UNTIL THE ASCII FOLD WAS REMOVED, and it is the one clause in this suite
    # that reaches the whole route those characters travel: the parse, a real process in M6's
    # stripped realm, `std.say`, the pty, the line discipline and the terminal's own decoder, in a
    # second engine. A `?` here would mean something between them is byte-oriented. The refusal
    # string stays `?` for the same reason it always did -- it is what a fold WOULD produce.
    ('pdfview --text %s | grep "WinAnsi bytes"' % SAMPLE, ["“”—"], ["?"]),
    # A TJ array's kerning offsets. A parser reading only `Tj` drops this line entirely.
    ("pdfview --text %s | grep Kerned" % SAMPLE, ["Kerned", "TJ", "offsets"], []),
    # What the page holds and the program did not draw, counted on its own line. The curve is
    # `scripts/mkpdf.py`'s one Bezier and the figure is that script's.
    ("pdfview --text %s | grep curve" % SAMPLE, ["1 curve(s)"], []),

    # ---- the refusals, each by name ---------------------------------------------------------
    # A PNG is not a PDF. The refusal must name the missing header rather than print nothing.
    ("pdfview --text /usr/share/logo.png", ["%PDF"], ["Reading a PDF"]),
    # A path that is not there answers the kernel's own errno, by name.
    ("pdfview --text /usr/share/nothing.pdf", ["ENOENT"], []),

    # ---- the page is reachable, which is two edits and fires only once both exist -----------
    ("man pdfview | head -3", ["pdfview"], ["ENOENT"]),
    # A row of the KEYS table, by its own words. The first form of this case was
    # `man pdfview | grep -c Tj` with an EMPTY `musts`, which can only fail on the literal ENOENT:
    # the page contains no `Tj`, `grep -c` printed `0`, and the row reported ok over content that
    # was never there. A critic found it. An empty `musts` asserts nothing and must not be written.
    ('man pdfview | grep "the next page"', ["the next page"], ["ENOENT"]),
]


#: The ink on a named window's own canvas, as the count of pixels that are not its most common
#: colour, plus the window's title. Returned as one object so the title and the pixels come from the
#: SAME window rather than from two lookups that could resolve differently.
#:
#: Why pixels at all, given that a window manager cannot be checked by screenshot. That rule is
#: about a FRAME -- an inert frame and a working one are the same picture -- and this is not about
#: the frame. "Did the parse reach the canvas" has no other reading available from outside the
#: process: the surface report is exposed only on the proof pages, and a window that opened
#: with a correct title over a blank canvas is exactly the failure a title check passes.
#:
#: The most common colour is the paper, whatever the scheme resolved to, so the count is not keyed
#: on a palette constant this driver would then be restating.
#: `__TITLE__` is substituted by `str.replace` and NOT by `%`-formatting. The template is
#: JavaScript with comments in it, and a `%` anywhere in those comments makes `%`-formatting
#: raise `not enough arguments for format string` -- which it did, from the word `85%`.
INK_AT = """JSON.stringify((() => {
  const frames = Array.from(document.querySelectorAll('.window'))
  const hit = frames.find((f) => {
    const h = f.querySelector('.window-title')
    return h && h.textContent.indexOf(__TITLE__) >= 0
  })
  if (!hit) return { found: false, titles: frames.map((f) => {
    const h = f.querySelector('.window-title')
    return h ? h.textContent : ''
  }) }
  const c = hit.querySelector('canvas')
  if (!c) return { found: true, canvas: false }
  const g = c.getContext('2d')
  const d = g.getImageData(0, 0, c.width, c.height).data
  const tally = new Map()
  for (let i = 0; i < d.length; i += 4) {
    const k = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2]
    tally.set(k, (tally.get(k) || 0) + 1)
  }
  let paper = 0
  let most = -1
  for (const [k, n] of tally) if (n > most) { most = n; paper = k }
  let ink = 0
  for (const [k, n] of tally) if (k !== paper) ink += n
  // ...and the same count confined to the page area, which is everything above the status band.
  // The band is the one thing a document with no pages still draws, so a whole-canvas count
  // cannot tell a drawn page from a drawn refusal and this is the reading that can.
  /* Two regions, and the gap between them is what makes either reading mean anything.
   *
   * The band is `BAND_H_CSS` (22) CSS px tall at the foot of the canvas, so at any device-pixel
   * ratio of 1 or more the last 18 device rows are inside it and nothing else is. A cut at 0.85 of
   * the height was tried first and is wrong: on a 664 px canvas it put 78 rows of page above
   * the band into the band's count, so with the status line clipped away the band still read
   * 636 ink px and the clause passed. Measured, with the defect in place.
   *
   * `page` stops 26 rows short for the same reason from the other side, leaving 8 rows nothing is
   * credited with rather than letting one region's ink answer for the other. */
  const bandTop = Math.max(0, c.height - 18)
  const pageEnd = Math.max(0, c.height - 26)
  let above = 0
  for (let i = 0; i < pageEnd * c.width * 4; i += 4) {
    const k = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2]
    if (k !== paper) above += 1
  }
  let below = 0
  for (let i = bandTop * c.width * 4; i < d.length; i += 4) {
    const k = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2]
    if (k !== paper) below += 1
  }
  return {
    found: true, canvas: true, w: c.width, h: c.height,
    colours: tally.size, ink: ink, above: above, below: below,
    title: (hit.querySelector('.window-title') || {}).textContent || '',
  }
})())"""


#: Click the maximize button of the window whose title holds `__TITLE__`, and report the canvas
#: size afterwards. `.window-max` is the class `src/wm/window.mjs` gives it.
MAXIMIZE = """JSON.stringify((() => {
  const frames = Array.from(document.querySelectorAll('.window'))
  const hit = frames.find((f) => {
    const h = f.querySelector('.window-title')
    return h && h.textContent.indexOf(__TITLE__) >= 0
  })
  if (!hit) return { found: false }
  const b = hit.querySelector('.window-max')
  if (!b) return { found: true, button: false }
  b.click()
  return { found: true, button: true }
})())"""


def max_phase(ff, at, bad: list[str]) -> int:
    """Does a MAXIMIZED window still draw the document's own glyphs?

    This is the reader's second report, as a browser clause. A page bitmap used to be bounded
    against the whole data budget rather than one strip against one object, so every window past a
    postcard drew no bitmap at all and the page reverted to the shell's substitute typeface. At the
    driver's default window the surface is small enough that the defect does not appear, which is
    exactly why the ink phase above could not see it -- the window has to be made BIG.

    What this can and cannot prove, stated because the first form of it claimed the second.

    It proves the viewer survives a geometry change and still draws a page: the canvas really
    changes size and the page area still has ink.

    It does NOT prove the page bitmap was accepted. A refused bitmap falls back to `DL_TEXT`, which
    draws onto the same canvas, so ink is present either way -- and `src/share/sample.pdf` embeds no
    font program at all, being set in a standard-14 face, so every one of its runs falls back
    whatever the geometry does. The clause that discriminates is `bench/pdf/probe.mjs`'s
    `every window a reader can make still gets a page bitmap`, which reads `stripPlan` for the
    geometries a reader produces and has `--control budget-bounds-the-page` behind it.

    The first form asserted that a bigger canvas carries MORE ink, which is also false: maximizing
    here gives 1330 by 633 against 548 by 664 -- wider and SHORTER -- and a page fitted to a shorter
    box is drawn smaller. It failed over correct behaviour.
    """
    ff.click(at["x"], at["y"])
    time.sleep(0.2)
    ff.type_keys("pdfview %s &\n" % SAMPLE)
    small = None
    for _ in range(60):
        time.sleep(0.25)
        small = ff.evaluate(INK_AT.replace("__TITLE__", json.dumps(SAMPLE)))
        if small and small.get("found") and small.get("canvas"):
            break
    if not small or not small.get("canvas"):
        bad.append("the viewer did not open for the maximize phase")
        print("%-20s BAD  no window" % "maximized")
        return 1
    got = ff.evaluate(MAXIMIZE.replace("__TITLE__", json.dumps(SAMPLE)))
    if not got or not got.get("button"):
        bad.append("the viewer window has no maximize button")
        print("%-20s BAD  no maximize button" % "maximized")
        return 1
    big = None
    for _ in range(60):
        time.sleep(0.25)
        big = ff.evaluate(INK_AT.replace("__TITLE__", json.dumps(SAMPLE)))
        if big and big.get("canvas") and big["w"] > small["w"]:
            break
    if not big or not big.get("canvas"):
        bad.append("the viewer's canvas was unreadable after maximizing")
        print("%-20s BAD  no canvas" % "maximized")
        return 1
    print("%-20s %dx%d -> %dx%d  page ink %d -> %d"
          % ("maximized", small["w"], small["h"], big["w"], big["h"],
             small["above"], big["above"]))
    if big["w"] <= small["w"]:
        bad.append("maximizing did not make the canvas wider (%d then %d)"
                   % (small["w"], big["w"]))
    elif big["above"] <= 0:
        bad.append("a maximized window drew no ink in its page area at all")
    elif big["below"] <= 0:
        bad.append("a maximized window drew no status band")
    ff.type_keys("q")
    time.sleep(0.4)
    return 2


def ink_phase(ff, at, bad: list[str]) -> int:
    """Open the viewer on a document and on bytes that are not one, and read both canvases.

    The second half is the control and it is not optional. A clause that only asserts "the page
    drew something" passes for a viewer that fills its canvas with one rectangle, so the reading
    is a COMPARISON: a document with three pages of text must put far more distinct colours and
    far more ink on its canvas than a file with no pages at all, which draws only the status band
    saying so. Both windows are opened by the same program through the same path, so the only
    thing that differs between the two readings is what the parse found.
    """
    ran = 0
    seen = {}
    for label, operand in (("document", SAMPLE), ("no pages", "/usr/share/logo.png")):
        # The terminal is re-focused before every command, and skipping it cost this phase its
        # control half: opening the viewer moves focus to the new window, so the second command was
        # typed into a window that reads `q` and nothing else, and the clause reported "no window"
        # over a program that had never been asked to start.
        ff.click(at["x"], at["y"])
        time.sleep(0.2)
        ff.type_keys("pdfview %s &\n" % operand)
        got = None
        for _ in range(60):
            time.sleep(0.25)
            got = ff.evaluate(INK_AT.replace("__TITLE__", json.dumps(operand)))
            if got and got.get("found") and got.get("canvas"):
                break
        ran += 1
        if not got or not got.get("found"):
            bad.append("no window titled %s; titles were %s"
                       % (operand, got.get("titles") if got else "unreadable"))
            print("%-20s BAD  no window" % label)
            continue
        if not got.get("canvas"):
            bad.append("the %s window has no canvas" % label)
            print("%-20s BAD  no canvas" % label)
            continue
        seen[label] = got
        print("%-20s %dx%d  ink %d px (%d page, %d band)  %d colour(s)"
              % (label, got["w"], got["h"], got["ink"], got["above"], got["below"],
                 got["colours"]))
        # Close it, so the next window is found by its own title and not by a stale one.
        ff.type_keys("q")
        time.sleep(0.4)

    if "document" in seen and "no pages" in seen:
        doc = seen["document"]
        bare = seen["no pages"]
        if not doc["ink"] > bare["ink"] * 3:
            bad.append("a three-page document drew %d ink px against %d for a file with no pages; "
                       "the parse is not reaching the canvas" % (doc["ink"], bare["ink"]))
        # The page area is the clause that discriminates, and the colour count was the clause
        # that did not: 176 against 166 over the whole canvas, a margin antialiasing on the status
        # band alone accounts for. Above the band a document has its text and a refusal has
        # nothing, so the two populations are separated by the thing the reading is about.
        # The band is asserted on both windows, and it is the clause a critic's finding bought.
        # `DL_CLIP` intersects and never replaces, so a band region pushed after the page's region
        # resolves to an empty one and the whole status line vanishes -- on every page that
        # RENDERS, and on no page that does not, because the page clip is what it is intersected
        # with. A reading taken only from the page area therefore passed over a window with no
        # status line at all. Both windows draw a band; neither may draw none.
        for label, got in seen.items():
            if not got["below"] > 0:
                bad.append("the %s window drew no ink in its status band; the band is clipped away"
                           % label)
        if not doc["above"] > bare["above"] * 10:
            bad.append("above the status band a three-page document drew %d ink px against %d "
                       "for a file with no pages; the page is not reaching the canvas"
                       % (doc["above"], bare["above"]))
        ran += 2
    return ran


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--url", default="")
    ap.add_argument("--only", default="", help="run only cases whose command contains this")
    args = ap.parse_args(argv)

    httpd = None
    url = args.url
    if not url:
        os.chdir(REPO)
        httpd = serve.Server(("127.0.0.1", 0), serve.Handler)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        url = "http://127.0.0.1:%d/www/m14.html" % httpd.server_address[1]
    print("url      %s" % url)

    bad: list[str] = []
    ran = 0
    try:
        with bidi.Firefox(headless=not args.headed, width=1560, height=1010) as ff:
            ff.navigate(url)
            at = None
            deadline = time.time() + 90
            while time.time() < deadline:
                at = ff.evaluate(TERM_AT)
                if at:
                    break
                time.sleep(0.5)
            if not at:
                print("no terminal on the page")
                return 1
            ff.click(at["x"], at["y"])
            time.sleep(0.3)

            for cmd, musts, musnts in CASES:
                if args.only and args.only not in cmd:
                    continue
                ff.type_keys(cmd + "\n")
                # Wait for the PROMPT and not for a timer, which is `coreutils.py`'s rule: a command
                # slower than a guess has its output read as the next command's.
                # The output is taken from the LAST echo of the command, and not from a length
                # recorded before it was typed.
                #
                # A stored length assumes the terminal's text only ever grows. It does not: the
                # widget trims its scrollback, and once it does, the index points into the middle
                # of some earlier line and the slice is empty. Measured -- the first few cases of
                # a run passed and every case after them reported no output at all, while each one
                # passed in isolation under `--only`. Anchoring on the echo is robust to a trim
                # because the echo moves with it.
                out = ""
                returned = False
                for _ in range(60):
                    time.sleep(0.15)
                    screen = ff.evaluate(SCREEN, raw=True)
                    cut = screen.rfind(cmd)
                    out = screen[cut + len(cmd):] if cut >= 0 else ""
                    if re.search(r"\$ $|\$\s*$", out) and len(out.strip()) > 0:
                        returned = True
                        break
                ran += 1
                # A prompt that never came back is a failure and not a slow pass. Without it the
                # loop fell through on timeout and scored whatever partial text the last poll saw,
                # so a command that hung was judged on half its own output.
                if not returned:
                    bad.append("%r never returned a prompt within 9 s" % cmd)
                flat = " ".join(out.split())
                # The slice starts just past the echoed command, so the echo is already gone and
                # a `musnt` naming a string that appears in the command cannot fire on it.
                body = out
                missing = [m for m in musts if m not in body]
                present = [m for m in musnts if m in body]
                ok = not missing and not present
                print("%-52s %s" % (cmd[:52], "ok" if ok else "BAD"))
                if not ok:
                    print("    got: %s" % flat[:300])
                    if missing:
                        bad.append("%r did not print %s" % (cmd, missing))
                    if present:
                        bad.append("%r printed %s and should not have" % (cmd, present))
            if not args.only:
                print("")
                ran += ink_phase(ff, at, bad)
                ran += max_phase(ff, at, bad)
            ff.screenshot(HERE / "firefox-pdf.png")
    finally:
        if httpd is not None:
            httpd.shutdown()

    print("\n%d case(s) run" % ran)
    # A selector that matched nothing is not a pass. Zero cases, an empty `bad`, and the success
    # line printed is a green second-engine gate over a run that drove nothing at all.
    if ran == 0:
        print("BAD  no case ran; --only %r matched nothing" % args.only)
        return 1
    if bad:
        for line in bad:
            print("BAD  %s" % line)
        return 1
    print("a PDF reads inside a real process, in a second engine, at a real prompt")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
