#!/usr/bin/env python3
"""TWO SCREENS, IN THE RIGHT ORDER: a console that tells the truth, then a picture over the wait.

    python3 bench/boot-screen/probe.py                  # the gate
    python3 bench/boot-screen/probe.py --prove-failure  # every control in turn; MUST report red
    python3 bench/boot-screen/probe.py --control <name> # one world
    python3 bench/boot-screen/probe.py --controls       # what each control moves

The subject is `www/index.html`'s boot: the preflight renders as a kernel console -- bracketed
monotonic stamps down the top left, one line per capability, ending in `Loading, please wait...` --
and `#splash` is the graphical start-up screen that covers the gap after it, Windows XP's
composition with the owner's own photograph where the flag would be. Constraint 459 is what governs
the order: the console is the only channel a refusal has, so the cover is raised after everything
that can refuse has not, and a load whose module failed to parse gets no picture at all.

WHY A BROWSER AND NOT A STRING SEARCH OVER THE STYLESHEET. Every clause here is a COMPUTED value, a
measured rectangle, or a recorded attribute change. Whether the block fits a short viewport is the
cascade's answer over `min(320px, 46vh)`; whether the stamp beside a row is a reading or a decoration
is two numbers compared; and whether the console was ever UNDER the picture cannot be sampled at all
-- the window is under a second wide, which this probe learned by losing it.

THE THREE READINGS THAT ARE NOT SAMPLED, AND WHY EACH IS NOT:
  * The forced cascade state. The strip of time in which the console is up and the cover is not
    lasts about as long as one round trip, so the layout clauses force `[data-cover]` on and off by
    hand and read the geometry in the SAME call. An earlier version forced and then read, and
    reported `display: none` at every viewport -- the boot had moved on in between.
  * The raise itself, which no forced state can ask about. A `MutationObserver` installed at
    document-start records `hidden` being cleared and `[data-cover]` being set, so the ORDER against
    the console's own last line is readable. A critic found what its absence cost: with every other
    clause forcing the state or wanting the screen down, deleting the line that raises it left a
    product with no start-up screen and a gate reporting every clause green.
  * The refusal, which needs a second serving with no COOP/COEP. `fatal` counts what the BROWSER
    answered, so patching the page's own `CHECKS` table would be a clause about a page that is not
    the product.

`--controls` prints what each world moves and `CONTROLS` is where that is DECLARED; `score_control`
reads the table and never this prose. Each world patches a COPY of the real document served from
`www/`, and every needle's count is asserted before the world is built -- a patch that matched
nothing leaves the real rule in place and reports the same green as a passing gate (CLAUDE.md
§Verification, the shadowed species).

  --control art-unbounded      the mark sized in `px` alone, with no `vh` ceiling. The short
                               viewports then push the bar and the phase line off the bottom of the
                               screen, which is the whole reason the ceiling is there.
  --control screen-always      the reveal rule as a bare `display: flex`, so neither term of the
                               gate is read: the picture is on the console, on a refusal, on a load
                               whose module never ran, and still over the desktop afterwards.
  --control stamp-is-a-constant
                               `stamp` returning a fixed string. The console looks identical --
                               brackets, six decimals, aligned -- and says nothing, which is why the
                               clause compares the worker-probed rows against the synchronous ones
                               rather than checking that a stamp is present.
  --control stamp-in-the-name  the stamp written into the name cell instead of riding it as data.
                               That is the shape that breaks `scripts/check.py`'s `READ_PREFLIGHT`,
                               which compares `cells[0].textContent` against `PREFLIGHT_ROWS` by
                               name: the harness then reports the page and its own expectations as
                               disagreeing, over a console a reader would call correct.
  --control motion-not-answered  the reduced-motion rule aimed at a selector nothing matches, which
                               is the shape a dropped media rule really has -- the block is still in
                               the file, so a reader of the stylesheet sees an answer not given.
  --control loading-always     `Loading, please wait...` printed before the verdict is known, so a
                               refused machine signs off by saying it is loading.
  --prove-failure              every world in sequence, each scored against its own declaration.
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

import cdp     # noqa: E402
import serve   # noqa: E402

PAGE = REPO / "www" / "index.html"

#: THE VIEWPORTS, AND WHY THESE. Three desktop sizes, two phone portraits, two short-and-wide
#: landscapes. The extremes are the point (CLAUDE.md §Verification: a layout is verified at its
#: narrow AND wide ends), and the short end is where this layout can fail at all -- the mark has a
#: `vh` ceiling, so height is the axis the block competes on and width is not.
SIZES = ((1600, 1000), (1280, 800), (1024, 768), (420, 520), (390, 640), (360, 400), (320, 380),
         (740, 360))

#: The file's own pixels. 4:3 AND NOT SQUARE IS THE READING: the owner asked for the entire
#: photograph, and a crop of it to the beadwork alone was square, so these two numbers are how a
#: clause can tell the whole frame from a crop without looking at it.
ART_W, ART_H = 512, 384

#: Needles, and how many times each must appear. A count rather than a flat tuple because the row
#: builders are two -- the synchronous table and the worker-probed `addRow` -- and both stamp.
NEEDLES = {
    "display: block; width: min(320px, 46vh); height: auto;": 1,
    "#splash[data-cover]:not([hidden]) { display: flex; background: #000; pointer-events: auto }": 1,
    "const stamp = () => (performance.now() / 1000).toFixed(6).padStart(10, ' ')": 1,
    "  label.dataset.at = stamp()": 2,
    "    #splash-blocks { animation: none }": 1,
    "  loading.hidden = false": 1,
    "const report = globalThis.INDEX": 1,
}

#: The module's first statement after its preamble, and where a syntax error is injected.
MODULE_HEAD = "const report = globalThis.INDEX"

PATCHES = {
    "art-unbounded": (("display: block; width: min(320px, 46vh); height: auto;",
                       "display: block; width: 320px; height: auto;"),),
    "screen-always": (("#splash[data-cover]:not([hidden]) { display: flex; background: #000;"
                       " pointer-events: auto }",
                       "#splash { display: flex; background: #000 }"),),
    "stamp-is-a-constant": (("const stamp = () => (performance.now() / 1000).toFixed(6)"
                             ".padStart(10, ' ')",
                             "const stamp = () => '  0.013900'"),),
    "stamp-in-the-name": (("  label.dataset.at = stamp()",
                           "  label.textContent = '[' + stamp() + '] ' + label.textContent"),),
    # The query stays and its rule addresses nothing, which is the shape a dropped media rule
    # really has: the block is still in the file and a reader of the stylesheet sees an answer.
    "motion-not-answered": (("    #splash-blocks { animation: none }",
                             "    #splash-blocks-not-a-thing { animation: none }"),),
    "loading-always": (("  loading.hidden = false", "  /* moved: see below */"),
                       ("document.documentElement.dataset.preflight = fatal === 0 ? 'ok' : 'fail'",
                        "document.documentElement.dataset.preflight = fatal === 0 ? 'ok' : 'fail'\n"
                        "loading.hidden = false")),
}

CONTROLS = {
    "art-unbounded": ("the mark sized in px alone, with no vh ceiling",
                      ("theBlockFitsEveryViewport", "theMarkShrinksOnAShortViewport")),
    "screen-always": ("the reveal rule as a bare display: flex",
                      ("aParseFailureShowsTheConsoleAndNoScreen",
                       "aRefusalShowsTheConsoleAndNoScreen",
                       "theScreenCoversTheGapAndThenComesDown")),
    "stamp-is-a-constant": ("stamp() returning a fixed string",
                            ("theStampsAreAReadingAndNotADecoration",)),
    # THREE AND NOT ONE, because writing the stamp into the cell is also DELETING the data
    # attribute: nothing is left for the stylesheet to draw or for a clause to read as a figure.
    # Declared from the run's own undeclared reds rather than guessed at.
    "stamp-in-the-name": ("the stamp written into the name cell",
                          ("theNameCellIsStillTheBareName",
                           "theStampsAreAReadingAndNotADecoration",
                           "theScreenIsRaisedAsTheCoverAndNotBeforeTheConsole")),
    "motion-not-answered": ("the reduced-motion rule aimed at a selector nothing matches",
                            ("theBarRestsForAReaderWhoAskedItTo",)),
    "loading-always": ("Loading, please wait printed before the verdict is known",
                       ("aRefusalDoesNotSayItIsLoading",)),
}

#: Force the cover's own cascade state by hand, and read the geometry back in the SAME call.
FORCE_COVER = """
  const s = document.getElementById('splash')
  s.hidden = false
  s.dataset.cover = 'yes'
"""

READ_GEOMETRY = """
  (() => {
    const box = (id) => {
      const el = document.getElementById(id)
      if (!el) return null
      const b = el.getBoundingClientRect()
      return { top: Math.round(b.top), bottom: Math.round(b.bottom), w: Math.round(b.width),
               h: Math.round(b.height) }
    }
    const art = document.getElementById('splash-art')
    const splash = document.getElementById('splash')
    return {
      art: box('splash-art'), why: box('splash-why'), bar: box('splash-bar'),
      display: getComputedStyle(splash).display,
      background: getComputedStyle(splash).backgroundColor,
      animation: getComputedStyle(document.getElementById('splash-blocks')).animationName,
      artNatural: art ? [art.naturalWidth, art.naturalHeight] : null,
      artComplete: art ? art.complete === true : false,
      inner: window.innerHeight,
    }
  })()
"""

#: The page as it actually is, forcing nothing: the console's own shape, and whether the screen is
#: displayed in a state the page reached on its own.
READ_CONSOLE = """
  (() => {
    const splash = document.getElementById('splash')
    const diag = document.getElementById('diag')
    const verdict = document.getElementById('verdict')
    const loading = document.getElementById('loading')
    const db = diag.getBoundingClientRect()
    const vb = verdict ? verdict.getBoundingClientRect() : null
    const rows = Array.from(document.querySelectorAll('#checks tr')).map((tr) => ({
      name: tr.cells[0] ? tr.cells[0].textContent : null,
      at: tr.cells[0] ? (tr.cells[0].dataset.at || null) : null,
      drawn: tr.cells[0]
        ? getComputedStyle(tr.cells[0], '::before').content : null,
      state: tr.cells[1] ? tr.cells[1].textContent : null,
    }))
    return {
      hidden: splash.hasAttribute('hidden'),
      cover: splash.dataset.cover || null,
      display: getComputedStyle(splash).display,
      diagTop: Math.round(db.top), diagLeft: Math.round(db.left),
      diagPosition: getComputedStyle(diag).position,
      rows,
      verdictClass: verdict ? ((verdict.querySelector('span') || {}).className || '') : null,
      verdictBottom: vb ? Math.round(vb.bottom) : null,
      verdictText: verdict ? (verdict.textContent || '').slice(0, 60) : null,
      loadingHidden: loading ? loading.hasAttribute('hidden') : null,
      loadingText: loading ? (loading.textContent || '') : null,
      logHead: (document.getElementById('log') || {}).textContent || '',
      inner: window.innerHeight,
      state: (globalThis.INDEX || {}).state || null,
      splashReport: JSON.stringify((globalThis.INDEX || {}).splash || null),
    }
  })()
"""

#: WHO RAISED THE SCREEN, RECORDED RATHER THAN SAMPLED. Installed at document-start, before the
#: page's own module runs.
#:
#: IT OBSERVES `document` AND NOT `document.documentElement`, MEASURED. At document-start there is no
#: `<html>` yet -- the first version reported `installed on nothing` -- so observing the element
#: throws, the observer never attaches, the trace comes back EMPTY, and this clause reads that as
#: "the module raised nothing". A silent install failure scoring as a product defect is the worst
#: outcome available, so `__bootTraceWhy` records which it was and the clause prints it.
TRACE = """
  globalThis.__bootTrace = []
  globalThis.__bootTraceWhy = 'installed on ' + (document.documentElement ? 'html' : 'the document')
  try {
    new MutationObserver((records) => {
      for (const r of records) {
        globalThis.__bootTrace.push({
          id: r.target.id || r.target.tagName,
          name: r.attributeName,
          value: r.target.getAttribute(r.attributeName),
          at: performance.now(),
        })
      }
    }).observe(document, {
      attributes: true, subtree: true, attributeOldValue: true,
      attributeFilter: ['hidden', 'data-cover'],
    })
  } catch (e) {
    globalThis.__bootTraceWhy = 'the observer threw: ' + String((e && e.message) || e)
  }
"""

READ_TRACE = ("JSON.stringify({trace: globalThis.__bootTrace || null,"
              " why: globalThis.__bootTraceWhy || 'the script never ran'})")

ROWS_READY = ("(() => { const t = document.getElementById('checks');"
              " return t ? t.rows.length : 0 })()")

#: The three rows that are measured inside the capability worker, and so are stamped later than the
#: seven synchronous ones. Named here because the stamp clause is about THAT gap: `addRow`'s callers
#: are the only part of the console with a latency to show.
WORKER_ROWS = ("worker is isolated", "OPFS sync handle", "worker can block", "capability worker")


class Unreached(RuntimeError):
    """The probe could not reach its subject, which is never a result about the subject."""


def needle_counts() -> dict:
    text = PAGE.read_text(encoding="utf-8")
    return {needle: text.count(needle) for needle in NEEDLES}


def refuse_a_drifted_needle() -> None:
    """Refuse the run unless every needle is in the page the number of times it must be.

    THE CONTROL ON THE CONTROLS. A needle that no longer matches leaves the real rule in place, and
    the world the control claims to have built is the tree itself -- which reports the same green as
    a passing gate.
    """
    wrong = {n: got for n, got in needle_counts().items() if got != NEEDLES[n]}
    if wrong:
        for needle, got in wrong.items():
            print("probe.py: %r appears %d time(s) in www/index.html and must appear %d"
                  % (needle, got, NEEDLES[needle]), file=sys.stderr)
        raise SystemExit(2)


def patched_page(control: str) -> pathlib.Path:
    """A copy of the real `www/index.html` with one rule rewritten, served from `www/`.

    A COPY OF THE REAL FILE AND NEVER A RE-IMPLEMENTATION. A control that spells the broken rule out
    in a fixture of its own asserts against its own copy and would pass over a page that had been
    deleted. It lands beside the original because every path in the document is absolute.
    """
    text = PAGE.read_text(encoding="utf-8")
    for needle, replacement in PATCHES[control]:
        text = text.replace(needle, replacement)
    dest = PAGE.with_name("_boot_screen_%s_%d.html" % (control.replace("-", "_"), os.getpid()))
    dest.write_text(text, encoding="utf-8")
    return dest


def broken_module_page(control: str | None) -> pathlib.Path:
    """The same page with a SYNTAX ERROR in its module, which is the load constraint 459 is about.

    A module that fails to parse publishes nothing and renders no row, so the console is the only
    channel such a load has -- and `hidden` in the markup is what keeps the picture off it.
    """
    text = PAGE.read_text(encoding="utf-8")
    for needle, replacement in PATCHES.get(control or "", ()):
        text = text.replace(needle, replacement)
    text = text.replace(MODULE_HEAD, MODULE_HEAD + " )))", 1)
    dest = PAGE.with_name("_boot_screen_parsefail_%d.html" % os.getpid())
    dest.write_text(text, encoding="utf-8")
    return dest


class Serving:
    """One `scripts/serve.py` handler in this process, with isolation on or off."""

    def __init__(self, isolate: bool) -> None:
        serve.Handler.isolate = isolate
        self.httpd = serve.Server(("127.0.0.1", 0), serve.Handler)
        self.port = self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def url(self, rel: str) -> str:
        return "http://127.0.0.1:%d/%s" % (self.port, rel.lstrip("/"))

    def close(self) -> None:
        self.httpd.shutdown()


def wait_for_rows(page, how_many: int = 7, timeout: float = 40.0, where: str = "") -> int:
    deadline = time.time() + timeout
    rows = 0
    while time.time() < deadline:
        rows = page.evaluate(ROWS_READY) or 0
        if rows >= how_many:
            return rows
        time.sleep(0.05)
    raise Unreached("the console printed %d of %d row(s) within %.0fs%s"
                    % (rows, how_many, timeout, (" at " + where) if where else ""))


def wait_for_state(page, timeout: float = 180.0) -> str | None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        state = page.evaluate("(globalThis.INDEX || {}).state || null")
        if state in ("done", "error", "aborted"):
            return state
        time.sleep(0.5)
    return page.evaluate("(globalThis.INDEX || {}).state || null")


def run_world(control: str | None) -> list:
    clauses: list = []

    def claim(name: str, ok, detail: str) -> None:
        clauses.append((name, bool(ok), detail))

    page_rel = "www/index.html"
    written: list[pathlib.Path] = []
    served = None
    try:
        # BOTH FIXTURES INSIDE THE `try`, so neither can be left in `www/` by the other's failure.
        if control is not None:
            copy = patched_page(control)
            written.append(copy)
            page_rel = "www/" + copy.name
        parse_fail = broken_module_page(control)
        written.append(parse_fail)

        served = Serving(True)
        with cdp.Browser(headless=True) as browser:
            page = browser.page()

            # ---- the picture's own layout, at both ends of the viewport -----------------------
            overflowing = []
            shrank = {}
            wrong_art = []
            for (w, h) in SIZES:
                page.emulate_device(width=w, height=h, scale_factor=1.0, mobile=False)
                page.navigate(served.url(page_rel), timeout=60)
                wait_for_rows(page, where="%dx%d" % (w, h))
                got = page.evaluate("(() => { %s; return %s })()"
                                    % (FORCE_COVER.strip(), READ_GEOMETRY.strip()))
                shrank["%dx%d" % (w, h)] = got["art"]["w"]
                # THE WHOLE BLOCK, not the mark alone: the mark can fit while the bar and the phase
                # line it is above are pushed off the bottom, which is the failure the ceiling is
                # for and the one a clause about the image alone would miss.
                if got["art"]["top"] < 0 or got["why"]["bottom"] > got["inner"]:
                    overflowing.append("%dx%d: art.top=%d why.bottom=%d of %d"
                                       % (w, h, got["art"]["top"], got["why"]["bottom"],
                                          got["inner"]))
                if not (got["artComplete"] and got["artNatural"] == [ART_W, ART_H]):
                    wrong_art.append("%dx%d: complete=%s natural=%s"
                                     % (w, h, got["artComplete"], got["artNatural"]))

            claim("theBlockFitsEveryViewport", not overflowing,
                  "the mark, the name, the bar and the phase line are inside the viewport at all "
                  "%d sizes" % len(SIZES) if not overflowing else "; ".join(overflowing))
            # NOT A TAUTOLOGY OVER `min()`: the ceiling only does something if a short viewport
            # really gets a smaller mark than a tall one. Read off the same sweep.
            claim("theMarkShrinksOnAShortViewport",
                  shrank.get("320x380", 0) < shrank.get("1280x800", 0) > 0,
                  "mark is %s px at 320x380 and %s px at 1280x800"
                  % (shrank.get("320x380"), shrank.get("1280x800")))
            claim("theArtworkIsTheWholeFrameAndIsDecoded", not wrong_art,
                  "%dx%d natural, which is the 4:3 frame and not the square crop" % (ART_W, ART_H)
                  if not wrong_art else "; ".join(wrong_art))

            # ---- the cover, and the reader who asked for no motion ---------------------------
            page.emulate_device(width=1280, height=800, scale_factor=1.0, mobile=False)
            page.navigate(served.url(page_rel), timeout=60)
            wait_for_rows(page, how_many=10, where="the cover reading")
            covered = page.evaluate("(() => { %s; return %s })()"
                                    % (FORCE_COVER.strip(), READ_GEOMETRY.strip()))
            claim("theCoverIsOpaqueAndMarches",
                  covered["display"] == "flex" and covered["background"] == "rgb(0, 0, 0)"
                  and covered["animation"] == "splash-march",
                  "under [data-cover] display=%s background=%s animation=%r"
                  % (covered["display"], covered["background"], covered["animation"]))
            # BOTH HALVES. What is load-bearing is the COVER over the blank, which the bar is only
            # the decoration of -- so the bar stops AND the screen is still displayed. Not an
            # assertion over a constant: the same page under `no-preference` was just read marching.
            page.call("Emulation.setEmulatedMedia",
                      features=[{"name": "prefers-reduced-motion", "value": "reduce"}])
            page.navigate(served.url(page_rel), timeout=60)
            wait_for_rows(page, where="prefers-reduced-motion: reduce")
            quiet = page.evaluate("(() => { %s; return %s })()"
                                  % (FORCE_COVER.strip(), READ_GEOMETRY.strip()))
            page.call("Emulation.setEmulatedMedia",
                      features=[{"name": "prefers-reduced-motion", "value": "no-preference"}])
            claim("theBarRestsForAReaderWhoAskedItTo",
                  quiet["animation"] in ("none", None) and quiet["display"] == "flex",
                  "under reduce the animation is %r and the screen is %r (under no-preference it "
                  "was %r)" % (quiet["animation"], quiet["display"], covered["animation"]))

            # ---- the raise, observed on a load nothing here touched --------------------------
            # `Page.enable` FIRST and not only inside `navigate`: `scripts/cdp.py` enables the
            # domain as its first act of navigating, which is after this registration, and a script
            # registered against a disabled Page domain is accepted and never injected.
            page.call("Page.enable")
            page.call("Page.addScriptToEvaluateOnNewDocument", source=TRACE)
            page.navigate(served.url(page_rel), timeout=60)
            state = wait_for_state(page)
            recorded = json.loads(page.evaluate(READ_TRACE) or "{}")
            trace = recorded.get("trace") or []
            raised = next((e for e in trace if e["id"] == "splash" and e["name"] == "hidden"
                           and e["value"] is None), None)
            covered_at = next((e for e in trace if e["name"] == "data-cover" and e["value"]), None)
            took_down = next((e for e in trace if e["id"] == "splash" and e["name"] == "hidden"
                              and e["value"] is not None), None)
            after = page.evaluate(READ_CONSOLE)
            # MILLISECONDS ON BOTH SIDES. `stamp` publishes SECONDS -- it is `dmesg`'s field -- and
            # the observer records `performance.now()`, which is milliseconds. Comparing them raw
            # put 83 against 0.008 and the clause passed on a unit error rather than on the order.
            last_row = max((float(r["at"]) * 1000 for r in after["rows"] if r["at"]), default=None)
            # ONE CLAUSE OVER THE WHOLE ORDER, because the order IS the subject: the console prints,
            # then the picture goes up, then it comes down. Two of the three are a `hidden`
            # attribute moving in opposite directions, so they cannot be told apart by value alone.
            claim("theScreenIsRaisedAsTheCoverAndNotBeforeTheConsole",
                  raised is not None and covered_at is not None and took_down is not None
                  and last_row is not None
                  and raised["at"] >= last_row and covered_at["at"] >= last_row
                  and abs(covered_at["at"] - raised["at"]) < 50
                  and took_down["at"] > covered_at["at"],
                  "last console row at %s ms, raised at %s, covered at %s, down at %s over %d "
                  "recorded change(s); the observer was %s"
                  % (last_row and round(last_row),
                     raised and round(raised["at"]), covered_at and round(covered_at["at"]),
                     took_down and round(took_down["at"]), len(trace), recorded.get("why")))
            claim("theScreenCoversTheGapAndThenComesDown",
                  state == "done" and after["hidden"] is True and after["display"] == "none",
                  "state=%s hidden=%s display=%s splash=%s"
                  % (state, after["hidden"], after["display"], after["splashReport"]))
            claim("theConsoleSignsOffWithLoadingPleaseWait",
                  after["loadingHidden"] is False
                  and "Loading, please wait" in (after["loadingText"] or ""),
                  "the last console line is %r and hidden=%s"
                  % ((after["loadingText"] or "").strip(), after["loadingHidden"]))

            # ---- the load whose module never ran ---------------------------------------------
            page.navigate(served.url("www/" + parse_fail.name), timeout=60)
            time.sleep(0.5)
            broke = page.evaluate(READ_CONSOLE)
            claim("aParseFailureShowsTheConsoleAndNoScreen",
                  broke["display"] == "none" and broke["hidden"] is True
                  and broke["diagPosition"] == "static" and "starting" in broke["logHead"],
                  "display=%s hidden=%s, and the console says %r"
                  % (broke["display"], broke["hidden"], broke["logHead"].strip()[:40]))

            served.close()
            served = Serving(False)

            # ---- the refusal, WHICH IS ALSO WHERE THE CONSOLE'S OWN SHAPE IS READ --------------
            # The console is terminal here and nowhere else. On a healthy load the module ends in a
            # top-level `await live()`, so `Page.loadEventFired` does not fire until the desktop is
            # up and `body.live` is on — and `body:not(.live)` is what draws the stamps, so a read
            # taken "during" the preflight is a race against the staging. Measured: the `::before`
            # came back `"[  0.071660] "` before the class and `none` after it, and two control runs
            # reported an undeclared red on a console that draws perfectly. A refused load never
            # reaches `live()`, so the console stays exactly as a reader sees it, for ever.
            #
            # IT IS THE SAME CONSOLE. The rows, the stamps and the drawing are one code path; what
            # differs here is which rows are red. The healthy load's console is still asserted — by
            # the order clause above and by its last line.
            page.navigate(served.url(page_rel), timeout=60)
            refused_state = wait_for_state(page, timeout=60)
            refused = page.evaluate(READ_CONSOLE)
            rows = refused["rows"]
            stamps = [(r["name"], float(r["at"])) for r in rows if r["at"]]
            sync = [at for name, at in stamps if name not in WORKER_ROWS]
            worker = [at for name, at in stamps if name in WORKER_ROWS]
            claim("theConsoleIsATopLeftLog",
                  refused["diagTop"] <= 40 and refused["diagLeft"] <= 40
                  and refused["diagPosition"] == "static" and len(rows) >= 10,
                  "the console starts at (%d, %d) as a %s block of %d row(s)"
                  % (refused["diagLeft"], refused["diagTop"], refused["diagPosition"], len(rows)))
            # THE STAMP IS A READING, and this is the clause a constant cannot satisfy: the rows
            # measured inside the capability worker are drawn after it answers, so their figures
            # must be strictly later than every synchronous one.
            claim("theStampsAreAReadingAndNotADecoration",
                  len(stamps) == len(rows) and len(worker) >= 1 and len(sync) >= 1
                  and min(worker) > max(sync),
                  "%d of %d rows stamped; the synchronous rows end at %s and the worker-probed ones "
                  "start at %s" % (len(stamps), len(rows),
                                   max(sync) if sync else None, min(worker) if worker else None))
            drawn = [r["drawn"] or "" for r in rows]
            claim("theNameCellIsStillTheBareName",
                  all("[" not in (r["name"] or "") for r in rows)
                  and all("[" in d for d in drawn),
                  "cells[0] is %r and the stylesheet draws %s"
                  % (rows[0]["name"] if rows else None, drawn[0] if drawn else None))
            claim("aRefusalShowsTheConsoleAndNoScreen",
                  refused_state == "aborted" and refused["display"] == "none"
                  and refused["hidden"] is True and refused["cover"] is None,
                  "state=%s display=%s hidden=%s cover=%r"
                  % (refused_state, refused["display"], refused["hidden"], refused["cover"]))
            # THE VERDICT IN VIEW, with its own `.bad` span: a sentence in view that says the
            # environment is sufficient would satisfy a geometry test alone.
            claim("aRefusalKeepsItsVerdictInView",
                  refused["verdictClass"] == "bad"
                  and refused["verdictBottom"] is not None
                  and 0 < refused["verdictBottom"] <= refused["inner"],
                  "verdict span class=%r bottom=%s of %s px, text=%r"
                  % (refused["verdictClass"], refused["verdictBottom"], refused["inner"],
                     (refused["verdictText"] or "").strip()))
            claim("aRefusalDoesNotSayItIsLoading", refused["loadingHidden"] is True,
                  "`Loading, please wait` hidden=%s on a console whose verdict is %r"
                  % (refused["loadingHidden"], (refused["verdictText"] or "").strip()[:40]))
            claim("theProbeReachedItsSubject", True, "every load printed its console")
    except Unreached as why:
        # NOT A RESULT ABOUT THE SUBJECT. Whatever was scored before this is kept, and this says the
        # run is not evidence: a forced state over a page that never ran its module is a layout this
        # probe built itself.
        clauses.append(("theProbeReachedItsSubject", False, str(why)))
    finally:
        if served is not None:
            served.close()
        for path in written:
            path.unlink(missing_ok=True)
    return clauses


def report(title: str, clauses: list) -> int:
    print("\n%s" % title)
    failed = 0
    for name, ok, detail in clauses:
        print("  %-4s %-48s %s" % ("ok" if ok else "RED", name, detail))
        failed += 0 if ok else 1
    print("  %d of %d clause(s) failed" % (failed, len(clauses)))
    return failed


def score_control(name: str, declared: set, clauses: list) -> int:
    """A control passes when the clauses it declared moved AND no others did.

    Both halves, because each catches a different lie: an undeclared red means the control reaches
    further than it says, and a declared clause that stayed green means it reached nothing at all.
    """
    red = {clause for clause, ok, _ in clauses if not ok}
    green_but_declared = sorted(declared - red)
    red_but_undeclared = sorted(red - declared)
    if green_but_declared:
        print("  control failed: declared but still green: %s" % ", ".join(green_but_declared))
    if red_but_undeclared:
        print("  control failed: red but undeclared: %s" % ", ".join(red_but_undeclared))
    if green_but_declared or red_but_undeclared:
        return 4
    print("  control ok: moved exactly %d declared clause(s)" % len(declared))
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--control", choices=sorted(CONTROLS))
    ap.add_argument("--controls", action="store_true", help="list the controls and what each moves")
    ap.add_argument("--prove-failure", action="store_true", help="run every control in turn")
    args = ap.parse_args(argv)

    if args.controls:
        for name, (what, moves) in sorted(CONTROLS.items()):
            print("--control %-22s %s" % (name, what))
            for clause in moves:
                print("%28s moves %s" % ("", clause))
        return 0

    os.chdir(REPO)
    refuse_a_drifted_needle()

    if args.control:
        clauses = run_world(args.control)
        report("--control %s: %s" % (args.control, CONTROLS[args.control][0]), clauses)
        return score_control(args.control, set(CONTROLS[args.control][1]), clauses)

    if args.prove_failure:
        worst = 0
        for name in sorted(CONTROLS):
            clauses = run_world(name)
            report("--control %s: %s" % (name, CONTROLS[name][0]), clauses)
            worst = max(worst, score_control(name, set(CONTROLS[name][1]), clauses))
        return worst

    return 1 if report("bench/boot-screen/probe.py", run_world(None)) else 0


if __name__ == "__main__":
    raise SystemExit(main())
