#!/usr/bin/env python3
"""CAN A READER EDIT TEXT AND DRAG A SCROLL BAR IN FIREFOX? The second engine, on the bare URL.

    pkill -9 -f "showup-firefox-"            # ON ITS OWN LINE. See CLAUDE.md.
    python3 bench/m29-editor/firefox-editor.py
    python3 bench/m29-editor/firefox-editor.py --headed
    python3 bench/m29-editor/firefox-editor.py --prove-failure

WHY THIS FILE EXISTS. CLAUDE.md makes a second engine a condition of reporting a milestone done and
records the bill for skipping it: M4a shipped a window that could not be dragged in Firefox, M6
shipped a policy under which no process started there, M11 and M12 each failed on an engine whose
feature was fine because a geometry was derived from a CONSTANT measured at dpr 2, and M17's bare URL
threw in BOTH engines while the `?proofs=1` suite stayed green. Five milestones, every Chrome
expectation green each time, every one found by a human opening the page.

WHAT MAKES THIS MILESTONE THE LIKELIEST REPEAT, AND IT IS NOT THE EDITING. The caret's x is a sum of
advances out of `/dev/advance`, and that table is indexed in SURFACE px — so the row that prices the
run is `round(TEXT_PX * dpr)`, which is 24 in Chrome here and 12 in Firefox (constraint 264). A caret
placed from a cell measured at one ratio is in the wrong column at the other, with every Chrome
expectation green. Same shape for the bars: a thumb's position is `travel * offset / max` and
`travel` is a track length in surface px.

SO THIS GATE ASSERTS NO NUMBER THAT COULD BE RATIO-SHAPED. It asserts that a click lands on the
column the page says it aimed at, that an arrow moves the caret by exactly one, that a wheel changes
which line is first, and that a dragged thumb moves and takes the document with it — all through
`M29.editorState()` and `M29.aimAt()`, which the page publishes and which are derived from
`EDITOR_METRICS`. A script here with its own copy of where a thumb is and how wide a cell is would
assert the wrong pixel the first time either moved, which is the drift CLAUDE.md's single-source
table exists to stop (`M22.aimAt` and `M23.blitReadback` are the precedent).

WHAT IS ASSERTED, all on the BARE URL, which is the product (constraint 283):

  1. the desktop reaches `phase: live` with no thrown module, and the editor is SURFACED and drawing
     — M17's bill restated, and the one clause that is about the path a reader takes;
  2. the file OPENS AT THE TOP: its first line is drawn and the status strip reads `Ln 1, Col 1`;
  3. both scroll bars are drawn and BOTH thumbs are shorter than their tracks, which is what says
     both axes overflow rather than that a bar was painted;
  4. a REAL click in a drawn line puts the caret on that line, past column 1;
  5. a REAL Right arrow moves it by exactly one column — the keysym path, which a TEXT window could
     never deliver;
  6. REAL typing changes the line that was clicked and only that line;
  7. a REAL wheel scrolls: the first drawn line is no longer the file's first;
  8. a REAL drag of the vertical thumb scrolls the document AND moves the thumb;
  9. a REAL drag of the horizontal thumb moves the drawn runs LEFT — the "side to side" half.

`--prove-failure` loads the same URL with `?thumb_at_top=1`, which is `editor --thumb-at-top`: both
thumbs are drawn at their tracks' start whatever the offset is. Clauses 1 through 7 MUST hold and the
THUMB halves of 8 and 9 MUST go red while their DOCUMENT halves hold — because a reader in that world
can drag the bar, watch the document move, and watch the thumb stay put, which is the half the owner
reported missing. It exits 0 when the proof SUCCEEDED; non-zero is reserved for a proof that failed.

IT KILLS NOTHING. `scripts/bidi.py` launches its own Firefox with
`--profile $TMPDIR/showup-firefox-XXXX`, so the only safe pattern is that prefix and it is the
caller's to run, on its own line — a bare `firefox` pattern matches the shell running the command and
`"Firefox.app"` matches the reader's own browser, which CLAUDE.md records costing a reader their tabs.
"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import sys
import threading
import time

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts"))

import bidi   # noqa: E402  (the path has to be set up first)
import serve  # noqa: E402

HERE = pathlib.Path(__file__).resolve().parent

#: What the bare URL opens, and the first line it must draw. The PATH is `std.docPathFor('editor')`
#: and the line is the first line of `src/doc/editor.txt`; both are read off disk below rather than
#: restated, so a file edited in that directory cannot make this gate assert a line nothing holds.
DOC = "/usr/doc/editor.txt"
DOC_SOURCE = REPO / "src" / "doc" / "editor.txt"

#: WHICH DRAWN LINE THE CLICK AIMS AT, as a position in the DRAWN set.
#:
#: A DRAWN RUN IS NOT A DOCUMENT LINE, AND THIS GATE LEARNED IT THE USEFUL WAY. `paint` skips an
#: EMPTY line — it costs a run and draws nothing — and `src/doc/editor.txt`'s second line is blank,
#: so drawn run 1 is document line 3. The first version of the clause below asserted `ln === 2` and
#: went red over a click that had worked perfectly: measured `Ln 3, Col 2`.
#:
#: SO THE CLAUSE IS ON THE TEXT AND NOT ON THE NUMBER, which is the stronger statement anyway: the
#: caret landed on the line whose GLYPHS were under the pointer. The driver has the file's lines off
#: disk and the page publishes the drawn ones, so the two can be joined without either side
#: restating the other's geometry.
CLICK_AT = 1

#: What is typed into the line the click reached. Short, and nothing a `.txt` of key bindings holds
#: already — so "the line changed" cannot be satisfied by a line that was already like that.
TYPED = "M29FF"

#: How far the wheel turns, in CSS px. WebDriver BiDi's `scroll` takes CSS px where CDP's takes
#: DEVICE px (constraint 297), so this is the engine's own unit and needs no ratio — which is also
#: why the clause below is "the first line changed" and not a distance.
WHEEL_CSS = 64


def state(fx) -> dict:
    """What the page says about its editor, through the function the page publishes."""
    return fx.evaluate("JSON.stringify(globalThis.M29.editorState())") or {}


def aim(fx, what: str, arg: float = 0) -> dict:
    row = fx.evaluate("JSON.stringify(globalThis.M29.aimAt(%s, %s))"
                      % (json.dumps(what), json.dumps(arg))) or {}
    if row.get("error"):
        raise bidi.BidiError("aimAt(%r, %r): %s" % (what, arg, row["error"]))
    return row


def wait_live(fx, timeout: float) -> dict:
    read = ("JSON.stringify({state: String(globalThis.M29.state || ''),"
            " phase: String(globalThis.M29.phase || ''), why: String(globalThis.M29.why || ''),"
            " win: globalThis.M29.win || 0, argv: globalThis.M29.argv || [],"
            " dpr: window.devicePixelRatio,"
            " hasState: typeof globalThis.M29.editorState === 'function'})")
    deadline = time.monotonic() + timeout
    row = {}
    while time.monotonic() < deadline:
        row = fx.evaluate(read) or {}
        if row.get("hasState") or row.get("state") in ("error", "aborted"):
            return row
        time.sleep(0.15)
    return row


def settled(fx, timeout: float = 6.0) -> dict:
    """Poll until the batch count stops moving, then hand back the state.

    A REPAINT AND NOT A SLEEP. A gesture's effect reaches the canvas through the kernel and back, so
    a fixed wait is a reading of whichever side of that round trip the clock landed on.
    """
    deadline = time.monotonic() + timeout
    last = -1
    row = {}
    while time.monotonic() < deadline:
        row = state(fx)
        now = int(row.get("batches") or 0)
        if now == last:
            return row
        last = now
        time.sleep(0.25)
    return row


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--prove-failure", action="store_true",
                    help="load ?thumb_at_top=1: the THUMB halves of clauses 8 and 9 MUST go red "
                         "and every DOCUMENT half MUST hold")
    ap.add_argument("--timeout", type=float, default=120.0)
    ap.add_argument("--port", type=int, default=0)
    ap.add_argument("--out", default=str(HERE / "results-firefox.json"))
    args = ap.parse_args(argv)

    if bidi.find_firefox() is None:
        print("no Firefox on this machine; nothing was measured")
        return 3
    if not DOC_SOURCE.exists():
        print("%s is not on disk, so there is no first line to assert" % DOC_SOURCE)
        return 3
    file_lines = DOC_SOURCE.read_text(encoding="utf-8").splitlines()
    first_line = file_lines[0]

    os.chdir(REPO)
    httpd = serve.Server(("127.0.0.1", args.port), serve.Handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()

    url = "http://127.0.0.1:%d/www/m29.html" % port
    if args.prove_failure:
        url += "?thumb_at_top=1"
    print("url      %s" % url)
    print("doc      %s  first line %r" % (DOC, first_line))

    clauses: dict = {}
    report = {"url": url, "proveFailure": args.prove_failure, "doc": DOC,
              "firstLine": first_line}

    with bidi.Firefox(headless=not args.headed) as fx:
        fx.navigate(url)
        live = wait_live(fx, args.timeout)
        report["page"] = live
        print("firefox  dpr %s" % live.get("dpr"))
        print("phase    %s  state %s  win %s" % (live.get("phase"), live.get("state"),
                                                 live.get("win")))
        print("argv     %s" % json.dumps(live.get("argv")))
        if live.get("why"):
            print("why      %s" % live["why"])
        if not live.get("hasState"):
            print("\nthe page never published `M29.editorState`, so nothing below was measured")
            report["clauses"] = {}
            pathlib.Path(args.out).write_text(json.dumps(report, indent=1) + "\n")
            return 4

        opened = settled(fx)
        report["opened"] = opened
        print("status   %r" % opened.get("status"))
        print("lines    %d drawn, first %r" % (len(opened.get("lines") or []),
                                               (opened.get("lines") or [""])[0]))
        print("thumbs   v=%s  h=%s  tracks=%s"
              % (json.dumps(opened.get("thumbs", {}).get("v")),
                 json.dumps(opened.get("thumbs", {}).get("h")),
                 json.dumps(opened.get("tracks"))))

        # ---- 1. the product's own path ------------------------------------------------------
        clauses["theDesktopReachedLiveWithTheEditorDrawing"] = (
            live.get("phase") == "live" and not live.get("why")
            and int(opened.get("batches") or 0) > 0
            and bool(opened.get("clip")))

        # ---- 2. it opens at the top ---------------------------------------------------------
        drawn = opened.get("lines") or []
        clauses["theFileOpensAtTheTop"] = (
            bool(drawn) and drawn[0] == first_line
            and opened.get("ln") == 1 and opened.get("col") == 1)

        # ---- 3. both bars, both short -------------------------------------------------------
        vt = (opened.get("thumbs") or {}).get("v")
        ht = (opened.get("thumbs") or {}).get("h")
        tracks = opened.get("tracks") or {}
        clauses["bothBarsAreDrawnAndBothThumbsAreShort"] = (
            bool(vt) and bool(ht)
            and vt["h"] < float(tracks.get("v") or 0) - 1
            and ht["w"] < float(tracks.get("h") or 0) - 1)

        # ---- 4. a real click places the caret ------------------------------------------------
        # NOT THE FIRST DRAWN LINE, so "it found the line" is not satisfied by the line the caret
        # was already on. `aimAt('line', n)` is four CSS px into that run's own box, which is past
        # column 1 at every ratio — the page computes it, so this script needs no cell.
        #
        # AND THE CLAUSE IS THE LINE'S TEXT AND NOT ITS NUMBER. See `CLICK_AT`: an empty document
        # line draws no run, so the nth run is not the nth line, and the reading that matters is
        # that the caret landed on the line whose GLYPHS were under the pointer.
        aimed_text = (drawn[CLICK_AT] if len(drawn) > CLICK_AT else None)
        fx.click(**aim(fx, "line", CLICK_AT))
        placed = settled(fx)
        report["placed"] = placed
        report["aimedText"] = aimed_text
        caret_line = (file_lines[placed["ln"] - 1]
                      if isinstance(placed.get("ln"), int) and 1 <= placed["ln"] <= len(file_lines)
                      else None)
        print("click    status %r" % placed.get("status"))
        print("         aimed at %r, caret landed on %r" % (aimed_text, caret_line))
        clauses["aRealClickPlacedTheCaretOnTheLineItWasAimedAt"] = (
            aimed_text is not None and caret_line == aimed_text
            and (placed.get("col") or 0) > 1)

        # ---- 5. a real arrow moves it by one -------------------------------------------------
        fx.press("ArrowRight")
        stepped = settled(fx)
        report["arrow"] = stepped
        print("arrow    status %r" % stepped.get("status"))
        clauses["aRealArrowMovedTheCaretByOne"] = (
            stepped.get("ln") == placed.get("ln")
            and (stepped.get("col") or 0) == (placed.get("col") or 0) + 1)

        # ---- 6. real typing changes that line and no other -----------------------------------
        before_lines = list(stepped.get("lines") or [])
        for ch in TYPED:
            fx.press(ch)
        typed = settled(fx)
        report["typed"] = typed
        after_lines = list(typed.get("lines") or [])
        changed = [i for i, (a, b) in enumerate(zip(before_lines, after_lines)) if a != b]
        print("typed    changed line(s) %s" % changed)
        clauses["realTypingChangedThatLineAndNoOther"] = (
            changed == [1] and TYPED in (after_lines[1] if len(after_lines) > 1 else ""))

        # ---- 7. a real wheel scrolls ---------------------------------------------------------
        # CSS PX, which is BiDi's own unit for `scroll` where CDP's is device px (constraint 297).
        # The clause is WHICH LINE IS FIRST and not a distance, so it needs no ratio either way.
        mid = aim(fx, "viewport")
        fx.wheel(mid["x"], mid["y"], WHEEL_CSS)
        scrolled = settled(fx)
        report["wheel"] = scrolled
        print("wheel    first %r" % ((scrolled.get("lines") or [""])[0]))
        clauses["aRealWheelScrolledTheDocument"] = (
            bool(scrolled.get("lines"))
            and scrolled["lines"][0] != first_line)

        # ---- 8. a real drag of the vertical thumb --------------------------------------------
        # BACK TO THE TOP FIRST, so the drag has somewhere to go and the reading is a direction.
        fx.wheel(mid["x"], mid["y"], -WHEEL_CSS * 8)
        atTop = settled(fx)
        report["backToTop"] = atTop
        vFrom = aim(fx, "vthumb")
        vPull = (atTop.get("tracks") or {}).get("v", 0) / (atTop.get("scale") or 1) / 4
        vTo = aim(fx, "vthumb", vPull)
        fx.drag(vFrom, vTo, steps=10)
        vDragged = settled(fx)
        report["vdrag"] = {"from": vFrom, "to": vTo, "state": vDragged}
        v0 = (atTop.get("thumbs") or {}).get("v")
        v1 = (vDragged.get("thumbs") or {}).get("v")
        print("v drag   thumb y %s -> %s, first %r"
              % (v0 and v0["y"], v1 and v1["y"], (vDragged.get("lines") or [""])[0]))
        clauses["aRealThumbDragScrolledTheDocument"] = (
            bool(vDragged.get("lines")) and bool(atTop.get("lines"))
            and vDragged["lines"][0] != atTop["lines"][0])
        clauses["andTheThumbCameDownWithIt"] = (
            bool(v0) and bool(v1) and v1["y"] > v0["y"])

        # ---- 9. a real drag of the horizontal thumb: the "side to side" half ------------------
        hBefore = settled(fx)
        hFrom = aim(fx, "hthumb")
        hPush = (hBefore.get("tracks") or {}).get("h", 0) / (hBefore.get("scale") or 1) / 4
        hTo = aim(fx, "hthumb", hPush)
        fx.drag(hFrom, hTo, steps=10)
        hDragged = settled(fx)
        report["hdrag"] = {"from": hFrom, "to": hTo, "state": hDragged}
        h0 = (hBefore.get("thumbs") or {}).get("h")
        h1 = (hDragged.get("thumbs") or {}).get("h")
        print("h drag   thumb x %s -> %s, run x %s -> %s"
              % (h0 and h0["x"], h1 and h1["x"], hBefore.get("firstX"), hDragged.get("firstX")))
        clauses["aRealHorizontalDragScrolledSideways"] = (
            hBefore.get("firstX") is not None and hDragged.get("firstX") is not None
            and hDragged["firstX"] < hBefore["firstX"])
        clauses["andTheHorizontalThumbCameWithIt"] = (
            bool(h0) and bool(h1) and h1["x"] > h0["x"])

        fx.screenshot(str(HERE / ("firefox-editor%s.png"
                                  % ("-control" if args.prove_failure else ""))))

    report["clauses"] = clauses
    pathlib.Path(args.out).write_text(json.dumps(report, indent=1) + "\n")

    #: WHAT `--prove-failure` MUST MOVE, and nothing else. The two THUMB halves alone: a thumb drawn
    #: at its track's start is still GRABBED where it is drawn — `barAt` is handed the axes the
    #: paint drew and `barDrag` converts a DELTA from the press — so both DOCUMENT halves hold, and
    #: that pair holding beside that pair failing is the owner's report stated as a measurement.
    control_must_fail = ("andTheThumbCameDownWithIt", "andTheHorizontalThumbCameWithIt")

    print("")
    for name, ok in clauses.items():
        print("%-6s %s" % ("ok" if ok else "RED", name))
    red = [k for k, v in clauses.items() if not v]

    if args.prove_failure:
        want = sorted(control_must_fail)
        got = sorted(red)
        if got == want:
            print("\n--prove-failure: thumb_at_top moved EXACTLY %s and left every document half "
                  "green. The gate can fail." % json.dumps(want))
            return 0
        print("\n--prove-failure: thumb_at_top moved %s, declared %s. A control that moves a "
              "different set is a control that verifies something else." % (json.dumps(got),
                                                                            json.dumps(want)))
        return 4

    if red:
        print("\n%d of %d clause(s) RED: %s" % (len(red), len(clauses), json.dumps(red)))
        return 1
    print("\na reader can edit text and drag a scroll bar in Firefox: the file opened at the top, a "
          "real click placed the caret, a real arrow moved it, real typing changed the line it was "
          "on, a real wheel scrolled, and both thumbs dragged the view — with real trusted input")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
