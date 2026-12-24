#!/usr/bin/env python3
"""DOES THE BOOT SCREEN HOLD IN A SECOND ENGINE, WHERE NONE OF ITS NUMBERS WERE MEASURED?

    python3 bench/boot-screen/firefox-boot-screen.py              # the tree as it stands
    python3 bench/boot-screen/firefox-boot-screen.py --headed     # watch it

`bench/boot-screen/probe.py` is Chrome-driven, like the registered suite, and CLAUDE.md records five
milestones' worth of bills for stopping there. This screen is the case that rule is about: every
clause in it is a COMPUTED value or a measured rectangle over a layout built from `min(192px, 28vh)`,
a `vh` reserve, an attribute selector, `:not()` and a sibling combinator. A geometry derived from a
measured rect survives a second engine; one derived from a constant does not, and this layout is
made of both.

WHAT IS ASKED HERE IS ONLY WHAT AN ENGINE CAN DISAGREE ABOUT. This is not a second copy of
`probe.py`: the controls, the needle guards, the eight-viewport sweep and the OBSERVED raise stay
there, because a control is about the rule and an engine is about the rendering. Three readings: the
start-up screen's block at both ends of the viewport, the desktop arriving and the screen going
down, and the refusal -- which needs a second serving without the headers, and is where the console
is terminal and so where its own shape can be read without racing the staging.

TWO THINGS THIS DELIBERATELY DOES NOT CLAIM. The screen's own raising is FORCED here, so nothing
below says the module raised it -- `probe.py` observes that on a load nothing touched, and a second
forced copy would be a clause about this file's own `FORCED` block. And a load whose module fails to
parse is not built here: it needs a patched copy of the document, which is `probe.py`'s machinery and
its needle guard.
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

import bidi   # noqa: E402
import serve  # noqa: E402

PAGE = "/www/index.html"

#: The two ends. 740x360 is where Chrome's sweep came closest to a collision, so it is the size an
#: engine disagreeing about `min()` or about a line's height would show up at first.
SIZES = ((1280, 800), (740, 360))

FORCED = """(() => {
  const s = document.getElementById('splash')
  s.hidden = false
  s.dataset.cover = 'yes'
  const box = (id) => {
    const el = document.getElementById(id)
    if (!el) return null
    const b = el.getBoundingClientRect()
    return { top: Math.round(b.top), bottom: Math.round(b.bottom), w: Math.round(b.width) }
  }
  const art = document.getElementById('splash-art')
  return JSON.stringify({
    art: box('splash-art'), why: box('splash-why'), bar: box('splash-bar'),
    display: getComputedStyle(s).display,
    background: getComputedStyle(s).backgroundColor,
    animation: getComputedStyle(document.getElementById('splash-blocks')).animationName,
    artNatural: art ? [art.naturalWidth, art.naturalHeight] : null,
    inner: window.innerHeight,
  })
})()"""

STATE = """(() => {
  const s = document.getElementById('splash')
  const v = document.getElementById('verdict')
  const loading = document.getElementById('loading')
  const diag = document.getElementById('diag')
  const db = diag.getBoundingClientRect()
  const vb = v ? v.getBoundingClientRect() : null
  const rows = Array.from(document.querySelectorAll('#checks tr')).map((tr) => ({
    name: tr.cells[0] ? tr.cells[0].textContent : null,
    at: tr.cells[0] ? (tr.cells[0].dataset.at || null) : null,
    drawn: tr.cells[0] ? getComputedStyle(tr.cells[0], '::before').content : null,
  }))
  return JSON.stringify({
    hidden: s.hasAttribute('hidden'),
    display: getComputedStyle(s).display,
    diagTop: Math.round(db.top), diagLeft: Math.round(db.left),
    rows,
    verdictBottom: vb ? Math.round(vb.bottom) : null,
    loadingHidden: loading ? loading.hasAttribute('hidden') : null,
    inner: window.innerHeight,
    state: (globalThis.INDEX || {}).state || null,
    splash: (globalThis.INDEX || {}).splash || null,
    windows: document.querySelectorAll('.window').length,
  })
})()"""

ROWS = ("(() => { const t = document.getElementById('checks');"
        " return t ? t.rows.length : 0 })()")


class Unreached(RuntimeError):
    """This gate could not reach its subject, which is never a result about the subject.

    The first version returned the count it had and let the run carry on, so a load that rendered NO
    row still scored every clause -- over a forced state this file had built itself. A harness must
    fail when it cannot reach what it was pointed at (CLAUDE.md §Verification, harness honesty).
    """


def wait_rows(ff: bidi.Firefox, timeout: float = 40.0, where: str = "") -> int:
    deadline = time.time() + timeout
    rows = 0
    while time.time() < deadline:
        rows = ff.evaluate(ROWS) or 0
        if rows >= 7:
            return rows
        time.sleep(0.1)
    raise Unreached("the preflight rendered %d of 7 row(s) within %.0fs%s"
                    % (rows, timeout, (" at " + where) if where else ""))


def wait_state(ff: bidi.Firefox, timeout: float = 180.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        got = ff.evaluate(STATE)
        if got["state"] in ("done", "error", "aborted"):
            return got
        time.sleep(0.5)
    return ff.evaluate(STATE)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--headed", action="store_true")
    args = ap.parse_args(argv)

    os.chdir(REPO)
    serve.Handler.isolate = True
    httpd = serve.Server(("127.0.0.1", 0), serve.Handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    base = "http://127.0.0.1:%d" % port
    print("firefox-boot-screen  %s%s" % (base, PAGE), file=sys.stderr)

    clauses: list[tuple[str, bool, str]] = []
    try:
        with bidi.Firefox(headless=not args.headed) as ff:
            for (w, h) in SIZES:
                ff.set_viewport(w, h)
                ff.navigate(base + PAGE, wait="complete")
                wait_rows(ff, where="%dx%d" % (w, h))
                got = ff.evaluate(FORCED)
                clauses.append((
                    "theBlockFitsTheViewport_%dx%d" % (w, h),
                    got["display"] == "flex" and got["background"] == "rgb(0, 0, 0)"
                    and got["art"]["top"] >= 0 and got["why"]["bottom"] <= got["inner"],
                    "display=%s background=%s art.top=%d why.bottom=%d of %d, mark %d px"
                    % (got["display"], got["background"], got["art"]["top"],
                       got["why"]["bottom"], got["inner"], got["art"]["w"])))
                clauses.append((
                    "theArtworkIsTheWholeFrame_%dx%d" % (w, h), got["artNatural"] == [512, 384],
                    "natural=%s, which is the 4:3 frame and not the square crop"
                    % (got["artNatural"],)))
                clauses.append((
                    "theBarMarches_%dx%d" % (w, h), got["animation"] == "splash-march",
                    "animation-name=%r" % got["animation"]))

            ff.set_viewport(1280, 800)
            ff.navigate(base + PAGE, wait="complete")
            done = wait_state(ff)
            clauses.append((
                "theDesktopComesUpAndTheScreenGoesDown",
                done["state"] == "done" and done["hidden"] is True
                and done["display"] == "none" and done["windows"] >= 1,
                "state=%s hidden=%s display=%s windows=%s splash=%s"
                % (done["state"], done["hidden"], done["display"], done["windows"],
                   json.dumps(done["splash"]))))

            # ---- the refusal, in the other engine ---------------------------------------------
            # A SECOND SERVING WITHOUT THE HEADERS. `fatal` counts what the BROWSER answered, so
            # this is the one honest way to reach the refusal -- and it is the state whose geometry
            # a reader has to read a sentence out of, which is exactly what an engine can disagree
            # about. The verdict's own `.bad` span is asserted with its position: a sentence in view
            # that says the environment is sufficient would satisfy a geometry test alone.
            httpd.shutdown()
            serve.Handler.isolate = False
            httpd = serve.Server(("127.0.0.1", 0), serve.Handler)
            port = httpd.server_address[1]
            threading.Thread(target=httpd.serve_forever, daemon=True).start()
            ff.navigate("http://127.0.0.1:%d%s" % (port, PAGE), wait="complete")
            refused = wait_state(ff, timeout=60)
            clauses.append((
                "aRefusalShowsNoScreenAndKeepsItsVerdictInView",
                refused["state"] == "aborted" and refused["display"] == "none"
                and refused["hidden"] is True and refused["loadingHidden"] is True
                and refused["verdictBottom"] is not None
                and 0 < refused["verdictBottom"] <= refused["inner"],
                "state=%s display=%s hidden=%s loading-hidden=%s verdict bottom=%s of %s px"
                % (refused["state"], refused["display"], refused["hidden"],
                   refused["loadingHidden"], refused["verdictBottom"], refused["inner"])))
            # THE CONSOLE'S OWN SHAPE, READ WHERE IT IS TERMINAL. A healthy load's module ends in a
            # top-level await, so the load event does not fire until `body.live` is on -- and
            # `body:not(.live)` is what draws the stamps. This is the same console with four rows
            # red, and the one place an engine can be asked whether it draws `attr()` at all.
            drawn = [r["drawn"] or "" for r in refused["rows"]]
            clauses.append((
                "theConsoleDrawsItsStampsAtTheTopLeft",
                refused["diagTop"] <= 40 and refused["diagLeft"] <= 40
                and len(refused["rows"]) >= 10
                and all("[" in d for d in drawn)
                and all("[" not in (r["name"] or "") for r in refused["rows"]),
                "console at (%d, %d) over %d rows; the first draws %s beside %r"
                % (refused["diagLeft"], refused["diagTop"], len(refused["rows"]),
                   drawn[0] if drawn else None,
                   refused["rows"][0]["name"] if refused["rows"] else None)))
    except Unreached as why:
        clauses.append(("thisGateReachedItsSubject", False, str(why)))
    finally:
        httpd.shutdown()

    print("\nbench/boot-screen/firefox-boot-screen.py")
    failed = 0
    for name, ok, detail in clauses:
        print("  %-4s %-44s %s" % ("ok" if ok else "RED", name, detail))
        failed += 0 if ok else 1
    print("  %d of %d clause(s) failed" % (failed, len(clauses)))
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
