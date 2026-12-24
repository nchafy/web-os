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
there, because a control is about the rule and an engine is about the rendering. Three readings:
the screen and the strip at both ends of the viewport, the desktop arriving and the screen going
down, and the refusal -- which needs a second serving without the headers, and is the state whose
geometry a reader actually has to read a sentence out of.

TWO THINGS THIS DELIBERATELY DOES NOT CLAIM. The screen's own raising is FORCED here, so nothing
below says the module raised it -- `probe.py`'s `theModuleRaisesTheScreenBeforeItCoversAnything`
observes that on a load nothing touched, and a second forced copy would be a clause about this
file's own `FORCED` block. And a load whose module fails to parse is not built here: it needs a
patched copy of the document, which is `probe.py`'s machinery and its needle guard.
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
  document.body.classList.remove('live')
  const s = document.getElementById('splash')
  s.hidden = false
  delete s.dataset.cover
  document.documentElement.dataset.boot = 'run'
  document.getElementById('diag').open = true
  const box = (id) => {
    const el = document.getElementById(id)
    if (!el) return null
    const b = el.getBoundingClientRect()
    return { top: Math.round(b.top), bottom: Math.round(b.bottom), w: Math.round(b.width) }
  }
  const art = document.getElementById('splash-art')
  return JSON.stringify({
    art: box('splash-art'), why: box('splash-why'), diag: box('diag'),
    display: getComputedStyle(document.getElementById('splash')).display,
    diagPosition: getComputedStyle(document.getElementById('diag')).position,
    animation: getComputedStyle(document.getElementById('splash-blocks')).animationName,
    artNatural: art ? art.naturalWidth : 0,
    inner: window.innerHeight,
  })
})()"""

STATE = """(() => {
  const s = document.getElementById('splash')
  const v = document.getElementById('verdict')
  const vb = v ? v.getBoundingClientRect() : null
  return JSON.stringify({
    boot: document.documentElement.getAttribute('data-boot'),
    hidden: s.hasAttribute('hidden'),
    display: getComputedStyle(s).display,
    diagPosition: getComputedStyle(document.getElementById('diag')).position,
    verdictBottom: vb ? Math.round(vb.bottom) : null,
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
                gap = got["diag"]["top"] - got["why"]["bottom"]
                clauses.append((
                    "theScreenIsUpAndTheStripIsBelowIt_%dx%d" % (w, h),
                    got["display"] == "flex" and got["diagPosition"] == "fixed" and gap >= 0,
                    "display=%s diag=%s gap=%d px, mark %d px"
                    % (got["display"], got["diagPosition"], gap, got["art"]["w"])))
                clauses.append((
                    "theArtworkDecoded_%dx%d" % (w, h), got["artNatural"] == 384,
                    "naturalWidth=%s" % got["artNatural"]))
                clauses.append((
                    "theBarIsArmed_%dx%d" % (w, h), got["animation"] == "splash-march",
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
                and refused["boot"] == "stopped" and refused["verdictBottom"] is not None
                and 0 < refused["verdictBottom"] <= refused["inner"],
                "state=%s display=%s data-boot=%r verdict bottom=%s of %s px"
                % (refused["state"], refused["display"], refused["boot"],
                   refused["verdictBottom"], refused["inner"])))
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
