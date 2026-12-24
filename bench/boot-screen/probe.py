#!/usr/bin/env python3
"""IS THE BOOT SCREEN UP WHEN IT IS TRUE, DOWN WHEN IT IS NOT, AND CLEAR OF THE ONE THING A REFUSAL
HAS TO SAY?

    python3 bench/boot-screen/probe.py                  # the gate
    python3 bench/boot-screen/probe.py --prove-failure  # every control in turn; MUST report red
    python3 bench/boot-screen/probe.py --control <name> # one world
    python3 bench/boot-screen/probe.py --controls       # what each control moves

The subject is `#splash` in `www/index.html` — constraint 459's screen, which is now Windows XP's
start-up composition over BOTH the preflight and the boot's blank gap rather than a cover over the
gap alone. One element serves both, so three states have to be told apart by a reader and by this
probe: the module has not run (no screen, the preflight table is the only channel), the module is
working (`data-boot=run`: the screen is up, the bar marches, the panel is a bottom strip), and the
module has refused or thrown (`stopped`: no screen, no bar, and the panel is the centred page it has
always been).

WHY A BROWSER AND NOT A STRING SEARCH OVER THE STYLESHEET. Every clause here is a COMPUTED value or
a measured rectangle: whether two blocks overlap is the cascade's answer over a viewport, and
`min(192px, 28vh)` cannot be read off the text at all. The defect this exists for was found that
way and could not have been found any other: the first reserve was 26vh and the phase line
overlapped the top of the diagnostics strip by 13 px at 360x400 and 12 px at 320x380, while every
viewport from 390x640 up was clear -- so the sizes that pass are the ones that say the least, and a
single-viewport check is the check that agrees with the defect.

THE STRIP STATE IS FORCED AND READ IN ONE CALL, which is this probe's own measured lesson rather
than a convenience. The window in which the screen is up, the panel is open and `body.live` is off
lasts under a second on a real boot -- `report.splash.ms` reads about 900 ms on this machine -- so
the first version forced the state and read it a round trip later, by which time `stageDesktop` had
added `body.live` and `splashOff` had set `hidden`. Both stop the rule matching, and it reported
`position: static` at EVERY viewport: nine sizes failing for a reason that had nothing to do with
the layout.

`--controls` prints what each world moves, and `CONTROLS` in this file is where that is DECLARED:
`score_control` reads the table and never this prose, so what follows is a summary and the first
version of it named a clause that does not exist. Each world patches a COPY of the real
`www/index.html` served from `www/`, and each needle's count is asserted before the world is built --
a patch that matched nothing leaves the real rule in place and reports the same green as a passing
gate (CLAUDE.md §Verification, the shadowed species).

  --control reserve-26vh    the reserve above the strip put back to 26vh, which is the world that
                            was written first. One clause, and the three states are untouched --
                            the control saying the reserve is a layout number and not a gate.
  --control strip-not-gated the strip rule with its two gates removed, so the panel is a 32vh band
                            at the bottom whatever the module is doing. Three clauses: the ten rows
                            plus the verdict are taller than that band, so a refusal's one useful
                            sentence lands below its fold, and the two loads that are not a boot get
                            a band they should not have.
  --control screen-always   the reveal rule as a bare `display: flex`, so neither gate is read.
                            Three clauses: the parse failure, the refusal, AND the desktop -- the
                            screen is left over the thing it was covering.
  --control bar-always      the marching animation declared unconditionally. One clause, on the
                            refusal: a bar still moving over a verdict that says the kernel cannot
                            boot is the page contradicting itself in the one place a reader looks
                            first.
  --control motion-not-answered
                            the reduced-motion rule aimed at a selector nothing matches, which is
                            the shape a dropped media rule really has: the block is still in the
                            file, so a reader of the stylesheet sees an answer that is not given.
  --control screen-not-raised
                            the module's own two raising statements removed. The STYLESHEET is
                            untouched, so every forced reading still renders perfectly and only the
                            OBSERVED clause can see it -- which is why that clause exists. A critic
                            found that deleting those two lines leaves a product with no boot screen
                            at all and a gate reporting every clause green.
  --prove-failure           every world in sequence, each scored against its own declaration.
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
#: landscapes, and the two that the 26vh reserve collided at. The extremes are the point
#: (CLAUDE.md §Verification: a layout is verified at its narrow AND wide ends), and the short end is
#: where this layout can fail at all -- the strip is a `vh` band and the mark has a `vh` ceiling, so
#: height is the axis they compete on and width is not.
SIZES = ((1600, 1000), (1280, 800), (1024, 768), (420, 520), (390, 640), (360, 400), (320, 380),
         (740, 360))

#: The file's own pixels, so a clause can tell a decoded photograph from a 404 that painted nothing.
#: `check_boot` found exactly that: the page asked for `/www/splash.png` under a `www/` document
#: root, where it is not there, and nothing on the screen said so.
ART_W = 384

#: Needles. Each MUST appear exactly once in `www/index.html`; the count is asserted before any
#: world is built, so a control cannot pass having reached nothing.
RESERVE = "padding-bottom: 36vh;"
STRIP_RULE = 'html[data-boot="run"] body:not(.live) #splash:not([hidden]) ~ #diag {'
REVEAL_RULE = 'html[data-boot="run"] #splash:not([hidden]) { display: flex }'
BAR_RULE = ('html[data-boot="run"] #splash-blocks '
            "{ animation: splash-march 2.2s linear infinite }")
#: The reader's standing answer about motion, inside the `prefers-reduced-motion` query.
QUIET_RULE = 'html[data-boot="run"] #splash-blocks { animation: none }'
#: The module's first statement after its own preamble, and the place a syntax error is injected.
MODULE_HEAD = "const report = globalThis.INDEX"
#: THE TWO STATEMENTS THAT RAISE THE SCREEN, which until a critic read this file were covered by no
#: clause and no control: deleting them leaves a product with no boot screen at all and a gate that
#: reports 14 of 14 green, because every other clause either forces the state or wants it down.
RAISE = "splash.hidden = false\ndocument.documentElement.dataset.boot = 'run'"

NEEDLES = (RESERVE, STRIP_RULE, REVEAL_RULE, BAR_RULE, QUIET_RULE, MODULE_HEAD, RAISE)

PATCHES = {
    "reserve-26vh": ((RESERVE, "padding-bottom: 26vh;"),),
    "strip-not-gated": ((STRIP_RULE, "body:not(.live) #diag {"),),
    "screen-always": ((REVEAL_RULE, "#splash { display: flex }"),),
    "bar-always": ((BAR_RULE, "#splash-blocks { animation: splash-march 2.2s linear infinite }"),),
    # The query stays and its rule addresses nothing, which is the shape a dropped media rule
    # really has: the block is still in the file and a reader of the stylesheet sees an answer.
    "motion-not-answered": ((QUIET_RULE, "#splash-blocks-not-a-thing { animation: none }"),),
    # The module no longer raises the screen. The stylesheet is untouched, so a forced state still
    # renders perfectly -- which is exactly why this world needs an OBSERVED clause to be seen.
    "screen-not-raised": ((RAISE, "/* the screen is raised by nothing */"),),
}

#: WHAT EACH CONTROL MOVES, AND THE SECOND AND THIRD ENTRIES ARE LONGER THAN THEY LOOK. Removing a
#: gate reaches every state that gate separates, so `strip-not-gated` puts the panel in a band on
#: the two loads that are not a boot, and `screen-always` leaves the screen over the desktop it was
#: covering. Both were found by running the control and reading its undeclared reds, which is what
#: `score_control`'s second half is for.
CONTROLS = {
    "reserve-26vh": ("the reserve above the strip put back to 26vh",
                     ("theScreenClearsTheStripAtEveryViewport",)),
    "strip-not-gated": ("the strip rule with both of its gates removed",
                        ("aRefusalKeepsItsVerdictInView", "aRefusalPutsThePanelBackInTheMiddle",
                         "aParseFailureStillShowsThePanel")),
    "screen-always": ("the reveal rule as a bare display: flex",
                      ("aParseFailureShowsNoScreen", "aRefusalShowsNoScreen",
                       "theDesktopComesUpAndTheScreenGoesDown")),
    "bar-always": ("the marching animation declared unconditionally",
                   ("theBarStopsWhenTheModuleDoes",)),
    "motion-not-answered": ("the reduced-motion rule aimed at a selector nothing matches",
                            ("theBarRestsForAReaderWhoAskedItTo",)),
    "screen-not-raised": ("the module's two raising statements removed",
                          ("theModuleRaisesTheScreenBeforeItCoversAnything",)),
}

#: Force the three selectors' conditions by hand, and read the geometry back in the SAME call. See
#: the module docstring: a round trip is longer than the state lasts.
FORCE = """
  document.body.classList.remove('live')
  const s = document.getElementById('splash')
  s.hidden = false
  delete s.dataset.cover
  document.documentElement.dataset.boot = 'run'
  document.getElementById('diag').open = true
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
      art: box('splash-art'), why: box('splash-why'), diag: box('diag'), bar: box('splash-bar'),
      display: getComputedStyle(splash).display,
      diagPosition: getComputedStyle(document.getElementById('diag')).position,
      artNatural: art ? art.naturalWidth : 0,
      artComplete: art ? art.complete === true : false,
      inner: window.innerHeight,
    }
  })()
"""

#: What the screen is, as the cascade answers it, in whatever state the page is actually in. No
#: forcing: `aRefusalShowsNoScreen` and `aParseFailureShowsNoScreen` are about states the page
#: reaches on its own, and forcing anything there would be the probe answering its own question.
READ_STATE = """
  (() => {
    const splash = document.getElementById('splash')
    const blocks = document.getElementById('splash-blocks')
    const verdict = document.getElementById('verdict')
    const cover = getComputedStyle(splash)
    const vb = verdict ? verdict.getBoundingClientRect() : null
    return {
      boot: document.documentElement.getAttribute('data-boot'),
      hidden: splash.hasAttribute('hidden'),
      display: cover.display,
      background: cover.backgroundColor,
      pointerEvents: cover.pointerEvents,
      cover: splash.dataset.cover || null,
      animation: blocks ? getComputedStyle(blocks).animationName : null,
      diagPosition: getComputedStyle(document.getElementById('diag')).position,
      verdictClass: verdict ? (verdict.querySelector('span') || {}).className || '' : null,
      verdictBottom: vb ? Math.round(vb.bottom) : null,
      verdictText: verdict ? (verdict.textContent || '').slice(0, 60) : null,
      rows: (document.getElementById('checks') || { rows: [] }).rows.length,
      logHead: (document.getElementById('log') || {}).textContent || '',
      inner: window.innerHeight,
      state: (globalThis.INDEX || {}).state || null,
      splashReport: JSON.stringify((globalThis.INDEX || {}).splash || null),
    }
  })()
"""

ROWS_READY = ("(() => { const t = document.getElementById('checks');"
              " return t ? t.rows.length : 0 })()")

#: WHO RAISED THE SCREEN, RECORDED RATHER THAN SAMPLED. Installed at document-start, before the
#: page's own module runs, so the two attributes the module is responsible for are observed being
#: set instead of being set by this probe and then read back.
#:
#: THE CLAUSE THIS FEEDS IS THE ONE THE REST OF THE GATE CANNOT ASK. Every geometry reading here is
#: taken in a FORCED state -- `splash.hidden = false` and `data-boot = 'run'` by hand -- because the
#: window in which the real page is in that state lasts under a second. A critic found what that
#: costs: delete `splash.hidden = false` and `dataset.boot = 'run'` from `www/index.html` and the
#: product never shows a boot screen at all, while every other clause here stays green -- the
#: refusal and parse-failure clauses want the screen DOWN, `theDesktopComesUpAndTheScreenGoesDown`
#: wants it down too, and an `<img>` inside a `display: none` block is still fetched, so even the
#: artwork clause holds. A sample cannot close that and an observer can.
#:
#: `attributeFilter` ON THE WHOLE SUBTREE, because `#splash` does not exist when this runs.
#:
#: IT OBSERVES `document` AND NOT `document.documentElement`, MEASURED. At document-start there is no
#: `<html>` yet — the first version reported `installed on nothing` from the line below — so
#: observing the element throws, the observer is never attached, and the trace comes back EMPTY,
#: which this clause reads as "the module raised nothing". A silent install failure scoring as a
#: product defect is the worst outcome available, so `__bootTraceWhy` records which it was and the
#: clause prints it.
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
          had: r.oldValue,
          at: Math.round(performance.now()),
        })
      }
    }).observe(document, {
      attributes: true, subtree: true, attributeOldValue: true,
      attributeFilter: ['hidden', 'data-boot', 'data-cover'],
    })
  } catch (e) {
    globalThis.__bootTraceWhy = 'the observer threw: ' + String((e && e.message) || e)
  }
"""

READ_TRACE = ("JSON.stringify({trace: globalThis.__bootTrace || null,"
              " why: globalThis.__bootTraceWhy || 'the script never ran'})")


def needle_counts() -> dict:
    text = PAGE.read_text(encoding="utf-8")
    return {needle: text.count(needle) for needle in NEEDLES}


def patched_page(control: str) -> pathlib.Path:
    """A copy of the real `www/index.html` with one rule rewritten, served from `www/`.

    A COPY OF THE REAL FILE AND NEVER A RE-IMPLEMENTATION. A control that spells the broken rule out
    in a fixture of its own asserts against its own copy and would pass over a page that had been
    deleted. It lands beside the original because every path in the document is absolute `/www/...`
    and `/src/...`, so a copy anywhere else fetches the same modules but is not the page.
    """
    text = PAGE.read_text(encoding="utf-8")
    for needle, replacement in PATCHES[control]:
        text = text.replace(needle, replacement)
    dest = PAGE.with_name("_boot_screen_%s_%d.html" % (control.replace("-", "_"), os.getpid()))
    dest.write_text(text, encoding="utf-8")
    return dest


def broken_module_page(control: str | None) -> pathlib.Path:
    """The same page with a SYNTAX ERROR in its module, which is the load constraint 459 is about.

    A module that fails to parse publishes nothing and renders no row, so the preflight table is the
    only channel such a load has -- and `hidden` in the markup is what keeps the screen off it. The
    error is injected into the real text (plus the control's own patch, if any) rather than written
    as a fixture, for `patched_page`'s reason.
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


class Unreached(RuntimeError):
    """The probe could not reach its subject, which is never a result about the subject.

    `wait_for_rows` used to return the count it had and let the caller carry on, so a load that
    rendered NO row still scored every clause -- and a forced state over a page that never ran its
    module is a layout this probe built itself. A harness must fail when it cannot reach what it was
    pointed at (CLAUDE.md §Verification, harness honesty).
    """


def wait_for_rows(page, how_many: int = 7, timeout: float = 40.0, where: str = "") -> int:
    deadline = time.time() + timeout
    rows = 0
    while time.time() < deadline:
        rows = page.evaluate(ROWS_READY) or 0
        if rows >= how_many:
            return rows
        time.sleep(0.05)
    raise Unreached("the preflight rendered %d of %d row(s) within %.0fs%s"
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
        # They are written into the served tree because every path in the document is absolute, and
        # a copy that cannot be unlinked is a file in the repository nobody put there on purpose.
        if control is not None:
            copy = patched_page(control)
            written.append(copy)
            page_rel = "www/" + copy.name
        parse_fail = broken_module_page(control)
        written.append(parse_fail)

        served = Serving(True)
        with cdp.Browser(headless=True) as browser:
            page = browser.page()

            # ---- the layout rule, at both ends of the viewport -------------------------------
            worst = None
            shrank = {}
            missing_art = []
            not_a_strip = []
            for (w, h) in SIZES:
                page.emulate_device(width=w, height=h, scale_factor=1.0, mobile=False)
                page.navigate(served.url(page_rel), timeout=60)
                wait_for_rows(page, where="%dx%d" % (w, h))
                got = page.evaluate("(() => { %s; return %s })()"
                                    % (FORCE.strip(), READ_GEOMETRY.strip()))
                gap = got["diag"]["top"] - got["why"]["bottom"]
                if worst is None or gap < worst[0]:
                    worst = (gap, w, h)
                shrank["%dx%d" % (w, h)] = got["art"]["w"]
                if not (got["artComplete"] and got["artNatural"] == ART_W):
                    missing_art.append("%dx%d: complete=%s natural=%s"
                                       % (w, h, got["artComplete"], got["artNatural"]))
                if got["display"] != "flex" or got["diagPosition"] != "fixed":
                    not_a_strip.append("%dx%d: display=%s diag=%s"
                                       % (w, h, got["display"], got["diagPosition"]))

            claim("theScreenIsUpWhileTheModuleWorks", not not_a_strip,
                  "the screen is displayed and the panel is a strip at every size"
                  if not not_a_strip else "; ".join(not_a_strip))
            claim("theScreenClearsTheStripAtEveryViewport", worst is not None and worst[0] >= 0,
                  "tightest gap %d px at %dx%d over %d viewport(s)"
                  % (worst[0], worst[1], worst[2], len(SIZES)))
            # NOT A TAUTOLOGY OVER `min()`: the ceiling only does something if a short viewport
            # actually gets a smaller mark than a tall one, and that is what competes with the
            # strip. Read off the same sweep, so it cannot disagree with the clause above.
            claim("theMarkShrinksOnAShortViewport",
                  shrank.get("320x380", 0) < shrank.get("1280x800", 0) > 0,
                  "mark is %s px at 320x380 and %s px at 1280x800"
                  % (shrank.get("320x380"), shrank.get("1280x800")))
            claim("theArtworkIsFetchedAndDecoded", not missing_art,
                  "%d px natural width at every size" % ART_W
                  if not missing_art else "; ".join(missing_art))

            # ---- the cover, and the screen that is not one ------------------------------------
            # BOTH READ AS FORCED CASCADE STATES, for the docstring's reason: `splashOn` fires when
            # the shell module resolves, which is tens of milliseconds after the rows render on a
            # warm cache, so "read it before the cover goes up" is a race this probe would lose
            # about as often as it won.
            page.emulate_device(width=1280, height=800, scale_factor=1.0, mobile=False)
            page.navigate(served.url(page_rel), timeout=60)
            wait_for_rows(page)
            before = page.evaluate("(() => { %s; return %s })()"
                                   % (FORCE.strip(), READ_STATE.strip()))
            claim("theScreenCoversNothingBeforeTheCoverGoesUp",
                  before["cover"] is None
                  and before["background"] in ("rgba(0, 0, 0, 0)", "transparent")
                  and before["pointerEvents"] == "none",
                  "cover=%s background=%s pointer-events=%s"
                  % (before["cover"], before["background"], before["pointerEvents"]))
            claim("theBarMarchesWhileTheModuleWorks",
                  before["animation"] == "splash-march",
                  "animation-name under data-boot=%r is %r"
                  % (before["boot"], before["animation"]))
            # THE READER'S STANDING ANSWER ABOUT MOTION, and BOTH halves of it. WCAG 2.2 SC 2.3.3 is
            # about motion from interaction and this is not that, but `prefers-reduced-motion` is
            # the answer either way -- and what is load-bearing here is the COVER over the blank,
            # which the bar is only the decoration of. So the clause asserts the bar stops AND the
            # screen is still displayed. It is not an assertion over a constant: the same page under
            # `no-preference` was read as `splash-march` two clauses up.
            page.call("Emulation.setEmulatedMedia",
                      features=[{"name": "prefers-reduced-motion", "value": "reduce"}])
            page.navigate(served.url(page_rel), timeout=60)
            wait_for_rows(page, where="prefers-reduced-motion: reduce")
            quiet = page.evaluate("(() => { %s; return %s })()"
                                  % (FORCE.strip(), READ_STATE.strip()))
            page.call("Emulation.setEmulatedMedia",
                      features=[{"name": "prefers-reduced-motion", "value": "no-preference"}])
            claim("theBarRestsForAReaderWhoAskedItTo",
                  quiet["animation"] in ("none", None) and quiet["display"] == "flex",
                  "under reduce the animation is %r and the screen is %r (under no-preference it "
                  "was %r)" % (quiet["animation"], quiet["display"], before["animation"]))

            page.navigate(served.url(page_rel), timeout=60)
            wait_for_rows(page, where="the cover reading")
            covered = page.evaluate(
                "(() => { %s; document.getElementById('splash').dataset.cover = 'yes';"
                " return %s })()" % (FORCE.strip(), READ_STATE.strip()))
            claim("theCoverIsOpaqueAndTakesTheInput",
                  covered["background"] == "rgb(0, 0, 0)" and covered["pointerEvents"] == "auto",
                  "under [data-cover] background=%s pointer-events=%s"
                  % (covered["background"], covered["pointerEvents"]))

            # ---- WHO RAISED THE SCREEN, OBSERVED ON A LOAD NOTHING HERE TOUCHED ---------------
            # The one question the forced readings above cannot ask. `TRACE` is installed at
            # document-start, so the module's own two statements are recorded as they happen and
            # their ORDER against the cover is readable: identity, then the cover, and never the
            # other way round.
            # `Page.enable` FIRST AND NOT ONLY INSIDE `navigate`. `scripts/cdp.py` enables the domain
            # as its first act of navigating, which is after this registration -- and a script
            # registered against a disabled Page domain is accepted and never injected: the first
            # run of this clause read an empty trace and said the module had raised nothing.
            page.call("Page.enable")
            page.call("Page.addScriptToEvaluateOnNewDocument", source=TRACE)
            page.navigate(served.url(page_rel), timeout=60)
            state = wait_for_state(page)
            recorded = json.loads(page.evaluate(READ_TRACE) or "{}")
            trace = recorded.get("trace") or []
            raised = next((e for e in trace
                           if e["id"] == "splash" and e["name"] == "hidden"
                           and e["value"] is None), None)
            armed = next((e for e in trace
                          if e["name"] == "data-boot" and e["value"] == "run"), None)
            covered_at = next((e for e in trace
                               if e["name"] == "data-cover" and e["value"]), None)
            claim("theModuleRaisesTheScreenBeforeItCoversAnything",
                  raised is not None and armed is not None and covered_at is not None
                  and raised["at"] <= covered_at["at"] and armed["at"] <= covered_at["at"],
                  "hidden cleared at %s ms, data-boot=run at %s ms, [data-cover] at %s ms over %d "
                  "recorded attribute change(s); the observer was %s"
                  % (raised and raised["at"], armed and armed["at"],
                     covered_at and covered_at["at"], len(trace), recorded.get("why")))
            after = page.evaluate(READ_STATE)
            claim("theDesktopComesUpAndTheScreenGoesDown",
                  state == "done" and after["hidden"] is True and after["display"] == "none",
                  "state=%s hidden=%s display=%s splash=%s"
                  % (state, after["hidden"], after["display"], after["splashReport"]))

            # ---- the load whose module never ran ---------------------------------------------
            page.navigate(served.url("www/" + parse_fail.name), timeout=60)
            time.sleep(0.5)
            broke = page.evaluate(READ_STATE)
            claim("aParseFailureShowsNoScreen",
                  broke["display"] == "none" and broke["boot"] is None
                  and broke["hidden"] is True,
                  "display=%s data-boot=%r hidden=%s, and the panel says %r"
                  % (broke["display"], broke["boot"], broke["hidden"],
                     broke["logHead"].strip()[:40]))
            claim("aParseFailureStillShowsThePanel",
                  broke["diagPosition"] == "static" and "starting" in broke["logHead"],
                  "panel position=%s, log=%r" % (broke["diagPosition"],
                                                 broke["logHead"].strip()[:40]))

            served.close()
            served = Serving(False)

            # ---- the refusal ------------------------------------------------------------------
            # A SECOND SERVING WITHOUT THE HEADERS, which is the only way to reach the refusal
            # honestly: `fatal` counts the rows the BROWSER answered, and the two it refuses here
            # are the two a SAB cannot be built without. Patching the page's own CHECKS table would
            # be asserting about a page that is not the product.
            page.navigate(served.url(page_rel), timeout=60)
            refused_state = wait_for_state(page, timeout=60)
            refused = page.evaluate(READ_STATE)
            claim("aRefusalShowsNoScreen",
                  refused_state == "aborted" and refused["display"] == "none"
                  and refused["boot"] == "stopped",
                  "state=%s display=%s data-boot=%r"
                  % (refused_state, refused["display"], refused["boot"]))
            claim("theBarStopsWhenTheModuleDoes",
                  refused["animation"] in ("none", None),
                  "animation-name under data-boot=%r is %r"
                  % (refused["boot"], refused["animation"]))
            # THE VERDICT IN VIEW, which is the clause the strip was nearly a defect for. Its
            # `.bad` span is asserted too: a verdict scrolled into view that says the environment is
            # sufficient would satisfy a geometry test alone.
            claim("aRefusalKeepsItsVerdictInView",
                  refused["verdictClass"] == "bad"
                  and refused["verdictBottom"] is not None
                  and 0 < refused["verdictBottom"] <= refused["inner"],
                  "verdict span class=%r bottom=%s of %s px, text=%r"
                  % (refused["verdictClass"], refused["verdictBottom"], refused["inner"],
                     (refused["verdictText"] or "").strip()))
            claim("aRefusalPutsThePanelBackInTheMiddle",
                  refused["diagPosition"] == "static" and refused["rows"] >= 7,
                  "panel position=%s over %s row(s)"
                  % (refused["diagPosition"], refused["rows"]))
            claim("theProbeReachedItsSubject", True,
                  "every load rendered its preflight rows")
    except Unreached as why:
        # NOT A RESULT ABOUT THE SUBJECT. Whatever clauses were scored before this are kept, and
        # this one says the run is not evidence -- a forced state over a page that never ran its
        # module is a layout this probe built itself.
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
        print("  %-4s %-46s %s" % ("ok" if ok else "RED", name, detail))
        failed += 0 if ok else 1
    print("  %d of %d clause(s) failed" % (failed, len(clauses)))
    return failed


def score_control(name: str, declared: set, clauses: list) -> int:
    """A control passes when the clauses it declared moved AND no others did."""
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


def refuse_a_drifted_needle() -> None:
    """Refuse the run unless every needle is in the page exactly once.

    THE CONTROL ON THE CONTROLS. A needle that no longer matches leaves the real rule in place, and
    the world the control claims to have built is the tree itself -- which reports the same green as
    a passing gate. CLAUDE.md §Verification carries the five species this is the fifth of.
    """
    counts = needle_counts()
    wrong = {needle: n for needle, n in counts.items() if n != 1}
    if wrong:
        for needle, n in wrong.items():
            print("probe.py: %r appears %d time(s) in www/index.html and must appear once"
                  % (needle, n), file=sys.stderr)
        raise SystemExit(2)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--control", choices=sorted(CONTROLS))
    ap.add_argument("--controls", action="store_true", help="list the controls and what each moves")
    ap.add_argument("--prove-failure", action="store_true", help="run every control in turn")
    args = ap.parse_args(argv)

    if args.controls:
        for name, (what, moves) in sorted(CONTROLS.items()):
            print("--control %-18s %s" % (name, what))
            for clause in moves:
                print("%24s moves %s" % ("", clause))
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
